# JS Photo Editor (JSPE)

**Free ($0) · Open Source (GPL-3.0-or-later) · No login required · 100% local processing (WebGPU / WASM) · Web & Windows 64-bit**

**JS Photo Editor** is a local-first, open-source RAW photo editor built on a **DaVinci-style fixed-order Stack pipeline** in **32-bit floating-point Linear DaVinci Wide Gamut (DWG)**. Open any size of RAW (up to **180 MP tested** on synthetic 16-bit Bayer DNG with **15–51 ms** edit latency and **189 ms** 100% zoom), run **Direct WebGPU AI Noise Reduction** across all camera makes & ISOs, grade in **true HDR (+4 EV PQ / BT.2020 & OpenEXR)**, extract **33³ `.cube` 3D LUTs** from images or video, and migrate **Lightroom Classic** `.lrcat` / `.xmp` / `.lrtemplate` / `.dcp` libraries — directly in your browser with zero uploads.

[Official Website (EN)](https://jspe.app/en/) · [공식 홈페이지 (KO)](https://jspe.app/) · [公式サイト (JA)](https://jspe.app/ja/) · [简体中文](https://jspe.app/zh-hans/) · [繁體中文](https://jspe.app/zh-hant/) · [Launch Web Editor](https://jspe.app/editor/) · [Try 41-RAW Demo](https://jspe.app/editor/?demo=1) · [Manual](https://jspe.app/en/manual) · [Release Notes (110 Versions)](https://jspe.app/en/updates)

**[Download Windows x64 v0.42.0 (.zip, 32.2 MB)](https://jspe.app/downloads/js-photo-editor-desktop-v0.42.0-win64.zip)** · **[Standalone .exe (121.1 MB)](https://jspe.app/downloads/js-photo-editor-desktop-v0.42.0-win64.exe)** · **[SHA256SUMS.txt](https://jspe.app/downloads/SHA256SUMS.txt)** · [GitHub Releases](https://github.com/JSPE-Labs/jspe-releases/releases/tag/v0.42.0)

| Feature | JS Photo Editor (v0.42.0) | Adobe Lightroom Classic | darktable |
| --- | --- | --- | --- |
| **Price & Account** | **Free ($0) · No login · No watermark** | Paid subscription · Account required | Free · Open source |
| **Edit Architecture** | **Fixed-order Stack · Final View · Preset/3D LUT export** | Single-panel fixed order | Module pipeline |
| **Runtime** | **Browser (WebGPU/WASM) & Windows 64-bit app** | Windows / macOS app | Linux / Windows / macOS app |
| **RAW Scale** | **Open any size of RAW (up to 180 MP tested: 15–51 ms edit, 189 ms 100%)** | Full desktop RAW | Full desktop RAW |
| **AI Noise Reduction** | **Local Direct WebGPU AINR (all makes & ISOs, 0–200%, 48.5 s on RTX 3080)** | AI Denoise | Profiled denoise |
| **Color & HDR** | **32-bit FP32 Linear DWG · True HDR (+4 EV PQ/BT.2020, OpenEXR)** | HDR editing | 32-bit float · HDR input |
| **Color Grading** | **Oklab 6-axis ±180° curves, 4-zone wheels, RGB+Luma Waveform & Vectorscope** | Tone curves & 3-way wheels | RGB/Lab modules |
| **Migration** | **`.lrcat` (up to 128 MiB), `.xmp`, `.lrtemplate`, `.dcp`, SD card, Google Drive** | Native `.lrcat` | Partial XMP sidecars |
| **Languages** | **Korean · English · Japanese · Simplified & Traditional Chinese (live switch, zero reload)** | Multilingual | Multilingual |

---

### 한국어 소개

JS Photo Editor는 웹과 Windows에서 쓰는 무료 오픈소스 사진 편집기입니다. 원본을 그대로 두고 사진마다 보정 순서와 설정을 고정 순서 **작업 스택(Just Stack)** 에 저장합니다. 사진 현상과 AI 노이즈 제거는 100% 내 기기(WebGPU·WASM)에서 실행됩니다. Google Drive와 Google 포토에서 가져올 때만 해당 계정 연결이 필요합니다.

처음이라면 **[41장 RAW 데모 열기](https://jspe.app/editor/?demo=1)** 에서 엄선한 실제 RAW 41장(16장 시작 · 추가 로드)을 바로 시험해 보세요. 내 사진으로 시작하려면 **[웹에서 바로 편집](https://jspe.app/editor/)** 을 선택하세요.

**[Windows v0.42.0 다운로드 (.exe)](https://jspe.app/downloads/js-photo-editor-desktop-v0.42.0-win64.exe)** · **[휴대용 ZIP (32.2 MB)](https://jspe.app/downloads/js-photo-editor-desktop-v0.42.0-win64.zip)** · [매뉴얼](https://jspe.app/manual)

## 주요 기능

| 영역 | 기능 |
| --- | --- |
| 작업 스택 (Just Stack) | 고정 순서 카드 기반 보정, 최종 결과 미리보기(Final View), 가상 사본과 최대 4장 다중 비교, 전역 테마 4종, 단축키 38개. Windows에서는 컬러 그레이딩을 독립 창으로 분리할 수 있습니다. |
| RAW 현상과 대용량 스트리밍 | 선형 DaVinci Wide Gamut(DWG) 32비트 부동소수점 파이프라인, LibRaw 0.22.1 기반 디코딩, 온디맨드 스트라이프 스트리밍(합성 180 MP RAW 편집 지연 15~51 ms 검증). |
| AI 노이즈 제거 (AINR) | 카메라 제조사와 ISO에 관계없이 **AINR 적용** 한 번으로 Direct WebGPU(WGSL) 추론을 수행합니다. |
| 색과 HDR | Oklab H→H ±180° 6축 커브, 4-zone 컬러 휠(밝기 범위 포함), 실시간 RGB+밝기 웨이브폼·벡터스코프, 확장 HDR(+4 EV PQ/BT.2020·OpenEXR), 필름 시뮬레이션 10종, Lensfun 광학 보정. |
| 마이그레이션과 내보내기 | Lightroom Classic `.lrcat`(최대 128 MiB), `.xmp`·`.lrtemplate` 프리셋, `.dcp` 프로필, 33³ `.cube` 3D LUT 추출·내보내기, JPEG/PNG(SDR·HDR PQ)/TIFF/WebP/OpenEXR/Linear DNG 1.4 출력. |

카탈로그, 프리셋, 작업 스택과 설정은 [스키마 이관 모듈](ui-prototype/storage-schema.js)이 버전별로 안전하게 변환합니다.

## 로컬에서 실행하기

Node.js 24 이상과 Git이 필요합니다. 저장소 루트에서 실행하세요.

### 웹 편집기

```powershell
$env:REA_PREVIEW_PORT = '0'
node ui-prototype/server.mjs
```

개발 서버가 RAW 디코더(SharedArrayBuffer)에 필요한 출처 격리 헤더(COOP/COEP)를 자동으로 설정합니다. 터미널에 출력된 주소를 Chrome에서 열고 내 사진 파일이나 폴더를 불러오세요. AINR 모델 파일(`selected-modes.jspe-mixed`)은 [GitHub Releases](https://github.com/JSPE-Labs/jspe-releases/releases/tag/v0.42.0)에서 받아 `JSPE_WEB_NR_MODEL` 환경 변수로 지정하거나 `ui-prototype/web-nr/models/` 아래에 둘 수 있습니다.

### Windows 릴리스 빌드

Windows에서 Rust MSVC 도구 체인, Visual Studio C++ 빌드 도구와 WebView2가 필요합니다.

```powershell
.\desktop-prototype\build.ps1 -Release
```

빌드 결과는 `desktop-prototype/dist/js-photo-editor-desktop.exe`에 생성됩니다. 상세 절차는 [데스크톱 빌드 안내](desktop-prototype/README.md)를 확인하세요.

### 단위 테스트

```powershell
node --test tests/auto-adjust-check.mjs tests/storage-schema-check.mjs
```

## 저장소 구조

| 경로 | 역할 |
| --- | --- |
| [ui-prototype/](ui-prototype/) | 웹과 Windows가 공유하는 편집 화면, RAW 현상, 색 처리, 작업 스택, 내보내기 |
| [desktop-prototype/](desktop-prototype/) | Windows Tauri/WebView2 데스크톱 호스트, 파일 접근과 패키징 |
| [native-nr/](native-nr/) | Rust 기반 네이티브 AI 노이즈 제거 엔진 |
| [web-nr/](web-nr/) | Rust → WebAssembly WebGPU 노이즈 제거 모듈과 제3자 고지 |
| [tests/](tests/) | 자동 보정·저장 스키마 단위 테스트 |
| [docs/](docs/panel-layout.md) | 색·내보내기·카탈로그·설계 결정 기술 문서 |

## 기술 문서

- **패치노트**: [CHANGELOG.md](CHANGELOG.md)
- **카탈로그와 출력**: [카탈로그 마킹](docs/catalog-markings.md) · [내보내기 통합](docs/export-integration.md) · [출력 색 계약](docs/export-color-contract.md) · [포맷과 라이선스](docs/export-format-licensing.md)
- **렌더링과 레이아웃**: [패널 레이아웃](docs/panel-layout.md) · [미리보기 해상도 계획](docs/preview-resolution-plan.md) · [픽셀 보존 원인 분석](docs/pixel-preservation-cause.md) · [설계 결정](docs/decisions/README.md)

## 라이선스와 제3자 고지

JS Photo Editor는 Free Software Foundation이 공표한 [GNU 일반 공중 사용 허가서 제3판](LICENSE) 또는 이후 버전(**GPL-3.0-or-later**)으로 이용·수정·재배포할 수 있습니다. 법이 허용하는 범위에서 보증 없이 제공합니다. 별도 저작권과 이용 조건이 있는 구성요소는 아래 고지를 함께 확인하세요.

| 구성요소 | 라이선스와 출처 |
| --- | --- |
| Lensfun | © Lensfun contributors. [원본 렌즈 데이터](https://github.com/lensfun/lensfun/tree/master/data/db)의 지원 모델과 원거리 표본을 JSON으로 변환했습니다. [CC-BY-SA-3.0](ui-prototype/lensfun-LICENSE.txt)을 따릅니다. |
| 온디바이스 AI | 첫 화면에서는 AI 런타임과 모델을 내려받지 않습니다. AI 기능을 사용할 때만 필요한 파일을 받고 WASM과 가중치의 SHA-256을 확인한 뒤 기기에 저장해 로컬에서 실행합니다. 비상업용(NC) 및 Places2 가중치는 사용하지 않습니다. [모델별 고지](desktop-prototype/notices/ai-models/PROVENANCE.md) · [제3자 AI 라이선스 원문](desktop-prototype/notices/ai-models/THIRD-PARTY-LICENSES.txt) |
| [MIT](ui-prototype/vendor/onnxruntime-web/LICENSE) | [ONNX Runtime Web 1.31.1](https://github.com/microsoft/onnxruntime) · Copyright (c) Microsoft Corporation |
| MIT × 4 | [YuNet](https://huggingface.co/opencv/face_detection_yunet) · [RealPLKSR 4×](https://huggingface.co/darktable-org/upscale-realplksr-onnx) (PLKSR, Dongheon Lee et al.) · [TAESDXL Encoder / Decoder](https://huggingface.co/madebyollin/taesdxl) |
| Apache-2.0 × 8 | [MediaPipe Face Landmarker](https://huggingface.co/Heliosoph/mediapipe-face-onnx) · [MobileNetV4-Conv-Small](https://huggingface.co/onnx-community/mobilenetv4_conv_small.e2400_r224_in1k) · [DINOv2-with-Registers-Base](https://huggingface.co/onnx-community/dinov2-with-registers-base) · [U²-Net-P](https://huggingface.co/NextEra-Development/u2netp-onnx) · [MODNet](https://huggingface.co/Xenova/modnet) · [IS-Net General](https://huggingface.co/SacredNoir/isnet-general-use-onnx) ([xuebinqin/DIS](https://github.com/xuebinqin/DIS)) · [Depth Anything V2 Small](https://huggingface.co/onnx-community/depth-anything-v2-small) · [Depth Anything 3 Small](https://huggingface.co/depth-anything/DA3-SMALL) |
| BSD-3-Clause × 2 | [Real-ESRGAN General x4v3 FP16 / FP32](https://github.com/xinntao/Real-ESRGAN) |
| CC-BY-4.0 | [2xNomosUni_span_multijpg_ldl](https://huggingface.co/Phips/2xNomosUni_span_multijpg_ldl) · Philip Hofmann (Phips) · [CC-BY-4.0](https://creativecommons.org/licenses/by/4.0/) · SPAN 아키텍처(CVPRW 2024, Apache-2.0)를 사용하며 JS Photo Editor가 가중치를 FP16 ONNX로 변환했습니다. |
| HUSTVL | [Moebius](https://huggingface.co/hustvl/Moebius) · [HUSTVL License 1.0](desktop-prototype/notices/ai-models/HUSTVL-LICENSE-1.0.txt) · Apache-2.0 기반입니다. JS Photo Editor가 Places2를 사용하지 않은 pretrained/diffusion_pytorch_model.bin을 Q4F16 ONNX로 변환하면서 Conv1×1→Linear 치환을 151회 적용했습니다. |
| RAW 현상 | [LibRaw 0.22.1](ui-prototype/raw-gpu-LICENSE.md)은 LGPL-2.1을 선택하고 §3에 따라 JSPE 결합본에 GPL-3.0-or-later를 적용합니다. [기존 WASM](ui-prototype/vendor/libraw-wasm/PROVENANCE.md), [장면 디코더](ui-prototype/vendor/libraw-scene/JSPE-LICENSE.md), `raw-gpu-shaders.js`, `raw-gpu-cbrt.bin`에 해당합니다. 연속 디모자이킹과 픽셀별 C1 하이라이트 복원은 JSPE 자체 구현입니다. |
| 디코더 구성요소 | LibRaw LLC, Dave Coffin의 dcraw, DCB/FBDD/X3F(BSD), Adobe DNG SDK(MIT) [저작권](ui-prototype/vendor/libraw-scene/COPYRIGHT) · [Little-CMS 2.19.1](ui-prototype/vendor/libraw-scene/LCMS-LICENSE)(MIT) · [Emscripten과 IJG JPEG, libpng, zlib](ui-prototype/vendor/libraw-scene/PROVENANCE.md) · [libraw-wasm 래퍼](ui-prototype/vendor/libraw-wasm/package.json)(ISC) |
| RAW 노이즈 | [RawTherapee·darktable 핫픽셀 처리](web-nr/hotpixel-provenance/README.md)와 [darktable 노이즈 프로필 발췌](ui-prototype/raw-nr-profiles.js)는 GPL-3.0-or-later입니다. AINR 연구와 모델 고지는 아래에 있습니다. |
| [내보내기 코덱](ui-prototype/vendor/export-codecs/PROVENANCE.md) | @jsquash/jpeg 1.6.0 및 @jsquash/webp 1.5.0(Apache-2.0), fflate 0.8.2(MIT), [MozJPEG](ui-prototype/vendor/export-codecs/mozjpeg-LICENSE.md)(BSD/zlib/IJG), libwebp([BSD](ui-prototype/vendor/export-codecs/libwebp-COPYING) 및 [PATENTS](ui-prototype/vendor/export-codecs/libwebp-PATENTS)) |
| 카탈로그와 미리보기 | [sql.js 1.15.1](ui-prototype/vendor/sql.js/LICENSE)(MIT) · LightCraft 선택 이식 [frame-cache.js](ui-prototype/frame-cache.js), [scene-gpu.js](ui-prototype/scene-gpu.js)(MIT). Copyright (c) 2026 ArtCraft Team and the LightCraft contributors. |
| Rust · Tauri · WebGPU | MIT, Apache-2.0 등 패키지별 조건은 [웹 NR 고지](ui-prototype/web-nr/THIRD_PARTY_NOTICES.txt)와 [Windows 배포 고지](desktop-prototype/notices/)를 참조하세요. [MPL-2.0](https://www.mozilla.org/MPL/2.0/) 소스 다운로드는 [buildid 1.1.0](https://static.crates.io/crates/buildid/buildid-1.1.0.crate)(WASM 포함), [colored 3.1.1](https://static.crates.io/crates/colored/colored-3.1.1.crate)(의존성 목록)에서 제공합니다. [cfg_block 0.1.1](web-nr/third-party-notices/cfg_block-0.1.1-LICENSE)은 Apache-2.0입니다. |

**MozJPEG** · This software is based in part on the work of the Independent JPEG Group.

### AINR 연구 인용과 가중치

[MIA-UIB/nonlocal-matchfilter](https://github.com/MIA-UIB/nonlocal-matchfilter#pretrained-weights)의 코드와 `rawnoise_25_15_9nbr` 사전학습 가중치는 [MIT 라이선스](native-nr/LICENSE.nonlocal-matchfilter)를 따릅니다(2026-12-14 저자 확인). 변환본 배포 시에도 저작권과 허락 문구를 함께 제공하세요.

Copyright (c) 2026 Marco Sánchez Beeckman

Marco Sánchez-Beeckman and Antoni Buades, *“Learned nonlocal feature matching and filtering for RAW image denoising”*, **Neural Networks**, Vol. 206, p. 109833, 2027. [DOI 10.1016/j.neunet.2026.109833](https://doi.org/10.1016/j.neunet.2026.109833)

```bibtex
@article{SanchezBeeckman2027NonlocalRAW,
    title = {Learned nonlocal feature matching and filtering for {RAW} image denoising},
    journal = {Neural Networks},
    volume = {206},
    pages = {109833},
    year = {2027},
    issn = {0893-6080},
    doi = {10.1016/j.neunet.2026.109833},
    author = {Marco Sánchez-Beeckman and Antoni Buades}
}
```

Adobe®, Lightroom®, DaVinci Resolve® 등은 각 권리자의 등록상표이며 JS Photo Editor와 공식 제휴 관계가 없습니다.
