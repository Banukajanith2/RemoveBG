// Typed model manifest. This is the single source of truth for every model file the app
// loads and every source file the dev scripts download. Node runs this file directly
// (type stripping), so it must only use erasable TypeScript syntax and have no imports.

export type Backend = 'wasm' | 'webgpu';
export type License = 'Apache-2.0' | 'MIT';

/** A file downloaded by scripts/fetch-models.mjs into models-cache/sources. Never served. */
export interface SourceFile {
  id: string;
  file: string;
  url: string;
  bytes: number;
  /** SHA-256 hex. Empty string means "not pinned yet", the script prints it on download. */
  sha256: string;
  /** Extra upstream checksum when the publisher only provides md5 (rembg). */
  md5?: string;
  license: License;
  publisher: string;
}

export interface Preprocess {
  /** 'max' divides by the per-image max pixel value (rembg style). A number divides by it. */
  scale: 'max' | number;
  mean: [number, number, number];
  std: [number, number, number];
}

export interface ModelSpec {
  id: string;
  label: string;
  task: 'cutout' | 'sam-encoder' | 'sam-decoder';
  /** Served from the app origin at /models/<file>. */
  file: string;
  bytes: number;
  sha256: string;
  origin:
    | { kind: 'download'; url: string }
    | { kind: 'built'; from: string; recipe: string };
  license: License;
  upstream: string;
  publisher: string;
  changes: string;
  backends: Backend[];
  input: { name: string; layout: 'NCHW'; width: number; height: number };
  preprocess: Preprocess;
  output: { post: 'minmax' | 'sigmoid' };
  /**
   * Reference for the backend self-test: 16x16 mean-pooled post-processed output of the
   * fp32 model on the synthetic self-test image (src/core/selftest.ts), values 0..1.
   */
  selfTest?: { thumb: number[]; maxMeanAbsDiff: number };
}

export const SOURCES: SourceFile[] = [
  {
    id: 'isnet-general-use-fp32',
    file: 'isnet-general-use.onnx',
    url: 'https://github.com/danielgatis/rembg/releases/download/v0.0.0/isnet-general-use.onnx',
    bytes: 178648008,
    sha256: '60920e99c45464f2ba57bee2ad08c919a52bbf852739e96947fbb4358c0d964a',
    md5: 'fc16ebd8b0c10d971d3513d564d01e29',
    license: 'Apache-2.0',
    publisher: 'rembg (danielgatis), ONNX export of xuebinqin/DIS isnet-general-use',
  },
];

/** rembg DIS session preprocessing: x / max(x), minus 0.5, std 1.0. */
export const ISNET_PREPROCESS: Preprocess = { scale: 'max', mean: [0.5, 0.5, 0.5], std: [1, 1, 1] };
/** Hugging Face config variant ((x - 128) / 256). Kept for reference and tests, not used. */
export const ISNET_PREPROCESS_HF: Preprocess = { scale: 256, mean: [0.5, 0.5, 0.5], std: [1, 1, 1] };
/** ImageNet normalization (BiRefNet). */
export const IMAGENET_PREPROCESS: Preprocess = {
  scale: 255,
  mean: [0.485, 0.456, 0.406],
  std: [0.229, 0.224, 0.225],
};

const ISNET_COMMON = {
  task: 'cutout' as const,
  license: 'Apache-2.0' as const,
  upstream: 'https://github.com/xuebinqin/DIS',
  publisher: 'Built locally by this project from the rembg ONNX export',
  input: { name: 'input_image', layout: 'NCHW' as const, width: 1024, height: 1024 },
  preprocess: ISNET_PREPROCESS,
  output: { post: 'minmax' as const },
};

/** fp32 ISNet on the synthetic self-test image (scripts/build_isnet.py, CPU EP). */
// prettier-ignore
const ISNET_SELFTEST_THUMB: number[] = [
  0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0, 0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,
  0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0, 0,0,0,0,0,.051,.425,.647,.647,.427,.053,0,0,0,0,0,
  0,0,0,0,.185,.889,1,1,1,1,.893,.19,0,0,0,0, 0,0,0,.051,.888,1,1,1,1,1,1,.894,.054,0,0,0,
  0,0,0,.422,1,1,1,1,1,1,1,1,.43,0,0,0, 0,0,0,.646,1,1,1,1,1,1,1,1,.653,0,0,0,
  0,0,0,.647,1,1,1,1,1,1,1,1,.66,0,0,0, 0,0,0,.425,1,1,.999,.999,1,1,.999,1,.442,0,0,0,
  0,0,0,.053,.894,1,1,.999,.999,.999,.999,.903,.061,0,0,0, 0,0,0,0,.192,.895,1,1,.999,.999,.903,.204,0,0,0,0,
  0,0,0,0,0,.055,.434,.657,.66,.441,.061,0,0,0,0,0, 0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,
  0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0, 0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,
];
const ISNET_SELFTEST = { thumb: ISNET_SELFTEST_THUMB, maxMeanAbsDiff: 0.03 };

// Quality vs fp32 on the self-test image (CPU EP, build-report.json):
//   w8    IoU 0.99994, mean abs diff 3e-5
//   uint8 IoU 0.99979, mean abs diff 8e-5
//   fp16  IoU 0.99999, mean abs diff < 1e-5
// Warm CPU median at 4 threads (native, not WASM): fp32 777 ms, w8 947 ms, uint8 1272 ms, fp16 843 ms.
export const MODELS: ModelSpec[] = [
  {
    ...ISNET_COMMON,
    id: 'isnet-w8',
    label: 'Fast (ISNet, int8 weights)',
    file: 'isnet-general-use.w8.onnx',
    bytes: 46535324,
    sha256: '0db27a1ec3d5d8787cdc5f711e6a088f701ee4cae89d69f2d104efe435c0969b',
    origin: { kind: 'built', from: 'isnet-general-use-fp32', recipe: 'scripts/build_isnet.py w8' },
    changes:
      'Kept only the final output (removed 11 intermediate outputs). Conv weights stored as per-channel int8 with DequantizeLinear, compute stays fp32.',
    backends: ['wasm', 'webgpu'],
    selfTest: ISNET_SELFTEST,
  },
  {
    ...ISNET_COMMON,
    id: 'isnet-uint8',
    label: 'Fast (ISNet, dynamic uint8)',
    file: 'isnet-general-use.uint8.onnx',
    bytes: 45258030,
    sha256: '98df4dbcac69bc93a1c515f959d8e23d2e381bd000b2b5b27e10c8e4f5899f99',
    origin: { kind: 'built', from: 'isnet-general-use-fp32', recipe: 'scripts/build_isnet.py uint8' },
    changes:
      'Kept only the final output. Dynamic uint8 quantization (ConvInteger) with onnxruntime.quantization.',
    backends: ['wasm', 'webgpu'],
    selfTest: ISNET_SELFTEST,
  },
  {
    ...ISNET_COMMON,
    id: 'isnet-fp16',
    label: 'Fast (ISNet, fp16)',
    file: 'isnet-general-use.fp16.onnx',
    bytes: 90447799,
    sha256: '029b5d76fc41e8854ae62abe9309230f193e2eeb10d3856bbe1c521df46870c2',
    origin: { kind: 'built', from: 'isnet-general-use-fp32', recipe: 'scripts/build_isnet.py fp16' },
    changes: 'Kept only the final output. fp16 weights with onnxconverter-common, float32 input and output kept.',
    backends: ['webgpu'],
    selfTest: ISNET_SELFTEST,
  },
];

/**
 * Which file each backend loads by default. Chosen from browser measurements
 * (see DECISIONS.md). Can be overridden in dev with ?model=<id>.
 */
export const DEFAULT_CUTOUT_MODEL: Record<Backend, string> = {
  wasm: 'isnet-w8',
  webgpu: 'isnet-w8',
};

export function getModel(id: string): ModelSpec {
  const m = MODELS.find((x) => x.id === id);
  if (!m) throw new Error(`Unknown model id: ${id}`);
  return m;
}

export function modelUrl(m: ModelSpec, base = '/models/'): string {
  return base + m.file;
}
