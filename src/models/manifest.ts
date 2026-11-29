// Typed model manifest. This is the single source of truth for every model file the app
// loads and every source file the dev scripts download. Node runs this file directly
// (type stripping), so it must only use erasable TypeScript syntax and have no imports.

export type Backend = 'wasm' | 'webgpu';
export type License = 'Apache-2.0' | 'MIT';

/** Anything the browser loader can fetch and verify: served at /models/<file>. */
export interface ModelFile {
  file: string;
  bytes: number;
  sha256: string;
}

/**
 * Large files are served in parts of this size (<file>.p000, .p001, ...). Static hosts
 * discourage single files over 10 MB, and parts also give smoother progress. The loader
 * joins them and checks the SHA-256 of the whole file.
 */
export const PART_BYTES = 8 * 1024 * 1024;

export function partCount(bytes: number): number {
  return Math.max(1, Math.ceil(bytes / PART_BYTES));
}

export function partName(file: string, index: number): string {
  return `${file}.p${String(index).padStart(3, '0')}`;
}

/** onnxruntime-web version whose wasm binaries we serve (must match package.json). */
export const ORT_VERSION = '1.31.1';

/** The two runtime binaries: WASM-only build, and the WebGPU build (which also runs WASM). */
export const RUNTIME_WASM: Record<'wasm' | 'webgpu', ModelFile> = {
  wasm: {
    file: 'ort-wasm-simd-threaded.wasm',
    bytes: 14848852,
    sha256: '4b884c203b0fa48d057be3332c65513ff85aa3c5bddd6946acc0fab7ecda001d',
  },
  webgpu: {
    file: 'ort-wasm-simd-threaded.asyncify.wasm',
    bytes: 28747738,
    sha256: 'ca319e9539cd0f1e291cf56074760121eaf39650f5dbf84b6e52c07f4b2944ec',
  },
};

/**
 * A file downloaded by scripts/fetch-models.mjs. Sources for local builds go to
 * models-cache/sources (never served). Files with `serve: true` go to models-cache/ and are
 * served as they are.
 */
export interface SourceFile {
  serve?: boolean;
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
  {
    id: 'birefnet-lite-fp32',
    file: 'birefnet_lite.fp32.onnx',
    url: 'https://huggingface.co/onnx-community/BiRefNet_lite-ONNX/resolve/de15b22ba131738a16dff04aab8bdf8dc32e3ac1/onnx/model.onnx',
    bytes: 224005088,
    sha256: '5600024376f572a557870a5eb0afb1e5961636bef4e1e22132025467d0f03333',
    license: 'MIT',
    publisher: 'onnx-community (ONNX export of ZhengPeng7/BiRefNet_lite)',
  },
  {
    id: 'mobilesam-encoder',
    serve: true,
    file: 'mobile_sam_image_encoder.onnx',
    url: 'https://huggingface.co/Acly/MobileSAM/resolve/0d3b403339b4674a82493d5e97964dd78089ddc8/mobile_sam_image_encoder.onnx',
    bytes: 28157093,
    sha256: '580f5fb648ea1062c0aabc26217aed56921985f03f0cbbd852bba81d760cc749',
    license: 'Apache-2.0',
    publisher: 'Hugging Face user Acly (ONNX export of ChaoningZhang/MobileSAM, repo tagged MIT, upstream Apache-2.0)',
  },
  {
    id: 'sam-decoder-multi',
    serve: true,
    file: 'sam_mask_decoder_multi.onnx',
    url: 'https://huggingface.co/Acly/MobileSAM/resolve/0d3b403339b4674a82493d5e97964dd78089ddc8/sam_mask_decoder_multi.onnx',
    bytes: 16496559,
    sha256: '8976b90a87ba50a6a72217a5ff994f7d25ce16f2229fcc1ed259e1294c622ffe',
    license: 'Apache-2.0',
    publisher: 'Hugging Face user Acly (SAM mask decoder exported with the MobileSAM export script)',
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

// prettier-ignore
const SAM_SELFTEST_MEANS: number[] = [
  -0.0935, -0.1168, -0.0483, -0.0153, 0.0638, -0.0477, -0.0065, 0.0193, 0.0031, -0.1175, -0.0681, -0.1695, 0.0444, 0.0304, -0.0451, 0.0234,
  -0.1192, -0.0057, 0.2123, -0.0002, 0.134, 0.0757, 0.0336, -0.0111, -0.0183, -0.2234, 0.0754, -0.0086, 0.0301, -0.0539, -0.0408, 0.168,
  -0.0052, -0.0187, -0.0283, -0.1163, -0.07, 0.0112, 0.0239, -0.0421, -0.0532, 0.0632, -0.0117, 0.2248, 0.0133, 0.1208, -0.0144, 0.0001,
  0.0179, 0.0145, 0.0649, 0.0976, -0.0928, -0.0279, 0.006, 0.003, -0.0306, 0.0008, 0.0048, -0.0437, 0.0218, 0.0893, 0.0208, 0.0148,
  0.1359, 0.0873, -0.0018, 0.1234, -0.032, 0.0258, 0.0748, -0.0767, -0.0303, -0.0675, -0.0096, -0.0005, 0.0286, -0.2119, -0.0711, 0.1329,
  0.0372, -0.0441, -0.028, 0.0381, -0.1222, 0.1631, 0.0021, 0.2546, 0.0683, 0.0147, -0.0145, 0.0669, 0.0183, 0.0975, 0.0205, -0.0434,
  0.0523, 0.013, 0.0213, 0.0041, -0.0681, -0.0229, -0.0437, -0.3048, -0.2269, 0.0027, -0.2743, -0.075, 0.1266, -0.1949, 0.0042, 0.0009,
  0.2466, 0.1209, -0.1426, -0.0054, -0.0373, -0.018, -0.0854, -0.0021, -0.1741, 0.038, 0.1244, -0.1089, 0.0363, -0.0079, -0.0972, 0.0481,
  0.002, 0.0695, 0.1935, -0.0142, 0.0562, 0.0247, -0.0469, -0.0223, 0.0481, -0.0601, -0.092, -0.0862, -0.0507, -0.0362, -0.0143, 0.0264,
  -0.0768, -0.0872, -0.0232, -0.0026, 0.0328, 0.0941, -0.0153, 0.0013, -0.0776, 0.361, -0.0424, 0.0487, -0.0044, 0.1651, 0.0339, 0.1657,
  0.0144, 0.0096, 0.0448, -0.0471, 0.0114, 0.128, -0.0767, -0.0466, 0.0313, -0.0909, -0.0106, -0.0593, -0.0022, -0.0355, -0.0095, 0.012,
  0.239, -0.0362, -0.0268, -0.001, -0.052, -0.1094, 0.0125, -0.1499, -0.3456, -0.0157, -0.0181, 0.0492, 0.007, 0.0196, 0.0361, 0.0009,
  -0.0472, 0.0251, 0.0437, -0.0824, 0.0104, -0.0058, 0.0163, -0.0071, -0.0711, -0.3332, 0.042, 0.0006, 0.1997, -0.1148, -0.0688, 0.0589,
  -0.0878, -0.0438, 0.074, -0.0309, -0.0707, 0.1158, -0.0021, -0.0386, -0.0279, 0.0042, -0.0209, 0.0186, -0.0438, -0.0248, -0.0945, 0.1039,
  -0.0466, -0.0408, 0.0274, -0.0088, 0.0177, -0.1819, 0.0198, 0.0486, -0.0074, 0.009, 0.0276, 0.0528, 0.0476, 0.4008, -0.1437, -0.0013,
  -0.0234, -0.0113, 0.0343, -0.0317, 0.0354, -0.0325, -0.0247, 0.0172, 0.0297, 0.0917, 0.0204, -0.0212, 0.1118, -0.0023, 0.1273, -0.0715,
];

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

/** fp32 stock BiRefNet_lite on the synthetic self-test image (CPU EP, sigmoid, 16x16). */
// prettier-ignore
const BIREFNET_SELFTEST_THUMB: number[] = [
  0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,
  0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0.05,0.42,0.645,0.649,0.431,0.056,0,0,0,0,0,
  0,0,0,0,0.186,0.888,1,1,1,1,0.897,0.194,0,0,0,0,0,0,0,0.051,0.888,1,1,1,1,1,1,0.899,0.06,0,0,0,
  0,0,0,0.421,1,1,1,1,1,1,1,1,0.44,0,0,0,0,0,0,0.641,1,1,1,1,1,1,1,1,0.658,0,0,0,
  0,0,0,0.643,1,1,1,1,1,1,1,1,0.661,0,0,0,0,0,0,0.425,1,1,1,1,1,1,1,1,0.444,0,0,0,
  0,0,0,0.054,0.894,1,1,1,1,1,1,0.904,0.063,0,0,0,0,0,0,0,0.193,0.897,1,1,1,1,0.904,0.205,0,0,0,0,
  0,0,0,0,0,0.058,0.436,0.657,0.659,0.443,0.063,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,
  0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,
];

/**
 * High quality model: BiRefNet_lite patched for onnxruntime-web WebGPU by
 * scripts/build_birefnet.py (fp32 patched graph is bit-identical to stock on CPU, fp16
 * IoU 0.99995 on the test photo). WebGPU only.
 */
MODELS.push({
  id: 'birefnet-lite-fp16',
  label: 'High quality (BiRefNet lite, fp16)',
  task: 'cutout',
  file: 'birefnet_lite.webgpu.fp16.onnx',
  bytes: 123189051,
  sha256: 'b7044f405d6fd63da6bb3e28b15a69be1292cd266c90402c27450618231689ec',
  origin: { kind: 'built', from: 'birefnet-lite-fp32', recipe: 'scripts/build_birefnet.py' },
  license: 'MIT',
  upstream: 'https://github.com/ZhengPeng7/BiRefNet',
  publisher: 'Built locally by this project from the onnx-community export',
  changes:
    'Constant folded; wide Concat and Split nodes split into trees of at most 6; Sum as Add chains; deformable-conv GatherND as Gather with int32 indices (no int64 left); fp16 weights with float32 input and output.',
  backends: ['webgpu'],
  input: { name: 'input_image', layout: 'NCHW', width: 1024, height: 1024 },
  preprocess: IMAGENET_PREPROCESS,
  output: { post: 'sigmoid' },
  selfTest: { thumb: BIREFNET_SELFTEST_THUMB, maxMeanAbsDiff: 0.03 },
});

export const HQ_MODEL = 'birefnet-lite-fp16';

/**
 * Which file each backend loads by default. Chosen from browser measurements
 * (see DECISIONS.md). Can be overridden in dev with ?model=<id>.
 */
export const DEFAULT_CUTOUT_MODEL: Record<Backend, string> = {
  wasm: 'isnet-w8',
  webgpu: 'isnet-w8',
};

/** The optional faster WebGPU model (fp16, about 90 MB). Falls back to the default on WASM. */
export const GPU_FAST_MODEL = 'isnet-fp16';

/** SAM model files (downloaded as they are, see SOURCES). */
export interface SamModel extends ModelFile {
  id: string;
  label: string;
  license: License;
  upstream: string;
  publisher: string;
  changes: string;
  url: string;
}

const SAM_SRC = (id: string) => SOURCES.find((s) => s.id === id)!;

export const SAM_ENCODER: SamModel & {
  /** Channel means of the embedding of the synthetic self-test image (fp32, CPU EP). */
  selfTest: { channelMeans: number[]; maxMeanAbsDiff: number };
} = {
  id: 'mobilesam-encoder',
  label: 'MobileSAM image encoder (TinyViT)',
  file: SAM_SRC('mobilesam-encoder').file,
  bytes: SAM_SRC('mobilesam-encoder').bytes,
  sha256: SAM_SRC('mobilesam-encoder').sha256,
  url: SAM_SRC('mobilesam-encoder').url,
  license: 'Apache-2.0',
  upstream: 'https://github.com/ChaoningZhang/MobileSAM',
  publisher: 'Acly (huggingface.co/Acly/MobileSAM)',
  changes:
    'Re-exported by Acly with normalization and padding inside the graph. Input is HWC float RGB 0..255 at the resized size (long side 1024). Weights from dhkim2810/MobileSAM.',
  selfTest: { channelMeans: SAM_SELFTEST_MEANS, maxMeanAbsDiff: 0.02 },
};

export const SAM_DECODER: SamModel = {
  id: 'sam-decoder-multi',
  label: 'SAM mask decoder (multi-mask)',
  file: SAM_SRC('sam-decoder-multi').file,
  bytes: SAM_SRC('sam-decoder-multi').bytes,
  sha256: SAM_SRC('sam-decoder-multi').sha256,
  url: SAM_SRC('sam-decoder-multi').url,
  license: 'Apache-2.0',
  upstream: 'https://github.com/facebookresearch/segment-anything',
  publisher: 'Acly (huggingface.co/Acly/MobileSAM)',
  changes: 'Exported with the official MobileSAM export_onnx_model.py, returns 4 masks.',
};

export function getModel(id: string): ModelSpec {
  const m = MODELS.find((x) => x.id === id);
  if (!m) throw new Error(`Unknown model id: ${id}`);
  return m;
}

export function modelUrl(m: ModelSpec, base = '/models/'): string {
  return base + m.file;
}
