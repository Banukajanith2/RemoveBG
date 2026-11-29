"""Build the ISNet files the app serves, from the rembg fp32 source (Apache-2.0).

Outputs (in models-cache/):
  isnet-general-use.w8.onnx      int8 weights + DequantizeLinear, fp32 compute
  isnet-general-use.uint8.onnx   dynamic uint8 quantization (ConvInteger), for comparison
  isnet-general-use.fp16.onnx    fp16 weights, float32 I/O (WebGPU candidate)
  build-report.json              bytes, sha256, quality vs fp32, self-test reference

Run with the project venv (Python 3.12, versions pinned in scripts/requirements.txt):
  scripts/.venv/Scripts/python.exe scripts/build_isnet.py [uint8] [fp16]

The synthetic self-test image here must match src/core/selftest.ts exactly.
"""

import hashlib
import json
import sys
import time
from pathlib import Path

import numpy as np
import onnx
import onnxruntime as ort
from onnxconverter_common import float16
from onnxruntime.quantization import QuantType, quantize_dynamic
from onnxruntime.quantization.shape_inference import quant_pre_process

ROOT = Path(__file__).resolve().parent.parent
CACHE = ROOT / "models-cache"
SRC = CACHE / "sources" / "isnet-general-use.onnx"
OUT = {
    "w8": CACHE / "isnet-general-use.w8.onnx",
    "uint8": CACHE / "isnet-general-use.uint8.onnx",
    "fp16": CACHE / "isnet-general-use.fp16.onnx",
}


def weight_only_int8(m: onnx.ModelProto) -> onnx.ModelProto:
    """Stores Conv weights as per-output-channel symmetric int8 plus a DequantizeLinear node.

    The download is about as small as dynamic uint8, but compute stays fp32 (ORT folds or
    runs the dequantize once per weight), so it avoids the slow ConvInteger kernels.
    """
    from onnx import helper, numpy_helper

    conv_w = {n.input[1] for n in m.graph.node if n.op_type in ("Conv", "ConvTranspose")}
    new_inits, new_nodes = [], []
    for init in m.graph.initializer:
        if init.name not in conv_w:
            new_inits.append(init)
            continue
        w = numpy_helper.to_array(init).astype(np.float32)
        flat = np.abs(w.reshape(w.shape[0], -1)).max(axis=1)
        scale = np.where(flat > 0, flat / 127.0, 1.0).astype(np.float32)
        q = np.clip(np.round(w / scale.reshape(-1, *([1] * (w.ndim - 1)))), -127, 127).astype(np.int8)
        qn, sn, zn = init.name + "_q", init.name + "_scale", init.name + "_zp"
        new_inits += [
            numpy_helper.from_array(q, qn),
            numpy_helper.from_array(scale, sn),
            numpy_helper.from_array(np.zeros(w.shape[0], dtype=np.int8), zn),
        ]
        new_nodes.append(helper.make_node("DequantizeLinear", [qn, sn, zn], [init.name], axis=0, name=init.name + "_dq"))
    del m.graph.initializer[:]
    m.graph.initializer.extend(new_inits)
    nodes = list(m.graph.node)
    del m.graph.node[:]
    m.graph.node.extend(new_nodes + nodes)
    return m
SIZE = 1024


def selftest_image() -> np.ndarray:
    """RGB uint8 HxWx3. Background gradient, orange disc in the middle."""
    y, x = np.mgrid[0:SIZE, 0:SIZE]
    img = np.zeros((SIZE, SIZE, 3), dtype=np.uint8)
    img[..., 0] = x // 4
    img[..., 1] = y // 4
    img[..., 2] = 200
    disc = (x - 512) ** 2 + (y - 512) ** 2 < 300**2
    img[disc] = (230, 120, 60)
    return img


def preprocess(img: np.ndarray) -> np.ndarray:
    """rembg DIS: x / max(x), minus 0.5, std 1.0, NCHW float32."""
    a = img.astype(np.float32)
    a = a / max(float(a.max()), 1e-6)
    a = a - 0.5
    return a.transpose(2, 0, 1)[None].astype(np.float32)


def run(path: Path, x: np.ndarray) -> np.ndarray:
    sess = ort.InferenceSession(str(path), providers=["CPUExecutionProvider"])
    name = sess.get_inputs()[0].name
    t = time.perf_counter()
    out = sess.run(None, {name: x})[0][0, 0]
    ms = (time.perf_counter() - t) * 1000
    mn, mx = float(out.min()), float(out.max())
    mask = (out - mn) / max(mx - mn, 1e-12)
    return mask.astype(np.float32), ms, sess


def thumb16(mask: np.ndarray) -> list:
    t = mask.reshape(16, SIZE // 16, 16, SIZE // 16).mean(axis=(1, 3))
    return [round(float(v), 3) for v in t.reshape(-1)]


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def compare(ref: np.ndarray, got: np.ndarray) -> dict:
    a, b = ref > 0.5, got > 0.5
    union = np.logical_or(a, b).sum()
    return {
        "meanAbsDiff": round(float(np.abs(ref - got).mean()), 5),
        "maxAbsDiff": round(float(np.abs(ref - got).max()), 5),
        "iou": round(float(np.logical_and(a, b).sum() / union) if union else 1.0, 5),
    }


def main(targets):
    if not SRC.exists():
        sys.exit(f"Missing {SRC}. Run: node scripts/fetch-models.mjs")
    x = preprocess(selftest_image())

    ref, ref_ms, sess = run(SRC, x)
    report = {
        "versions": {"onnx": onnx.__version__, "onnxruntime": ort.__version__, "numpy": np.__version__},
        "source": {"file": SRC.name, "bytes": SRC.stat().st_size, "sha256": sha256(SRC)},
        "io": {
            "inputs": [(i.name, i.shape, i.type) for i in sess.get_inputs()],
            "outputs": [(o.name, o.shape, o.type) for o in sess.get_outputs()],
        },
        "fp32CpuMs": round(ref_ms),
        "selfTestThumb": thumb16(ref),
        "files": {},
    }

    # rembg's export exposes 12 graph outputs (the final mask plus 11 intermediate side
    # outputs and feature maps). Keep only the final mask: it avoids copying big tensors
    # back from the backend and fixes the fp16 converter (it mixed types on Conv nodes
    # whose input was also a graph output).
    pruned = CACHE / "isnet-general-use.pruned.onnx"
    m = onnx.load(str(SRC))
    keep = m.graph.output[0]
    assert keep.name == "output_image", keep.name
    del m.graph.output[:]
    m.graph.output.append(keep)
    m = onnx.utils.Extractor(m).extract_model([i.name for i in m.graph.input], ["output_image"])
    onnx.save(m, str(pruned))
    report["prunedOutputs"] = "kept output_image only"

    if "w8" in targets:
        onnx.save(weight_only_int8(onnx.load(str(pruned))), str(OUT["w8"]))
    if "uint8" in targets:
        pre = CACHE / "isnet-general-use.pre.onnx"
        quant_pre_process(str(pruned), str(pre), skip_symbolic_shape=True)
        quantize_dynamic(str(pre), str(OUT["uint8"]), weight_type=QuantType.QUInt8)
        pre.unlink()
    if "fp16" in targets:
        m16 = float16.convert_float_to_float16(onnx.load(str(pruned)), keep_io_types=True)
        onnx.save(m16, str(OUT["fp16"]))
    pruned.unlink()

    for key, path in OUT.items():
        if not path.exists():
            continue
        got, ms, _ = run(path, x)
        report["files"][key] = {
            "file": path.name,
            "bytes": path.stat().st_size,
            "sha256": sha256(path),
            "cpuMs": round(ms),
            "vsFp32": compare(ref, got),
            "thumbMeanAbsDiff": round(float(np.abs(np.array(thumb16(ref)) - np.array(thumb16(got))).mean()), 5),
        }

    (CACHE / "build-report.json").write_text(json.dumps(report, indent=2))
    print(json.dumps({k: v for k, v in report.items() if k != "selfTestThumb"}, indent=2))


if __name__ == "__main__":
    main(set(sys.argv[1:]) or {"w8", "uint8", "fp16"})
