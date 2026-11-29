# removebg

A free background remover that runs entirely in your browser. Your photos are never uploaded, stored or sent anywhere: the AI models are downloaded once to your device and every pixel is processed locally.

**Live: [removebg-banuka.netlify.app](https://removebg-banuka.netlify.app)**

Built by [Banuka Janith](https://github.com/Banukajanith2).

## What it does

- **Auto cut-out.** One click removes the background of the whole photo.
  - **Fast** (ISNet, 47 MB) runs on the GPU or the CPU.
  - **Fast GPU** (ISNet fp16, 90 MB) and **High quality** (BiRefNet lite, 123 MB, cleaner edges) run on the GPU only.
- **Select regions.** Paint over an area (for example the sky, or the sky and the road), refine with "not this" strokes, pick the best of three suggestions, and remove or keep the selected regions. Undo, redo and reset work throughout, and the original is never modified.
- **Full quality downloads.** A transparent PNG, the mask on its own, or the photo on a solid colour, always at the exact size of the original photo. Large photos (tested with 48 megapixels) are exported in strips, so nothing is downscaled.
- **Refine edges** (optional) snaps the cut to edges in the photo.
- **Works offline** after the first visit.

## Privacy

- **No backend.** It's a static site: no server code, no analytics, no trackers, no third-party scripts or fonts.
- **Strict Content Security Policy.** Network connections are limited to the site itself (`connect-src 'self'`).
- **Automated tests check the promise.** They verify that every request is a same-origin GET with no body, that no request carries image data, that a cached model is never downloaded again, and that the app runs a cut-out with the network switched off.

## How it works

- **The page stays responsive.** Models run in a Web Worker with [onnxruntime-web](https://github.com/microsoft/onnxruntime).
- **GPU when it's correct, otherwise CPU.** WebGPU is used only if the browser offers it and the model passes a quick self-test against reference output. The result is remembered per device. Otherwise the WebAssembly CPU path is used, multithreaded when the page is cross-origin isolated.
- **Downloads are split and verified.** Models and the runtime are served in 8 MB parts. They are joined in the browser, checked against their SHA-256, and kept in the Cache API.
- **Region selection** uses MobileSAM. The image encoder runs once per photo; the small decoder runs for each brush stroke.
- **The original photo is never touched.** Masks are computed at model resolution, scaled up to the original size, and written into the alpha channel of the original pixels by a streaming PNG encoder.

## Models and licenses

| Model | Used for | License | Source |
|---|---|---|---|
| ISNet general-use (int8 weights, and fp16) | Fast, Fast GPU | Apache-2.0 | [xuebinqin/DIS](https://github.com/xuebinqin/DIS), converted from the [rembg](https://github.com/danielgatis/rembg) ONNX export by `scripts/build_isnet.py` |
| BiRefNet lite (fp16, patched for WebGPU) | High quality | MIT | [ZhengPeng7/BiRefNet](https://github.com/ZhengPeng7/BiRefNet), from the [onnx-community export](https://huggingface.co/onnx-community/BiRefNet_lite-ONNX), patched by `scripts/build_birefnet.py` |
| MobileSAM encoder + SAM mask decoder | Select regions | Apache-2.0 | [ChaoningZhang/MobileSAM](https://github.com/ChaoningZhang/MobileSAM), ONNX files from [Acly/MobileSAM](https://huggingface.co/Acly/MobileSAM) |
| onnxruntime-web 1.31.1 | Inference engine | MIT | [microsoft/onnxruntime](https://github.com/microsoft/onnxruntime) |

Exact file sizes and SHA-256 hashes are in [`src/models/manifest.ts`](src/models/manifest.ts). BiRefNet and ISNet were trained on data that includes DIS5K, whose terms restrict commercial use. This project is personal and non-commercial.

## Run it locally

Requirements: Node.js 24, and Python 3.12 for building the models (managed with [uv](https://github.com/astral-sh/uv)).

```sh
npm install

# Model sources: about 447 MB, downloaded once into models-cache/ and checked by SHA-256.
# Files over 20 MB need --yes=<id>, or an interactive "y".
node scripts/fetch-models.mjs --list
node scripts/fetch-models.mjs --yes=isnet-general-use-fp32,mobilesam-encoder,sam-decoder-multi,birefnet-lite-fp32

# Python tools for building the models
python -m pip install uv
python -m uv venv --python 3.12 scripts/.venv
python -m uv pip install --python scripts/.venv/Scripts/python.exe -r scripts/requirements.txt   # macOS/Linux: scripts/.venv/bin/python

npm run models:build                                      # ISNet: int8 weights, uint8, fp16
scripts/.venv/Scripts/python.exe scripts/build_birefnet.py  # BiRefNet: WebGPU patch, fp16, verification report

npm run dev        # http://localhost:5173 (dev only: ?backend=wasm|webgpu|auto, ?model=<id>, ?perf=1)
```

## Tests

```sh
npm test               # em dash check + unit tests (preprocessing, coordinates, masks, PNG encoder, ...)
npx playwright test    # builds, serves dist with the production headers, runs in your installed Chrome
```

- **Covered by the browser tests:** export size equals input size, EXIF rotation, privacy (no image data in any request, models fetched once), offline use, CSP, region selection, layout on phone and desktop widths, and accessibility (axe, WCAG 2.1 AA).
- **GPU is not asserted.** The browser tests run on the CPU path only, because headless WebGPU is not reliable.
- **Optional extras:** `BENCH=1 npx playwright test bench` benchmarks models against the dev server, and `SCREENS=1 npx playwright test screens` saves screenshots.
- **Your own photo:** put a test photo at `tests/fixtures/local/testimg.jpg` (git-ignored) to run the extra real-photo tests.

## Deploy (Netlify)

The model files are not in git, so build locally and deploy the `dist` folder with the Netlify CLI instead of a git-triggered build:

```sh
npm run build                                   # fails if any file in dist is over 10 MB
npx netlify-cli deploy --dir=dist               # draft URL to check first
npx netlify-cli deploy --dir=dist --prod
```

This repo's own site is wired up as `npm run deploy` (build, then a production deploy to the linked Netlify site).

- **About `dist`:** it's about 335 MB in total, mostly models in 8 MB parts. A visitor only downloads what they use: about 15 to 29 MB of runtime plus 47 MB for the Fast model, and more only if they choose other models or region selection.
- **Headers:** `public/_headers` sets the Content Security Policy, the cross-origin isolation headers (needed for multithreaded WASM), and caching.
- **Other static hosts:** any host works if it can send those headers.

## Manual test checklist (GPU and phones)

Automated tests cannot prove that WebGPU or phones work. To check a device:

1. Open the site and choose a photo, ideally a person or an object against sky.
2. Press **Remove background** with **Auto**. Note what the sidebar says after "Ran on".
3. On a desktop, try **Fast GPU** and **High quality** if your browser has WebGPU.
4. Open **Select regions**, paint across the sky, confirm, and press **Remove selected**.
5. Download, then open the PNG and check its size and edges.
6. Turn on airplane mode, reload, and repeat step 2.

Please report:

- the device, browser and version;
- the GPU, which is shown after "Ran on";
- the photo size;
- the times shown after a run (add `?perf=1` to the address for details);
- any message in the app;
- any errors in the browser console.

## License

The code is under the [MIT License](LICENSE). The models keep their own licenses (Apache-2.0 and MIT, see above).
