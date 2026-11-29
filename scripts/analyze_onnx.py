"""Prints what matters for onnxruntime-web WebGPU in an ONNX graph.

  - op counts
  - widest Concat (inputs) and Split (outputs): each needs one storage buffer per tensor,
    and WebGPU only guarantees 8 per shader
  - nodes producing int64 tensors (no WebGPU kernels for much int64 math, so they run on the CPU)
  - Sum, GatherND, ScatterND, Where and other ops known to fall back

Usage: scripts/.venv/Scripts/python.exe scripts/analyze_onnx.py model.onnx
"""

import sys
from collections import Counter

import onnx
from onnx import TensorProto, shape_inference

FALLBACK_SUSPECTS = {"GatherND", "ScatterND", "Sum", "Where", "ConstantOfShape", "NonZero", "Range", "Expand"}


def main(path: str) -> None:
    model = onnx.load(path, load_external_data=False)
    try:
        model = shape_inference.infer_shapes(model)
    except Exception as e:  # big graphs can fail strict inference; still report what we can
        print("shape inference failed:", e)
    g = model.graph
    print("opset:", [(o.domain or "ai.onnx", o.version) for o in model.opset_import])
    print("inputs:", [(i.name, [d.dim_value or d.dim_param for d in i.type.tensor_type.shape.dim]) for i in g.input])
    print("outputs:", [(o.name, [d.dim_value or d.dim_param for d in o.type.tensor_type.shape.dim]) for o in g.output])
    ops = Counter(n.op_type for n in g.node)
    print("nodes:", len(g.node))
    print("ops:", dict(ops.most_common()))
    concat = max((len(n.input) for n in g.node if n.op_type == "Concat"), default=0)
    split = max((len(n.output) for n in g.node if n.op_type == "Split"), default=0)
    print("widest Concat inputs:", concat, "| widest Split outputs:", split)
    print("Concat fan-in histogram:", dict(Counter(len(n.input) for n in g.node if n.op_type == "Concat" and len(n.input) > 6)))
    print("Split fan-out histogram:", dict(Counter(len(n.output) for n in g.node if n.op_type == "Split" and len(n.output) > 6)))
    types = {v.name: v.type.tensor_type.elem_type for v in list(g.value_info) + list(g.output) + list(g.input)}
    for i in g.initializer:
        types[i.name] = i.data_type
    int64 = Counter(n.op_type for n in g.node if any(types.get(o) == TensorProto.INT64 for o in n.output))
    print("ops producing int64:", dict(int64.most_common()))
    print("fallback suspects:", {k: v for k, v in ops.items() if k in FALLBACK_SUSPECTS})
    for n in g.node:
        if n.op_type == "GatherND":
            attrs = {a.name: onnx.helper.get_attribute_value(a) for a in n.attribute}
            print("first GatherND:", n.name, "attrs", attrs, "inputs", list(n.input))
            break


if __name__ == "__main__":
    main(sys.argv[1])
