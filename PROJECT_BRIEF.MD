# Project: private, in-browser background remover with selective region removal

## Goal
Build a free web app that removes image backgrounds entirely in the user's browser. No image is ever uploaded, stored, or sent anywhere. It must also let the user remove or keep specific regions by drawing on the photo (for example: remove only the sky, or sky + road, while keeping a person on a motorbike). Download must be at the ORIGINAL image dimensions (a 1920x1080 upload exports as a 1920x1080 PNG).

## Hard constraints
1. Privacy: all inference and image processing run client-side. After models are downloaded, the app must work with zero network requests. No analytics, no trackers, no third-party scripts. Add a strict Content Security Policy (connect-src limited to 'self' plus the single model host if models are not self-hosted).
2. Data usage: I am on a limited mobile data plan. Do NOT download any file over 20 MB without asking me first, and tell me the size before each download. Download each model ONCE into ./models-cache (git-ignored) using a script that verifies SHA-256 and skips files already present. Never re-download during development. Do not run `npm install` repeatedly with changing dependencies; plan dependencies up front.
3. Licensing: use only models with permissive licenses (MIT, Apache-2.0). Do NOT use RMBG-1.4 or RMBG-2.0 (non-commercial terms). Create a models/MODELS.md and an in-app "About / Licenses" panel listing each model, its source URL, license, and size. Before using any community-converted model, tell me who published it and what was changed.
4. No em dashes anywhere: not in UI copy, docs, comments, or commit messages. Use commas, periods, or parentheses.
5. Static site only (no backend). It must be deployable on any static host.

## Stack
- Vite + React + TypeScript (strict mode).
- onnxruntime-web used directly (not Transformers.js), so I control preprocessing, backends, and memory.
- All inference in a dedicated Web Worker. The main thread must stay responsive. Use transferable ArrayBuffers/ImageBitmap, avoid copies.
- Backend selection: use WebGPU when navigator.gpu.requestAdapter() succeeds AND the model passes a quick self-test run on a small dummy input; otherwise fall back to WASM. Let the user see which backend is active and override it in settings.
- WASM multithreading needs cross-origin isolation (COOP/COEP headers). Provide header config files for Netlify (_headers) and Cloudflare Pages, and make the app degrade gracefully to single-threaded WASM when not isolated, with a visible note.

## Models (verify every URL and size before use, and report anything that differs)
- Default whole-image remover: ISNet general-use (Apache-2.0, input 1024x1024). Use the int8/uint8 quantized file (~44 MB) for the WASM path, and an fp16 or fp32 file for WebGPU if int8 does not run correctly there. Find out empirically and report.
- Optional "High quality" mode: BiRefNet_lite at 1024x1024 (MIT), fp16 (~115 MB), WebGPU only. The stock onnx-community export is known to fail on onnxruntime-web WebGPU (bad_alloc, ops falling back to CPU). Stage 3 below handles this. Do not block earlier stages on it.
- Selection model: MobileSAM (TinyViT encoder ~28 MB + SAM mask decoder ~16 MB, Apache-2.0). SAM-style I/O: encoder takes 1x3x1024x1024, outputs 1x256x64x64 embeddings, run once per image and cached; decoder takes embeddings + point prompts (+ labels) and returns low-res masks.
- Models load lazily: only download a model when the user first uses the feature that needs it. Cache with the Cache API (or a service worker) so each model downloads once per user. Show a progress bar with MB downloaded and a clear "downloaded once, cached on your device" message.
- Maintain a typed model manifest (id, url, bytes, sha256, license, backends, input size, preprocessing params) and load everything through it.

## Core image pipeline (must be correct)
1. Decode the upload with createImageBitmap(file, { imageOrientation: 'from-image' }) so EXIF rotation is respected. Keep the original ImageBitmap at full resolution for the final export. Never overwrite it.
2. Work at model resolution only for inference: resize to the model input (1024x1024 for ISNet and BiRefNet; for SAM, resize long side to 1024 and pad, tracking the scale and padding so coordinates map back exactly).
3. Normalize per each model's spec (ISNet: mean/std as used by rembg's DIS session; BiRefNet: ImageNet mean/std, output is LOGITS so apply sigmoid; ISNet output is min-max normalized). Put these in the manifest and unit test them.
4. Upscale the mask to the original width x height (bilinear, then optional edge refinement), then write it into the alpha channel of the ORIGINAL pixels. Never export from a downscaled copy.
5. Export PNG with alpha at exactly the original dimensions via OffscreenCanvas.convertToBlob (fall back to canvas.toBlob). Add a test asserting output width and height equal input.
6. Handle canvas limits: iOS Safari caps canvas area (about 16.7 megapixels). Detect the limit, and if the image exceeds it, process in tiles or warn clearly and offer the maximum supported size. Do not silently downscale.
7. Optional edge quality: add a "Refine edges" toggle (guided-filter style or simple feathering of the mask using the full-resolution image as guide), off by default. Keep it cheap.

## Selective region removal (the key feature)
User flow: upload, run (or skip) auto cut-out, or choose "Select regions". In select mode:
- The user draws a brush stroke over the area they want to target (for example, across the sky). Show the stroke live on a canvas overlay. Brush size adjustable. Eraser to undo parts of a stroke.
- Positive strokes (default) mark "this area". Negative strokes (toggle or right click or modifier key) mark "not this area" for refinement.
- Convert each stroke into a small set of sample points (evenly spaced along the path, capped at a sensible number such as 8 to 16, with a few extra points at the ends) and send them as SAM point prompts. Run the encoder once per image (show a progress state), cache the embedding in the worker, then run the decoder on every stroke change (it should feel near-instant).
- Show the detected region as a semi-transparent colored overlay with marching-ants outline on top of the photo. Display the multi-mask candidates from the decoder (top 3) as small thumbnails the user can pick between when the result is ambiguous.
- A Confirm button commits the region into a list of "selected regions". The user can add more regions (for example sky, then road) and each is stored as its own mask so it can be toggled or deleted individually. The union is what gets acted on.
- Two actions on the union: "Remove selected" (make selected pixels transparent, keep the rest) and "Keep selected" (invert: keep only selected, remove the rest). Both apply at ORIGINAL resolution using the upscaled mask.
- Combine with auto cut-out: the user can run the whole-image remover first, then remove extra regions from the result, or start from region selection only. Maintain a non-destructive edit stack of masks, with full undo/redo and a reset. The original is never modified.
- Mask coordinate handling is the most bug-prone part. Write unit tests for: stroke coordinates in screen space to image space (with zoom and pan), image space to SAM padded 1024 space, and SAM low-res mask (256x256) back to original resolution.
- Be honest in the UI when a result looks fragmented (SAM can struggle with large amorphous areas like sky). Offer helpful tools: "Add more strokes", "Fill holes" and "Remove small islands" cleanup sliders on the selected mask, and a feather slider.

## UI/UX
- Single page, clean, fast, mobile-friendly. Drag and drop or file picker. Original vs result before/after slider. Checkerboard preview for transparency. Zoom and pan (wheel, pinch, space-drag).
- Clear states: idle, downloading model (with MB progress), running, ready, error. Plain-language errors (for example "Your browser ran out of memory, try the Fast model").
- Settings: model choice (Fast = ISNet, High quality = BiRefNet_lite when available), backend (Auto, WebGPU, WASM), edge refinement toggle.
- A visible privacy statement: "Your photos never leave this device." Back it up by actually satisfying the constraints above.
- Download buttons: PNG with transparency at original size; optional mask-only PNG; optional "replace background with solid color" export.
- Accessibility: keyboard operable controls, labels, sufficient contrast, reduced-motion respect.

## Milestones (STOP after each one, summarize what works, what you could not test, and wait for my go-ahead)
Stage 0: Plan. Propose the file/folder structure, the dependency list (so installs happen once), the model manifest draft with exact URLs and sizes, and any decisions you want my input on. No code yet. Ask me about hosting target (Netlify, Cloudflare Pages, or other) and whether this will ever be commercial.
Stage 1: Whole-image cut-out with ISNet. Vite scaffold, worker, model manifest and download script with checksum and cache, WASM backend plus WebGPU attempt with fallback, EXIF-correct decode, mask upscale to original size, PNG export at original dimensions, before/after view. Tests for preprocessing, mask resize, and export dimensions.
Stage 2: Selective regions with MobileSAM. Stroke tool, point sampling, encoder caching, decoder prompts, overlay and confirm flow, multi-region union, Remove and Keep modes, undo/redo, zoom and pan with correct coordinate math and tests.
Stage 3 (optional, ask me first): BiRefNet_lite WebGPU. Write a reproducible Python script (document exact package versions) that exports BiRefNet_lite to ONNX and patches it for onnxruntime-web WebGPU (known issues: ops falling back to CPU, bad_alloc, wide Concat nodes exceeding storage-buffer limits, GridSample in fp16). Compare against any existing community patched exports, but do not depend on an unvetted upload without telling me. Do not run large downloads or conversions without asking.
Stage 4: Polish and ship. Edge refinement, tile fallback for huge images, service worker for offline use, CSP and headers, license panel, accessibility pass, production build, deployment notes, and a manual WebGPU/mobile test checklist for me to run.

## Testing expectations
- Unit tests (Vitest) for all math: preprocessing, normalization, coordinate transforms, mask upscaling, stroke-to-points.
- A Playwright smoke test on the WASM path (headless WebGPU is unreliable, so do not pretend to have verified it). For WebGPU and mobile, give me a short manual checklist and tell me exactly what to report back (browser, GPU, image size, timings, console errors).
- Include a dev-only perf readout (model load time, encoder time, decoder time, mask upscale time, peak memory if available).
- Add a test or script that proves no network request contains image data and that no requests occur after models are cached.

## Working agreement
- Read this whole brief, then start with Stage 0. Do not skip ahead.
- Make small, well-named commits. Keep a CHANGELOG and a DECISIONS.md recording choices and anything unverified.
- If a model URL, size, license, or API differs from what I described, tell me instead of silently substituting.
- If you are unsure whether something works on a real GPU or phone, say so plainly. Do not claim verification you could not perform.
- Ask me before: any download over 20 MB, adding a dependency over 1 MB, or changing the model lineup.