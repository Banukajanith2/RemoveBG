"""Builds a WebGPU-friendly BiRefNet_lite from the stock onnx-community fp32 export (MIT).

Why: the stock export fails on onnxruntime-web WebGPU. Some shaders need more storage
buffers than WebGPU guarantees (8), int64 index math has no WebGPU kernels, so big tensors
bounce to the CPU, and memory runs out (bad_alloc).

Steps (each one checked, the script stops if the graph is not shaped as expected):
  1. fold      ONNX Runtime basic graph optimization (constant folding, standard ops only)
  2. patch     - Concat with more than FAN inputs  -> tree of Concats
               - Split with more than FAN outputs  -> tree of Splits
               - Sum                               -> chain of Add (same order, same result)
               - deformable-conv sampling: the int64 index chain becomes float (the values
                 are whole numbers), and GatherND becomes Gather on data reshaped to
                 [H*W, C] with an int32 flat index y * W + x
  3. fp16      onnxconverter-common, float32 input and output kept
  4. verify    stock fp32 vs patched fp32 vs fp16 on the CPU EP, on the synthetic self-test
               image and (if present) the local test photo. Writes a report and the
               self-test reference for the app.

Run: scripts/.venv/Scripts/python.exe scripts/build_birefnet.py
Versions: see scripts/requirements.txt (Python 3.12, onnx 1.23.2, onnxruntime 1.32.0,
onnxconverter-common 1.16.0, numpy 2.5.5, Pillow 13.0.0).
"""

import hashlib
import json
import math
import sys
import time
from collections import Counter, defaultdict
from pathlib import Path

import numpy as np
import onnx
import onnxruntime as ort
from onnx import TensorProto, helper, numpy_helper, shape_inference
from onnxconverter_common import float16

ROOT = Path(__file__).resolve().parent.parent
CACHE = ROOT / "models-cache"
SRC = CACHE / "sources" / "birefnet_lite.fp32.onnx"
FOLDED = CACHE / "birefnet_lite.folded.onnx"
OUT32 = CACHE / "birefnet_lite.webgpu.fp32.onnx"
OUT16 = CACHE / "birefnet_lite.webgpu.fp16.onnx"
PHOTO = ROOT / "tests" / "fixtures" / "local" / "testimg.jpg"
FAN = 6  # max inputs (Concat) or outputs (Split) per node: FAN + 1 buffers <= 8
SIZE = 1024
MEAN = np.array([0.485, 0.456, 0.406], dtype=np.float32)
STD = np.array([0.229, 0.224, 0.225], dtype=np.float32)


# ---------------------------------------------------------------------------------- fold
def fold() -> None:
    so = ort.SessionOptions()
    so.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_BASIC
    so.optimized_model_filepath = str(FOLDED)
    t = time.time()
    ort.InferenceSession(str(SRC), so, providers=["CPUExecutionProvider"])
    print(f"fold: {time.time() - t:.1f} s")


# --------------------------------------------------------------------------------- patch
class Patcher:
    def __init__(self, model: onnx.ModelProto):
        self.model = shape_inference.infer_shapes(model)
        g = self.model.graph
        self.g = g
        self.inits = {i.name: i for i in g.initializer}
        self.shapes: dict[str, list[int]] = {}
        self.types: dict[str, int] = {}
        for v in list(g.value_info) + list(g.input) + list(g.output):
            tt = v.type.tensor_type
            self.shapes[v.name] = [d.dim_value for d in tt.shape.dim]
            self.types[v.name] = tt.elem_type
        for i in g.initializer:
            self.shapes[i.name] = list(i.dims)
            self.types[i.name] = i.data_type
        self.consumers: dict[str, list[onnx.NodeProto]] = defaultdict(list)
        for n in g.node:
            for x in n.input:
                self.consumers[x].append(n)
        self.new_inits: list[onnx.TensorProto] = []
        self.out: list[onnx.NodeProto] = []
        self.ids = Counter()
        self.stats = Counter()

    def name(self, base: str) -> str:
        self.ids[base] += 1
        return f"rbg/{base}/{self.ids[base]}"

    def const(self, base: str, value) -> str:
        n = self.name(base)
        self.new_inits.append(numpy_helper.from_array(np.asarray(value), n))
        return n

    def emit(self, op: str, inputs, outputs, **attrs) -> None:
        self.out.append(helper.make_node(op, list(inputs), list(outputs), name=self.name(op.lower()), **attrs))

    @staticmethod
    def attr(n: onnx.NodeProto, key: str, default=None):
        for a in n.attribute:
            if a.name == key:
                return helper.get_attribute_value(a)
        return default

    # -- int64 index chains feeding GatherND ---------------------------------------
    def index_region(self):
        """Tensors from Cast(to=int64) down to the GatherND index Concat."""
        casts = [n for n in self.g.node if n.op_type == "Cast" and self.attr(n, "to") == TensorProto.INT64]
        region: set[str] = set()
        concats: dict[str, list[str]] = {}
        stack = [c.output[0] for c in casts]
        while stack:
            t = stack.pop()
            if t in region:
                continue
            region.add(t)
            for c in self.consumers[t]:
                if c.op_type in ("Slice", "Add", "Clip", "Reshape", "Unsqueeze", "Squeeze"):
                    # Only the data input carries the index; shape/axes inputs stay int64.
                    if c.input[0] == t or c.op_type in ("Add",) or (c.op_type == "Clip"):
                        stack.append(c.output[0])
                elif c.op_type == "Concat":
                    concats[c.output[0]] = list(c.input)
                    region.add(c.output[0])
                    for g2 in self.consumers[c.output[0]]:
                        assert g2.op_type == "GatherND", f"index Concat feeds {g2.op_type}"
                elif c.op_type == "GatherND":
                    assert c.input[1] == t, "int64 tensor used as GatherND data"
                else:
                    raise SystemExit(f"unexpected consumer {c.op_type} of int64 index tensor {t}")
        return casts, region, concats

    def run(self) -> onnx.ModelProto:
        casts, region, index_concats = self.index_region()
        print(f"patch: {len(casts)} int64 casts, {len(index_concats)} index concats")
        cast_src = {c.output[0]: c.input[0] for c in casts}
        cast_ids = {id(c) for c in casts}
        # Index math in float: retype int64 constants used by Add/Clip inside the region.
        for n in self.g.node:
            if n.op_type in ("Add", "Clip") and n.output[0] in region:
                for i, x in enumerate(n.input):
                    if x in self.inits and self.inits[x].data_type == TensorProto.INT64:
                        n.input[i] = self.const("f32", numpy_helper.to_array(self.inits[x]).astype(np.float32))
            for i, x in enumerate(n.input):
                if x in cast_src:
                    n.input[i] = cast_src[x]

        for n in self.g.node:
            if id(n) in cast_ids:
                continue
            op = n.op_type
            if op == "Concat" and n.output[0] in index_concats:
                self.stats["index Concat dropped"] += 1
                continue
            if op == "Concat" and len(n.input) > FAN:
                self.concat_tree(list(n.input), n.output[0], self.attr(n, "axis"))
                self.stats["Concat -> tree"] += 1
                continue
            if op == "Split" and len(n.output) > FAN:
                if len(n.input) > 1 and n.input[1]:
                    sizes = numpy_helper.to_array(self.inits[n.input[1]]).tolist()
                else:
                    sizes = list(self.attr(n, "split") or [])
                assert sizes and len(sizes) == len(n.output), f"Split {n.name}: no static sizes"
                self.split_tree(n.input[0], sizes, list(n.output), self.attr(n, "axis", 0))
                self.stats["Split -> tree"] += 1
                continue
            if op == "Sum":
                acc = n.input[0]
                for k, x in enumerate(n.input[1:], start=1):
                    o = n.output[0] if k == len(n.input) - 1 else self.name("sum")
                    self.emit("Add", [acc, x], [o])
                    acc = o
                self.stats["Sum -> Add chain"] += 1
                continue
            if op == "GatherND":
                self.gathernd(n, index_concats)
                self.stats["GatherND -> Gather"] += 1
                continue
            self.out.append(n)

        g = self.g
        del g.node[:]
        g.node.extend(self.out)
        g.initializer.extend(self.new_inits)
        del g.value_info[:]
        used = {x for n in g.node for x in n.input}
        keep = [i for i in g.initializer if i.name in used]
        del g.initializer[:]
        g.initializer.extend(keep)
        m = shape_inference.infer_shapes(self.model, strict_mode=True)
        onnx.checker.check_model(m)
        print("patch:", dict(self.stats))
        return m

    def concat_tree(self, inputs: list[str], output: str, axis: int) -> None:
        while len(inputs) > FAN:
            nxt = []
            for s in range(0, len(inputs), FAN):
                grp = inputs[s : s + FAN]
                if len(grp) == 1:
                    nxt.append(grp[0])
                else:
                    t = self.name("concat")
                    self.emit("Concat", grp, [t], axis=axis)
                    nxt.append(t)
            inputs = nxt
        self.emit("Concat", inputs, [output], axis=axis)

    def split_tree(self, src: str, sizes: list[int], outputs: list[str], axis: int) -> None:
        if len(outputs) <= FAN:
            self.emit("Split", [src, self.const("split", np.array(sizes, dtype=np.int64))], outputs, axis=axis)
            return
        per = math.ceil(len(outputs) / FAN)
        groups = []
        for s in range(0, len(outputs), per):
            outs, szs = outputs[s : s + per], sizes[s : s + per]
            groups.append((outs[0] if len(outs) == 1 else self.name("split"), szs, outs))
        self.split_tree(src, [sum(g[1]) for g in groups], [g[0] for g in groups], axis)
        for name, szs, outs in groups:
            if len(outs) > 1:
                self.split_tree(name, szs, outs, axis)

    def gathernd(self, n: onnx.NodeProto, index_concats: dict[str, list[str]]) -> None:
        bd = self.attr(n, "batch_dims", 0)
        data, index = n.input
        ds = self.shapes.get(data)
        assert ds and len(ds) == 5 and ds[:2] == [1, 1] and bd == 2, f"GatherND {n.name}: data {ds}, batch_dims {bd}"
        _, _, h, w, c = ds
        parts = index_concats.get(index)
        assert parts and len(parts) == 2, f"GatherND {n.name}: index is not Concat(y, x)"
        y, x = parts
        os_ = self.shapes.get(n.output[0])
        assert os_ and len(os_) == 4, f"GatherND {n.name}: output {os_}"
        count = os_[2]
        y32, x32, row, flat, flat1, table, picked = (self.name(k) for k in ("y32", "x32", "row", "flat", "flat1", "table", "picked"))
        self.emit("Cast", [y], [y32], to=TensorProto.INT32)
        self.emit("Cast", [x], [x32], to=TensorProto.INT32)
        self.emit("Mul", [y32, self.const("w", np.array(w, dtype=np.int32))], [row])
        self.emit("Add", [row, x32], [flat])
        self.emit("Reshape", [flat, self.const("shape", np.array([count], dtype=np.int64))], [flat1])
        self.emit("Reshape", [data, self.const("shape", np.array([h * w, c], dtype=np.int64))], [table])
        self.emit("Gather", [table, flat1], [picked], axis=0)
        self.emit("Reshape", [picked, self.const("shape", np.array([1, 1, count, c], dtype=np.int64))], [n.output[0]])


def audit(model: onnx.ModelProto) -> dict:
    try:
        model = shape_inference.infer_shapes(model)
    except Exception:
        pass
    g = model.graph
    types = {v.name: v.type.tensor_type.elem_type for v in list(g.value_info) + list(g.output) + list(g.input)}
    # Inputs that WebGPU kernels read on the CPU side (shapes, axes, sizes), not storage buffers.
    cpu_side = {("Reshape", 1), ("Split", 1), ("Slice", 1), ("Slice", 2), ("Slice", 3), ("Slice", 4), ("Clip", 1), ("Clip", 2),
                ("Pad", 1), ("Pad", 2), ("Resize", 1), ("Resize", 2), ("Resize", 3), ("Expand", 1), ("Tile", 1)}
    worst = Counter()
    for n in g.node:
        b = sum(1 for i, x in enumerate(n.input) if x and (n.op_type, i) not in cpu_side) + len(n.output)
        worst[n.op_type] = max(worst[n.op_type], b)
    int64 = Counter(n.op_type for n in g.node if any(types.get(o) == TensorProto.INT64 for o in n.output))
    return {
        "nodes": len(g.node),
        "maxBuffers": max(worst.values()),
        "maxBuffersByOp": dict(worst.most_common(6)),
        "int64Producers": dict(int64),
        "ops": dict(Counter(n.op_type for n in g.node).most_common()),
    }


# -------------------------------------------------------------------------------- verify
def selftest_image() -> np.ndarray:
    sys.path.insert(0, str(ROOT / "scripts"))
    from build_isnet import selftest_image as s  # same synthetic image as ISNet and SAM

    return s()


def prep(img: np.ndarray) -> np.ndarray:
    a = img.astype(np.float32) / 255.0
    a = (a - MEAN) / STD
    return a.transpose(2, 0, 1)[None].astype(np.float32)


def photo() -> np.ndarray | None:
    if not PHOTO.exists():
        return None
    from PIL import Image

    return np.asarray(Image.open(PHOTO).convert("RGB").resize((SIZE, SIZE), Image.BILINEAR))


def run(path: Path, x: np.ndarray) -> tuple[np.ndarray, float]:
    """One cold run per session, without the memory arena (the stock graph needs a lot of RAM)."""
    so = ort.SessionOptions()
    so.enable_cpu_mem_arena = False
    so.enable_mem_pattern = False
    s = ort.InferenceSession(str(path), so, providers=["CPUExecutionProvider"])
    feed = {s.get_inputs()[0].name: x}
    t = time.perf_counter()
    y = s.run(None, feed)[0]
    ms = (time.perf_counter() - t) * 1000
    del s
    return 1 / (1 + np.exp(-y[0, 0].astype(np.float64))), ms


def compare(a: np.ndarray, b: np.ndarray) -> dict:
    ma, mb = a > 0.5, b > 0.5
    u = np.logical_or(ma, mb).sum()
    return {
        "meanAbsDiff": round(float(np.abs(a - b).mean()), 6),
        "pixelsOver1of255": round(float((np.abs(a - b) > 1 / 255).mean()), 6),
        "iou": round(float(np.logical_and(ma, mb).sum() / u) if u else 1.0, 6),
    }


def thumb16(m: np.ndarray) -> list:
    t = m.reshape(16, SIZE // 16, 16, SIZE // 16).mean(axis=(1, 3))
    return [round(float(v), 3) for v in t.reshape(-1)]


def sha256(p: Path) -> str:
    h = hashlib.sha256()
    with open(p, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def main() -> None:
    if not SRC.exists():
        sys.exit(f"Missing {SRC}. Run: node scripts/fetch-models.mjs --only=birefnet-lite-fp32")
    report: dict = {"versions": {"onnx": onnx.__version__, "onnxruntime": ort.__version__, "numpy": np.__version__}}
    report["stock"] = audit(onnx.load(str(SRC)))
    if OUT32.exists() and OUT16.exists() and "--rebuild" not in sys.argv:
        print("patched files exist, verifying only (pass --rebuild to rebuild)")
        patched = onnx.load(str(OUT32))
        report["patched"] = audit(patched)
        return verify(report)
    fold()
    folded = onnx.load(str(FOLDED))
    report["folded"] = audit(folded)
    patched = Patcher(folded).run()
    onnx.save(patched, str(OUT32))
    report["patched"] = audit(patched)
    m16 = float16.convert_float_to_float16(patched, keep_io_types=True)
    onnx.checker.check_model(m16)
    onnx.save(m16, str(OUT16))
    FOLDED.unlink()
    verify(report)


def verify(report: dict) -> None:
    print("audit:", json.dumps({k: {kk: v[kk] for kk in ("nodes", "maxBuffers", "int64Producers")} for k, v in report.items() if k != "versions"}, indent=1))
    inputs = {"selftest": prep(selftest_image())}
    p = photo()
    if p is not None:
        inputs["photo"] = prep(p)
    report["verify"] = {}
    for name, x in inputs.items():
        ref, t_ref = run(SRC, x)
        p32, t32 = run(OUT32, x)
        p16, t16 = run(OUT16, x)
        report["verify"][name] = {
            "cpuMs": {"stock": round(t_ref), "patched32": round(t32), "patched16": round(t16)},
            "patched32VsStock": compare(ref, p32),
            "fp16VsStock": compare(ref, p16),
        }
        if name == "selftest":
            report["selfTestThumb"] = thumb16(ref)
    report["files"] = {f.name: {"bytes": f.stat().st_size, "sha256": sha256(f)} for f in (OUT32, OUT16)}
    (CACHE / "birefnet-report.json").write_text(json.dumps(report, indent=2))
    print(json.dumps({k: v for k, v in report.items() if k not in ("selfTestThumb", "stock", "folded", "patched")}, indent=2))


if __name__ == "__main__":
    main()
