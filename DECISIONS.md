# Decisions

Each entry: the decision, why, and anything not yet verified.

## Open

- **D1. ISNet uint8 source.** Proposed: build it locally from rembg's Apache-2.0 fp32 `isnet-general-use.onnx` (178,648,008 bytes), because the only ready-made uint8 (onnx-community/ISNet-ONNX) is tagged AGPL-3.0. Waiting on the user.
- **D2. Hosting target.** Proposed: Netlify. Cloudflare Pages' per-file limit (25 MiB, as far as I know, unverified) is smaller than several of our files. Waiting on the user.
- **D3. Commercial use.** Unknown. It affects the DIS5K dataset terms caveat. Waiting on the user.

## Proposed (Stage 0, not yet approved)

- **D4. Self-host models and ORT wasm on the same origin.** This keeps CSP `connect-src 'self'` with no third-party host.
- **D5. ISNet preprocessing follows rembg** (x / per-image max, minus 0.5, std 1.0, min-max output), not the `(x - 128) / 256` used by the HF configs. Both go in the manifest. The difference is small and not yet measured.
- **D6. MobileSAM from Acly/MobileSAM** (encoder with in-graph preprocessing, input HWC float `[H, W, 3]`; multi-mask decoder). Listed as Apache-2.0 (upstream), although the repo is tagged MIT. That the weights are unchanged is not verified by hash.
- **D7. No PNG library.** Our own streaming encoder uses `CompressionStream('deflate')`, so huge images can be exported without a full-size canvas.
- **D8. Playwright uses the installed Chrome** (`channel: "chrome"`) to avoid a browser download.
- **D9. Vitest runs in the node environment** (no jsdom). Canvas and export behaviour is tested in real Chrome through Playwright.

## Unverified

- Whether ISNet uint8 runs correctly on the WebGPU EP. Planned: an empirical test in Stage 1.
- Which wasm binary onnxruntime-web 1.31.1 loads for WebGPU (jsep 29.5 MB or asyncify 28.7 MB).
- The DIS5K dataset license terms.
