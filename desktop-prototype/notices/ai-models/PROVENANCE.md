# Third-Party On-Device AI Model Provenance & Licenses (Step 46 Two-Track, 24MP Verified)

JS Photo Editor downloads on-device AI models strictly on-demand when a user activates an AI feature.
Initial page load transfers zero runtime or model bytes. WASM and weights are verified locally and cached for on-device inference. No NC or Places2 weights are used. All weights are verified by SHA-256 pins in `ui-prototype/ai-model-manifest.js`.

## Runtime

- **ONNX Runtime Web (`onnxruntime-web` 1.31.1)** — [MIT](../LICENSE.onnxruntime-web.txt) — Copyright (c) Microsoft Corporation — https://github.com/microsoft/onnxruntime — [Asyncify distribution and hashes](../onnxruntime-web/PROVENANCE.md)

## Verbatim License Texts

- Verbatim third-party license texts and copyright notices (Apache-2.0, BSD-3-Clause, MIT, CC-BY-4.0 attribution/modification notice, and HUSTVL-1.0 reference): [THIRD-PARTY-LICENSES.txt](./THIRD-PARTY-LICENSES.txt)
- Full text of HUSTVL License 1.0 (for `hustvl/Moebius`): [HUSTVL-LICENSE-1.0.txt](./HUSTVL-LICENSE-1.0.txt)

## Shared Models (`JSPE-F066`)

1. **YuNet Face Detector (`yunet-2023mar-v1`)** — MIT — https://huggingface.co/opencv/face_detection_yunet
2. **MediaPipe Face Landmarker (`mediapipe-facemesh-v1`)** — Apache-2.0 — https://huggingface.co/Heliosoph/mediapipe-face-onnx

## Track A — Low-Spec (`lite`) Models

3. **MobileNetV4-Conv-Small FP16 (`mobilenetv4-small-fp16-v1`, `JSPE-F066`)** — Apache-2.0 — https://huggingface.co/onnx-community/mobilenetv4_conv_small.e2400_r224_in1k
4. **U²-Net-P FP16 (`u2netp-fp16-v1`, `JSPE-F021`)** — Apache-2.0 — https://huggingface.co/NextEra-Development/u2netp-onnx
5. **MODNet FP16 (`modnet-fp16-v1`, `JSPE-F021`)** — Apache-2.0 — https://huggingface.co/Xenova/modnet
6. **Depth Anything V2 Small Q4F16 (`depth-anything-v2-small-q4f16-v1`, `JSPE-F021`)** — Apache-2.0 — https://huggingface.co/onnx-community/depth-anything-v2-small
7. **Real-ESRGAN General x4v3 FP16 / FP32 (`realesr-general-x4v3-fp16-v1` / `fp32-v1`, `JSPE-F051`)** — BSD-3-Clause — https://github.com/xinntao/Real-ESRGAN/releases/tag/v0.2.5.0
8. **Offline Structure-Patch Healing (`structure-patch`, `JSPE-F052`)** — Built-in 0 B algorithm (GPL-3.0-or-later)

## Track B — High-Spec (`high`, 24MP RAW & `< 1 GiB ΔVRAM` Verified)

9. **DINOv2-with-Registers-Base Q4F16 (`dinov2-reg-base-q4f16-v1`, `JSPE-F066`)** — Apache-2.0 — https://huggingface.co/onnx-community/dinov2-with-registers-base
10. **IS-Net General Use FP16 (`isnet-general-fp16-v1`, `JSPE-F021`)** — Apache-2.0 — https://huggingface.co/SacredNoir/isnet-general-use-onnx · https://github.com/xuebinqin/DIS
11. **Depth Anything 3 Small Q4F16 (`depth-anything-3-small-q4f16-v1`, `JSPE-F021`, 700×700)** — Apache-2.0 — https://huggingface.co/depth-anything/DA3-SMALL
12. **2xNomosUni_span_multijpg_ldl FP16 (`span-nomos-ldl-x2-fp16-v1`, `JSPE-F051`, 2× 24MP ≤ 10 s)** — [CC-BY-4.0](https://creativecommons.org/licenses/by/4.0/) — Philip Hofmann (Phips). JS Photo Editor converted the weights to FP16 ONNX. SPAN architecture (CVPRW 2024, Apache-2.0) — https://huggingface.co/Phips/2xNomosUni_span_multijpg_ldl
13. **darktable RealPLKSR 4× (PLKSR, Dongheon Lee et al.) FP16 (`realplksr-x4-fp16-v1`, `JSPE-F051`)** — MIT — https://huggingface.co/darktable-org/upscale-realplksr-onnx
14. **Moebius 0.22B Pretrained Q4F16 (`moebius-022b-q4f16-v1`, `JSPE-F052`, non-Places2)** — [HUSTVL License 1.0](./HUSTVL-LICENSE-1.0.txt) (Apache-2.0-based, verbatim copy under §4(a)). **Modified by JS Photo Editor (§4(b))** — converted `pretrained/diffusion_pytorch_model.bin` to Q4F16 ONNX with 151 `Conv1×1→Linear` rewrites. Official model and source (§4(e)) — [Moebius](https://huggingface.co/hustvl/Moebius)
15. **TAESDXL Encoder & Decoder FP16 (`taesdxl-encoder-fp16-v1`, `taesdxl-decoder-fp16-v1`, `JSPE-F052`)** — MIT — https://huggingface.co/madebyollin/taesdxl

All SHA-256 digests and ≤ 20 MiB chunk hashes are pinned verbatim in `ui-prototype/ai-model-manifest.js`.
