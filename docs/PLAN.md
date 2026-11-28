# Stage 0 plan

Status: proposal, waiting for approval. No code has been written.
Date: 2026-11-29

All sizes and hashes below were read from the Hugging Face and GitHub APIs on 2026-11-29 (metadata only, no model files downloaded). Byte counts are exact. SHA-256 values are the LFS object ids Hugging Face publishes, which are the SHA-256 of the file.

## 1. Findings that differ from the brief

These need your attention before Stage 1.

1. **ISNet int8/uint8 (~44 MB) is only published under an AGPL-3.0 tag.** The only repo with a ready-made quantized ISNet is `onnx-community/ISNet-ONNX` (uploaded by Xenova, 2025-03-03). Its model card says `license: agpl-3.0`. The upstream ISNet code and weights (`xuebinqin/DIS`) are Apache-2.0, so the AGPL tag is probably over-cautious, but I will not use it under the brief's rules. The MIT-tagged `imgly/isnet-general-onnx` has only fp32 (176 MB) and fp16 (88 MB), no int8. See decision D1.
2. **ISNet preprocessing is not the same everywhere.** rembg (the brief's reference) does: resize to 1024x1024 with LANCZOS, divide by the **per-image max pixel value**, subtract 0.5, std 1.0. The onnx-community and imgly configs do `(x - 128) / 256` instead. The difference is small. I plan to follow rembg as the brief says, put both variants in the manifest, and unit test the one we use.
3. **The MobileSAM encoder input is not 1x3x1024x1024.** In the `Acly/MobileSAM` export, normalization and padding are built into the graph. The input is `input_image`, float32, shape `[H, W, 3]` (HWC, raw RGB 0..255, dynamic H and W). The graph normalizes with SAM mean/std, pads bottom and right to 1024, and outputs `image_embeddings` `[1, 256, 64, 64]`. I checked this by reading the export script and the graph inputs from the last 64 KB of the file (a range request, not a full download). So we resize the long side to 1024 and send the **unpadded** image. Padding is still bottom/right, which is what the coordinate math needs.
4. **BiRefNet_lite fp16 is 114.5 MB stock (as the brief says). A community WebGPU-patched version already exists** (`wonfy/BiRefNet_lite-ONNX-webgpu`, 123.2 MB, see section 4). It is relevant to Stage 3 only.
5. **Training data caveat for commercial use.** The wonfy model card notes that DIS5K (used to train BiRefNet lite, and ISNet is the DIS paper's own model) has dataset terms that restrict commercial use. The MIT/Apache licenses cover code and weights, not the dataset. I have not verified the DIS5K terms myself. This matters only if the app goes commercial.
6. **`onnxruntime-web` is large.** Version 1.31.1 is a 34.6 MB compressed download (150.6 MB unpacked). That is over both your 20 MB and 1 MB limits, so it needs your approval. The app itself only ships one wasm binary: `ort-wasm-simd-threaded.wasm` (14.8 MB) for the WASM path, or the WebGPU-capable `ort-wasm-simd-threaded.jsep.wasm` (29.5 MB) / `.asyncify.wasm` (28.7 MB). I will check in Stage 1 which one 1.31 uses for WebGPU, using the installed package (no extra download).
7. **The local Python is 3.9.0.** Current `onnxruntime` and `onnx` wheels need Python 3.10 or newer. Self-quantizing ISNet (D1, option A) and Stage 3 both need a newer Python.

## 2. Folder structure

```
RemoveBG/
  PROJECT_BRIEF.MD
  CLAUDE.md               working rules + running log (progress, issues, future work)
  README.md               user-facing overview, how to run, status
  CHANGELOG.md
  DECISIONS.md
  index.html
  package.json  package-lock.json
  tsconfig.json  tsconfig.node.json
  vite.config.ts          also holds Vitest config; dev middleware serves /models from models-cache
  playwright.config.ts    uses installed Chrome (channel: "chrome"), no browser download
  .gitignore              node_modules, dist, models-cache, test-results
  public/
    _headers              COOP, COEP, CSP. One file works for both Netlify and Cloudflare Pages
  models/
    MODELS.md             model list: source URL, license, size, sha256, what was changed
  models-cache/           git-ignored, filled once by scripts/fetch-models.mjs
  scripts/
    fetch-models.mjs      reads manifest, prints size, asks before >20 MB, verifies SHA-256, skips present files
    build-isnet.py        (if D1 = A) quantize ISNet to uint8, optional fp16; pinned versions in requirements.txt
    requirements.txt
    check-no-em-dash.mjs  fails if U+2014 appears in tracked text files
    stage3/               BiRefNet export and patch scripts (Stage 3 only)
  src/
    main.tsx  App.tsx  styles.css
    ui/                   Dropzone, Viewer (zoom/pan), BeforeAfter, Checkerboard, BrushControls,
                          RegionList, CandidateThumbs, Settings, AboutLicenses, ProgressBar,
                          StatusBanner, PerfReadout (dev only)
    state/                editor store (non-destructive edit stack, undo/redo/reset), worker client
    models/
      manifest.ts         typed manifest, the only place model facts live
      loader.ts           Cache API fetch with MB progress, SHA-256 check via crypto.subtle
    worker/
      inference.worker.ts
      protocol.ts         typed messages, transferables only
      backend.ts          WebGPU detect, self-test, WASM fallback, threads vs single-thread
      isnet.ts  birefnet.ts  sam.ts
    core/                 pure functions, no DOM, all unit tested
      geometry/           screen <-> image (zoom, pan, DPR), image <-> SAM 1024, 256 low-res -> original
      preprocess/         resize, normalize per manifest
      mask/               bilinear upscale, union, invert, fill holes, remove islands, feather, refine
      strokes/            stroke -> sample points, eraser
      export/             PNG export, canvas limit probe, tiling, streaming PNG encoder
    sw/                   service worker (Stage 4)
  tests/
    e2e/smoke.spec.ts     WASM path, real ISNet, export size check
    e2e/privacy.spec.ts   every request is same-origin, no image bytes in any request, zero requests once cached
```

Unit tests sit next to the code as `*.test.ts`.

## 3. Dependencies (installed once)

| Package | Version | Kind | Compressed download | Note |
|---|---|---|---|---|
| react, react-dom | 19.3.1 | runtime | ~1.5 MB | react-dom is 8.1 MB unpacked, needs OK (over 1 MB) |
| onnxruntime-web | 1.31.1 | runtime | 34.6 MB | **needs OK** (over 20 MB) |
| vite | 8.4.0 | dev | 0.6 MB | |
| @vitejs/plugin-react | 6.3.0 | dev | small | |
| typescript | 7.0.2 | dev | 0.4 MB + native binary | TS 7 is the native compiler; type check only, Vite transpiles |
| vitest | 5.1.2 | dev | 0.7 MB | node environment, no jsdom |
| @playwright/test | 1.65.1 | dev | small | runs your installed Chrome, so no ~150 MB browser download |
| @types/react, @types/react-dom | 19.3.x | dev | small | |

Things I am deliberately not adding: Transformers.js, a UI kit, a state library, Workbox, a PNG library (the PNG encoder will use the browser's native `CompressionStream('deflate')`), and jsdom (math tests need no DOM; canvas and export are tested in real Chrome through Playwright).

Python (only for D1 option A and Stage 3): Python 3.12, `onnx`, `onnxruntime`, `onnxconverter-common`, `numpy`, all pinned in `scripts/requirements.txt`. About 30 MB of wheels, plus the Python installer if you don't have 3.12.

Transitive packages (esbuild/rolldown native binaries and similar) will add some MB. I will report the real total after the single `npm install`.

## 4. Model manifest draft

```ts
type Backend = "wasm" | "webgpu";
interface ModelEntry {
  id: string;
  file: string;            // served from same origin: /models/<file>
  sourceUrl: string;       // where scripts/fetch-models.mjs gets it
  bytes: number;
  sha256: string;
  license: "Apache-2.0" | "MIT";
  upstream: string;
  backends: Backend[];
  input: { name: string; layout: "NCHW" | "HWC"; size: [number, number] | "long-side-1024" };
  preprocess: { scale: "max" | 255 | 256; mean: [number, number, number]; std: [number, number, number] };
  output: { name: string; post: "minmax" | "sigmoid" | "sam-logits" };
}
```

| id | file and source | bytes | sha256 | license | backends | pre / post |
|---|---|---|---|---|---|---|
| `isnet-uint8` | Pending D1. Option A: built locally from `https://github.com/danielgatis/rembg/releases/download/v0.0.0/isnet-general-use.onnx` (178,648,008 bytes fp32; GitHub publishes no hash, I compute it on download and cross-check against rembg's md5 in its source). Option B: `https://huggingface.co/onnx-community/ISNet-ONNX/resolve/main/onnx/model_uint8.onnx` | A: ~44 MB, fixed after build. B: 44,313,990 | A: after build. B: `bc5108fdc16b0ab3b4ccc70096b411f9309d208b008bca0f9ead3a4c43c90882` | Apache-2.0 (upstream DIS). B is tagged AGPL-3.0 | wasm (webgpu tested) | 1024x1024, x/max(x), mean 0.5, std 1.0 / min-max |
| `isnet-fp16` | Only if uint8 fails on WebGPU. Option A: converted locally from the same fp32 file, no extra download. Fallback: `https://huggingface.co/imgly/isnet-general-onnx/resolve/main/onnx/model_fp16.onnx` | ~88 MB. imgly: 88,152,708 | imgly: `2eb4b5dda7ec41c617e59706e5aafa1f978c9a5f983d2518d9f0ae4d6eb04f20` | Apache-2.0 (imgly tags MIT) | webgpu | same as above |
| `mobilesam-encoder` | `https://huggingface.co/Acly/MobileSAM/resolve/main/mobile_sam_image_encoder.onnx` | 28,157,093 | `580f5fb648ea1062c0aabc26217aed56921985f03f0cbbd852bba81d760cc749` | Apache-2.0 (upstream; repo tagged MIT) | wasm, webgpu | input `input_image` HWC float 0..255, long side 1024, unpadded. Normalize and pad happen in the graph. Output `image_embeddings` 1x256x64x64 |
| `sam-decoder-multi` | `https://huggingface.co/Acly/MobileSAM/resolve/main/sam_mask_decoder_multi.onnx` | 16,496,559 | `8976b90a87ba50a6a72217a5ff994f7d25ce16f2229fcc1ed259e1294c622ffe` | Apache-2.0 | wasm (small, CPU is fine) | inputs: `image_embeddings`, `point_coords` [1,N,2] in 1024 space, `point_labels` [1,N] (1 pos, 0 neg, -1 pad), `mask_input` [1,1,256,256], `has_mask_input` [1], `orig_im_size` [2]. Outputs: `masks`, `iou_predictions` [1,4], `low_res_masks` [1,4,256,256] (logits) |
| `birefnet-lite-fp16` (Stage 3) | Our own patched export, or the vetted `https://huggingface.co/wonfy/BiRefNet_lite-ONNX-webgpu/resolve/main/onnx/model_fp16.onnx`. Stock: `https://huggingface.co/onnx-community/BiRefNet_lite-ONNX/resolve/main/onnx/model_fp16.onnx` | wonfy 123,210,389. Stock 114,538,221 | wonfy `2290313b335cfdb867eefac47b46aa2b225793fc3deb4da8dbc86e71e9cff2d7`. Stock `d39b897ceb16ae654c1731f3dba0cf9b368d9cae74b5a57459b455cc8bfec402` | MIT | webgpu | 1024x1024, /255, ImageNet mean/std / sigmoid |

Optional data-saving variant, not in the default lineup: rembg's `mobile_sam.encoder.quant.onnx` (11,050,106 bytes, no published hash, quality unknown). It might be a good choice for mobile data plans. I would test it only if you want.

### Who published the community conversions (brief rule 3)

- **Acly/MobileSAM** (Hugging Face user "Acly", 2023-08-03; I believe this is the krita-ai-diffusion author, not verified). They re-exported the encoder with their own script (`export_image_encoder.py` in the repo) so preprocessing and padding happen inside the graph and the input size is dynamic. The decoders were exported with the official MobileSAM `export_onnx_model.py`. Per the card the weights are the original MobileSAM weights (`dhkim2810/MobileSAM`). I have not confirmed that by hash. They tagged it MIT, but upstream is Apache-2.0, so we list Apache-2.0 and credit both. rembg ships an encoder of almost the same size (28,157,098 bytes), so it is probably the same export (unverified).
- **wonfy/BiRefNet_lite-ONNX-webgpu** (Hugging Face user "wonfy", published 2026-10-18, unknown individual). It starts from the onnx-community fp32 export and changes the graph only, not the weights: constant folding, splitting wide Concat (up to 1024 inputs) and Split nodes into trees, Sum to Add chains, GatherND to Gather with int32 index math, then fp16 conversion with float32 I/O. They report fp32 bit-identical on CPU and about 500 ms per image on WebGPU on an RX 9070 XT. This is exactly the Stage 3 problem list. My Stage 3 plan is to read their scripts, rerun them ourselves with pinned versions, and check the hashes, not just trust the upload.
- **onnx-community/ISNet-ONNX** (Xenova, Hugging Face). Quantized variants of ISNet, tagged AGPL-3.0. Not used unless you decide otherwise (D1).

## 5. Key technical decisions (proposed)

- **Self-host all models and ORT wasm on the same origin.** CSP then needs only `connect-src 'self'` and no third-party host at all. `fetch-models.mjs` fills `models-cache/`, dev serves it, and the build copies it into `dist/models/`. Deploying from a local build means no re-download.
- **CSP draft:** `default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self'; img-src 'self' blob: data:; style-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`. Plus `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp`.
- **Backend Auto:** `navigator.gpu.requestAdapter()`, then create a WebGPU session, then a self-test run on a constant image (output must be finite, inside the expected range, and not constant). If anything fails, use WASM. The result is remembered per model and adapter. Settings show the active backend and allow Auto, WebGPU, or WASM.
- **ISNet int8 on WebGPU:** I expect quantized ops to fall back to CPU or misbehave on WebGPU. I will measure this, not assume it: same image on WASM uint8 and WebGPU uint8, compare masks (IoU, mean difference, timing). If it fails, `isnet-fp16` needs your approval to fetch or build. I can try WebGPU on this machine through your installed Chrome. That is one GPU only, and I will report it as such.
- **Mask storage:** each region mask is stored at SAM working resolution (long side 1024, padding cropped) and the auto cut-out mask at 1024x1024, as Uint8. The edit stack is a list of operations that point to these masks (add region, toggle, delete, remove/keep, cleanup params), so undo/redo is cheap and the original ImageBitmap is never touched. Composition happens at display resolution for preview, and at original resolution in strips only for export.
- **SAM points:** each stroke is resampled by arc length to clamp(length/spacing, 8, 16) points plus 2 at each end. Negative strokes (toggle, right-click, or Alt) get label 0, and a pad point with label -1 is added. The previous low-res mask can be fed back as `mask_input` to refine amorphous areas like sky. The decoder's 4 outputs are index 0 (single) and 1 to 3 (multi); thumbnails show the top 3 by IoU.
- **Huge images:** at startup, probe the real canvas area limit. Above it, decode and compose in strips, and encode the PNG with our own streaming encoder (`CompressionStream`), so no full-size canvas is ever needed. If even that is not possible, show a clear warning that offers the maximum size. Never downscale silently.
- **Export test:** a Playwright test in real Chrome asserts the PNG IHDR width and height equal the input (including an EXIF-rotated JPEG fixture). Vitest covers the size math and PNG header parsing.
- **No em dashes:** `check-no-em-dash.mjs` runs with the tests and in a git pre-commit hook.

## 6. Data budget

One-time on this machine:

| Item | Size | When |
|---|---|---|
| npm install (all deps) | ~40 MB estimated | start of Stage 1 |
| ISNet | 178.6 MB (D1 option A) or 44.3 MB (option B) | Stage 1 |
| Python 3.12 + wheels | ~55 MB, only if D1 = A | Stage 1 |
| MobileSAM encoder + decoder | 44.7 MB | Stage 2 |
| BiRefNet lite fp16 | ~115 to 123 MB, plus fp32 if we re-patch ourselves (224 MB) | Stage 3, only if you agree |
| Playwright browser | 0 (uses installed Chrome) | |

For end users on first use: the ORT wasm (14.8 MB, or about 29 MB for WebGPU) plus ISNet (about 44 MB). Region selection adds 44.7 MB. All of it is cached after the first download.

## 7. Questions for you

1. **Hosting:** Netlify, Cloudflare Pages, or other? I recommend Netlify. As far as I know, Cloudflare Pages has a 25 MiB per-file limit (please confirm it is still current). ISNet (44 MB), the MobileSAM encoder (28 MB), and the WebGPU ORT wasm (29.5 MB) all exceed it. That means splitting files into chunks and reassembling them in the loader, or hosting models on R2 and adding that host to CSP.
2. **Commercial use ever?** This affects the DIS5K dataset caveat and how strict we are about tags like the AGPL one.
3. **D1, ISNet uint8 source:** A) download the Apache-2.0 fp32 from rembg once (178.6 MB), then build uint8 (and fp16 if needed) locally. This needs Python 3.12. B) use the onnx-community uint8 (44.3 MB) despite its AGPL-3.0 tag. C) something else. I recommend A.
4. **Approvals for Stage 1:** the `onnxruntime-web` install (34.6 MB), the other dependencies above (react-dom is over 1 MB), and `git init` in this folder for the small commits the brief asks for.
