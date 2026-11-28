# CLAUDE.md

Private, in-browser background remover with selective region removal. The full spec is in [PROJECT_BRIEF.MD](PROJECT_BRIEF.MD). The current plan is in [docs/PLAN.md](docs/PLAN.md). Recorded choices are in [DECISIONS.md](DECISIONS.md).

## Rules that always apply

- No em dashes (U+2014) anywhere: UI copy, docs, comments, commit messages.
- Limited mobile data. Ask before any download over 20 MB and state its size first. Models download once into `models-cache/` (git-ignored) through `scripts/fetch-models.mjs`, which verifies SHA-256 and skips files that are present. Never re-download. Install npm dependencies in one planned step.
- Ask before: any download over 20 MB, any dependency over 1 MB, changing the model lineup.
- Only MIT or Apache-2.0 models. Never RMBG-1.4 or RMBG-2.0. Report who published a community conversion and what was changed before using it.
- No backend, no analytics, no third-party scripts. All inference runs in a Web Worker.
- Stop after each stage. Summarize what works and what could not be tested, then wait for the user's go-ahead.
- Never claim WebGPU or mobile verification that was not actually performed.
- Keep this log updated at the end of every work session.
- Git: public repo https://github.com/Banukajanith2/RemoveBG, branch `main`. Small, well-named commits. Never add Claude as co-author (no `Co-Authored-By` trailer, no "Generated with" lines) in commits or PRs.

## Log

### Progress

- 2026-11-29: Stage 0 (plan) written to docs/PLAN.md. Model URLs, sizes, and hashes checked through the HF and GitHub APIs (metadata only). Waiting on: hosting target, commercial yes/no, ISNet uint8 source (D1), and approval for the onnxruntime-web install (34.6 MB).
- 2026-11-29: git initialized, public repo Banukajanith2/RemoveBG created with the Stage 0 docs.

### Issues and solutions

- 2026-11-29: The only ready-made ISNet uint8 (onnx-community/ISNet-ONNX) is tagged AGPL-3.0, while upstream DIS is Apache-2.0. Proposed fix: quantize ourselves from rembg's fp32 file. Pending user decision D1.
- 2026-11-29: The MobileSAM encoder (Acly export) takes HWC float 0..255 at dynamic size with normalize and pad inside the graph, not 1x3x1024x1024. Fix: resize the long side to 1024 and send the unpadded image. The coordinate math still assumes bottom/right padding.
- 2026-11-29: The local Python is 3.9, which is too old for current onnxruntime/onnx wheels. Python 3.10 or newer is needed for quantization and Stage 3.
- 2026-11-29: The onnxruntime-web npm tarball is 34.6 MB, which needs approval under the data rule.

### Future improvements

- Offer the quantized MobileSAM encoder (rembg `mobile_sam.encoder.quant.onnx`, 11 MB) as a data-saver option after a quality comparison.
- If hosting on Cloudflare Pages, chunk large model files under the per-file limit and reassemble them in the loader.
- Consider feeding the previous SAM low-res mask back as `mask_input` to improve amorphous regions (sky).
