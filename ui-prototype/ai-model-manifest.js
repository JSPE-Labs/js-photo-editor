(function (root, factory) {
  const api = factory();
  root.JspeAIModelManifest = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(globalThis, function () {
  'use strict';

  // Two-track on-device AI catalog verified against 24MP RAW High-Spec budgets:
  // Culling <=25ms | Masks <=1500ms | Healing <=700ms/step | 2x Upscale <=10,000ms | peak delta-VRAM <1 GiB.
  const QUALITY_TIERS = Object.freeze(['auto', 'lite', 'high']);

  const MODELS = Object.freeze([
  {
    "modelId": "yunet-2023mar-v1",
    "featureId": "JSPE-F066",
    "role": "face-detector",
    "tier": "shared",
    "version": "2023mar",
    "license": "MIT",
    "sourceUrl": "https://huggingface.co/opencv/face_detection_yunet",
    "noticePath": "notices/ai-models/PROVENANCE.md",
    "bytes": 232589,
    "sha256": "8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4",
    "executionProviders": [
      "wasm",
      "webgpu"
    ],
    "estimatedVramMiB": 0,
    "parts": [
      {
        "url": "/ai-models/cull/face_detection_yunet_2023mar.onnx",
        "bytes": 232589,
        "sha256": "8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4"
      }
    ]
  },
  {
    "modelId": "mediapipe-facemesh-v1",
    "featureId": "JSPE-F066",
    "role": "face-landmarks",
    "tier": "shared",
    "version": "1",
    "license": "Apache-2.0",
    "sourceUrl": "https://huggingface.co/Heliosoph/mediapipe-face-onnx",
    "noticePath": "notices/ai-models/PROVENANCE.md",
    "bytes": 58241,
    "sha256": "69b833665081c5b9f4aa55f25f7efb71e53f1b61cf184e728aad633ae17140df",
    "externalData": [
      {
        "path": "face_landmark_detector.data",
        "url": "/ai-models/cull/face_landmark_detector.data",
        "bytes": 2396848,
        "sha256": "436cf54f67b5cb70bb60c413fae38ad3d58c8c325a23e20fe5ea3fda8b1d2425"
      }
    ],
    "executionProviders": [
      "wasm",
      "webgpu"
    ],
    "estimatedVramMiB": 0,
    "parts": [
      {
        "url": "/ai-models/cull/face_landmark_detector.onnx",
        "bytes": 58241,
        "sha256": "69b833665081c5b9f4aa55f25f7efb71e53f1b61cf184e728aad633ae17140df"
      }
    ]
  },
  {
    "modelId": "mobilenetv4-small-fp16-v1",
    "featureId": "JSPE-F066",
    "role": "burst-embedding",
    "tier": "lite",
    "version": "1",
    "license": "Apache-2.0",
    "sourceUrl": "https://huggingface.co/onnx-community/mobilenetv4_conv_small.e2400_r224_in1k",
    "noticePath": "notices/ai-models/PROVENANCE.md",
    "bytes": 7563434,
    "sha256": "e1fabc0bc040d8b04ccbaf41354e2a987ea7de7f9188b881436466e191dcff57",
    "executionProviders": [
      "webgpu",
      "wasm"
    ],
    "estimatedVramMiB": 64,
    "parts": [
      {
        "url": "/ai-models/cull/culling-mobilenetv4-small-fp16.onnx",
        "bytes": 7563434,
        "sha256": "e1fabc0bc040d8b04ccbaf41354e2a987ea7de7f9188b881436466e191dcff57"
      }
    ]
  },
  {
  "modelId": "dinov2-reg-base-q4f16-v1",
  "featureId": "JSPE-F066",
  "role": "burst-embedding",
  "tier": "high",
  "version": "1-reg",
  "license": "Apache-2.0",
  "sourceUrl": "https://huggingface.co/onnx-community/dinov2-with-registers-base",
  "noticePath": "notices/ai-models/PROVENANCE.md",
  "bytes": 51374908,
  "sha256": "ef0feac82fd3fc1310aba8c38390fee86367b8c9e553a9846ce3488c29494ee5",
  "executionProviders": [
    "webgpu",
    "wasm"
  ],
  "estimatedVramMiB": 156,
  "requiresChunkingForPages": true,
  "parts": [
    {
      "url": "/ai-models/cull/cull-dinov2-reg-base-q4f16/part-00.bin",
      "bytes": 20971520,
      "sha256": "6aa20a7036ea9018c7673165e2f756e33d72e6e9d559ec097146b459a18fc523"
    },
    {
      "url": "/ai-models/cull/cull-dinov2-reg-base-q4f16/part-01.bin",
      "bytes": 20971520,
      "sha256": "09468d7381f8d1759acdc19dda2262988f690710226fc950b7b219b81505680d"
    },
    {
      "url": "/ai-models/cull/cull-dinov2-reg-base-q4f16/part-02.bin",
      "bytes": 9431868,
      "sha256": "7556acad2da76fc59b66fb4401910bfe76610b111fdcb6d730ec81325f6c239c"
    }
  ]
},
  {
    "modelId": "u2netp-fp16-v1",
    "featureId": "JSPE-F021",
    "role": "subject-mask",
    "tier": "lite",
    "version": "1",
    "license": "Apache-2.0",
    "sourceUrl": "https://huggingface.co/NextEra-Development/u2netp-onnx",
    "noticePath": "notices/ai-models/PROVENANCE.md",
    "bytes": 2373690,
    "sha256": "fba1be32d377adf1eff4192d1c83e150e11d009b79a622b8f2a47812065267cf",
    "executionProviders": [
      "webgpu",
      "wasm"
    ],
    "estimatedVramMiB": 128,
    "parts": [
      {
        "url": "/ai-models/mask/mask-u2netp-fp16.onnx",
        "bytes": 2373690,
        "sha256": "fba1be32d377adf1eff4192d1c83e150e11d009b79a622b8f2a47812065267cf"
      }
    ]
  },
  {
    "modelId": "modnet-fp16-v1",
    "featureId": "JSPE-F021",
    "role": "person-mask",
    "tier": "lite",
    "version": "1",
    "license": "Apache-2.0",
    "sourceUrl": "https://huggingface.co/Xenova/modnet",
    "noticePath": "notices/ai-models/PROVENANCE.md",
    "bytes": 12984781,
    "sha256": "25f165da9bfd30830a575f1f0490f1acd995975cb349bc02f3d79332e1fe5cf6",
    "executionProviders": [
      "webgpu",
      "wasm"
    ],
    "estimatedVramMiB": 256,
    "parts": [
      {
        "url": "/ai-models/mask/mask-modnet-fp16.onnx",
        "bytes": 12984781,
        "sha256": "25f165da9bfd30830a575f1f0490f1acd995975cb349bc02f3d79332e1fe5cf6"
      }
    ]
  },
  {
    "modelId": "isnet-general-fp16-v1",
    "featureId": "JSPE-F021",
    "role": "subject-mask",
    "tier": "high",
    "version": "1",
    "license": "Apache-2.0",
    "sourceUrl": "https://huggingface.co/SacredNoir/isnet-general-use-onnx",
    "noticePath": "notices/ai-models/PROVENANCE.md",
    "bytes": 88238021,
    "sha256": "a58682dc699923dc514beaefc8e49adfbc9e277c6229b38dab695e826cbb8549",
    "executionProviders": [
      "webgpu",
      "wasm"
    ],
    "estimatedVramMiB": 817,
    "requiresChunkingForPages": true,
    "parts": [
      {
        "url": "/ai-models/mask/mask-isnet-general-fp16/part-00.bin",
        "bytes": 20971520,
        "sha256": "dba6799c34ad74ff9651f240ac9c6437bc178fbb3420fb11fc89218193ea82ac"
      },
      {
        "url": "/ai-models/mask/mask-isnet-general-fp16/part-01.bin",
        "bytes": 20971520,
        "sha256": "a5a41431d44ca3e75c9833030bb8da088c3d8180710d680bf9e06caf5d4007af"
      },
      {
        "url": "/ai-models/mask/mask-isnet-general-fp16/part-02.bin",
        "bytes": 20971520,
        "sha256": "ea88bef841e2c915801955cb405d89cc0a02e7759cd2a7e2941f3066633fc923"
      },
      {
        "url": "/ai-models/mask/mask-isnet-general-fp16/part-03.bin",
        "bytes": 20971520,
        "sha256": "70fc9160a67056b66514aeb6d9df2ee6e8d537c75ff6fee4f16cb090b907c08a"
      },
      {
        "url": "/ai-models/mask/mask-isnet-general-fp16/part-04.bin",
        "bytes": 4351941,
        "sha256": "13f1e648393ac4bc90848aee9d064cb7b729de2ca423b672fb9cbc28c04b13ad"
      }
    ]
  },
  {
    "modelId": "depth-anything-v2-small-q4f16-v1",
    "featureId": "JSPE-F021",
    "role": "depth-mask",
    "tier": "lite",
    "version": "2",
    "license": "Apache-2.0",
    "sourceUrl": "https://huggingface.co/onnx-community/depth-anything-v2-small",
    "noticePath": "notices/ai-models/PROVENANCE.md",
    "bytes": 19126267,
    "sha256": "eca72971aea64216d767c70c534160de53b5435b588d362bac6dbd5a73f9bf1e",
    "executionProviders": [
      "webgpu",
      "wasm"
    ],
    "estimatedVramMiB": 384,
    "parts": [
      {
        "url": "/ai-models/mask/depth_v2_small_q4f16.onnx",
        "bytes": 19126267,
        "sha256": "eca72971aea64216d767c70c534160de53b5435b588d362bac6dbd5a73f9bf1e"
      }
    ]
  },
  {
    "modelId": "depth-anything-3-small-q4f16-v1",
    "featureId": "JSPE-F021",
    "role": "depth-mask",
    "tier": "high",
    "version": "3",
    "license": "Apache-2.0",
    "sourceUrl": "https://huggingface.co/depth-anything/DA3-SMALL",
    "noticePath": "notices/ai-models/PROVENANCE.md",
    "bytes": 20130155,
    "sha256": "44142ca9fd6ee4ca172f0f9f6229b4b582bd6631b84806088702642da3328607",
    "executionProviders": [
      "webgpu",
      "wasm"
    ],
    "estimatedVramMiB": 702,
    "inputSize": 700,
    "parts": [
      {
        "url": "/ai-models/mask/mask-da3-small-q4f16.onnx",
        "bytes": 20130155,
        "sha256": "44142ca9fd6ee4ca172f0f9f6229b4b582bd6631b84806088702642da3328607"
      }
    ]
  },
  {
    "modelId": "realesr-general-x4v3-fp16-v1",
    "featureId": "JSPE-F051",
    "role": "upscale-webgpu",
    "tier": "lite",
    "version": "v3",
    "license": "BSD-3-Clause",
    "sourceUrl": "https://github.com/xinntao/Real-ESRGAN/releases/tag/v0.2.5.0",
    "noticePath": "notices/ai-models/PROVENANCE.md",
    "bytes": 2444979,
    "sha256": "873a8c4107984379cd74a72a44d0fcb505ab4e4d9a88236f9f70bcc73502c2a8",
    "executionProviders": [
      "webgpu"
    ],
    "estimatedVramMiB": 384,
    "parts": [
      {
        "url": "/ai-models/sr/realesr-general-x4v3_fp16.onnx",
        "bytes": 2444979,
        "sha256": "873a8c4107984379cd74a72a44d0fcb505ab4e4d9a88236f9f70bcc73502c2a8"
      }
    ]
  },
  {
    "modelId": "realesr-general-x4v3-fp32-v1",
    "featureId": "JSPE-F051",
    "role": "upscale-wasm",
    "tier": "lite",
    "version": "v3",
    "license": "BSD-3-Clause",
    "sourceUrl": "https://github.com/xinntao/Real-ESRGAN/releases/tag/v0.2.5.0",
    "noticePath": "notices/ai-models/PROVENANCE.md",
    "bytes": 4866419,
    "sha256": "ba1ff6d451fe4b0499858f83b0b39d3aa57e8ffe19adb21995f67fa5fc67933e",
    "executionProviders": [
      "wasm",
      "webgpu"
    ],
    "estimatedVramMiB": 384,
    "parts": [
      {
        "url": "/ai-models/sr/realesr-general-x4v3_fp32.onnx",
        "bytes": 4866419,
        "sha256": "ba1ff6d451fe4b0499858f83b0b39d3aa57e8ffe19adb21995f67fa5fc67933e"
      }
    ]
  },
  {
    "modelId": "span-nomos-ldl-x2-fp16-v1",
    "featureId": "JSPE-F051",
    "role": "upscale-x2",
    "tier": "high",
    "version": "1",
    "license": "CC-BY-4.0",
    "sourceUrl": "https://huggingface.co/Phips/2xNomosUni_span_multijpg_ldl",
    "noticePath": "notices/ai-models/PROVENANCE.md",
    "bytes": 840795,
    "sha256": "9af1029ad843362e0ee5d0385d0ce09f6e514e185872efbd83bc8d992163fab5",
    "executionProviders": [
      "webgpu",
      "wasm"
    ],
    "estimatedVramMiB": 749,
    "parts": [
      {
        "url": "/ai-models/sr/sr-2x-nomos-span-ldl-fp16.onnx",
        "bytes": 840795,
        "sha256": "9af1029ad843362e0ee5d0385d0ce09f6e514e185872efbd83bc8d992163fab5"
      }
    ]
  },
  {
    "modelId": "realplksr-x4-fp16-v1",
    "featureId": "JSPE-F051",
    "role": "upscale-x4",
    "tier": "high",
    "version": "1",
    "license": "MIT",
    "sourceUrl": "https://huggingface.co/darktable-org/upscale-realplksr-onnx",
    "noticePath": "notices/ai-models/PROVENANCE.md",
    "bytes": 14987791,
    "sha256": "7f7e25802c4a22d0ea3d717ad2dd4c5c2059080cfa50c7e6b0ca0469da445d27",
    "executionProviders": [
      "webgpu",
      "wasm"
    ],
    "estimatedVramMiB": 512,
    "parts": [
      {
        "url": "/ai-models/sr/upscale-realplksr-x4-fp16.onnx",
        "bytes": 14987791,
        "sha256": "7f7e25802c4a22d0ea3d717ad2dd4c5c2059080cfa50c7e6b0ca0469da445d27"
      }
    ]
  },
  {
    "modelId": "taesdxl-encoder-fp16-v1",
    "featureId": "JSPE-F052",
    "role": "healing-vae-encoder",
    "tier": "high",
    "version": "1",
    "license": "MIT",
    "sourceUrl": "https://huggingface.co/madebyollin/taesdxl",
    "noticePath": "notices/ai-models/PROVENANCE.md",
    "bytes": 2471778,
    "sha256": "4f5ab53ba0e50b53f492b89f095b90d6ecb6a53ea31998e84aca07178d01b17c",
    "executionProviders": [
      "webgpu",
      "wasm"
    ],
    "estimatedVramMiB": 128,
    "parts": [
      {
        "url": "/ai-models/heal/heal-taesdxl-encoder-fp16.onnx",
        "bytes": 2471778,
        "sha256": "4f5ab53ba0e50b53f492b89f095b90d6ecb6a53ea31998e84aca07178d01b17c"
      }
    ]
  },
  {
    "modelId": "taesdxl-decoder-fp16-v1",
    "featureId": "JSPE-F052",
    "role": "healing-vae-decoder",
    "tier": "high",
    "version": "1",
    "license": "MIT",
    "sourceUrl": "https://huggingface.co/madebyollin/taesdxl",
    "noticePath": "notices/ai-models/PROVENANCE.md",
    "bytes": 2476358,
    "sha256": "a26698144225fa067c63f50ae7c4d2f77ef93f069f96484f69ed1d556382ca17",
    "executionProviders": [
      "webgpu",
      "wasm"
    ],
    "estimatedVramMiB": 128,
    "parts": [
      {
        "url": "/ai-models/heal/heal-taesdxl-decoder-fp16.onnx",
        "bytes": 2476358,
        "sha256": "a26698144225fa067c63f50ae7c4d2f77ef93f069f96484f69ed1d556382ca17"
      }
    ]
  },
  {
    "modelId": "moebius-022b-q4f16-v1",
    "featureId": "JSPE-F052",
    "role": "healing-diffusion-unet",
    "tier": "high",
    "version": "2026.06-q4f16",
    "license": "HUSTVL-1.0",
    "sourceUrl": "https://huggingface.co/hustvl/Moebius",
    "noticePath": "notices/ai-models/PROVENANCE.md",
    "bytes": 210713842,
    "sha256": "f9cfd1eab1388bc202f5b0b6ddac4bfc7944b23450ad6a20d245ae14d5dfbdcf",
    "executionProviders": [
      "webgpu"
    ],
    "estimatedVramMiB": 630,
    "requiresChunkingForPages": true,
    "parts": [
      {
        "url": "/ai-models/heal/heal-moebius-unet-q4f16/part-00.bin",
        "bytes": 20971520,
        "sha256": "042c3a1ada4f545b6184882a909738fcf06856b92a136ccb15cf88d52773ff57"
      },
      {
        "url": "/ai-models/heal/heal-moebius-unet-q4f16/part-01.bin",
        "bytes": 20971520,
        "sha256": "08b7ba9d68affa911c90d148e9d3c16ada2bbf330684190d0bcffeb815c1a984"
      },
      {
        "url": "/ai-models/heal/heal-moebius-unet-q4f16/part-02.bin",
        "bytes": 20971520,
        "sha256": "9fec051526d1397ace55bd78b4f0ae35c78ed582a9efc8545c03e675f151592c"
      },
      {
        "url": "/ai-models/heal/heal-moebius-unet-q4f16/part-03.bin",
        "bytes": 20971520,
        "sha256": "aa33301e3d468e7b4a464ca422640937be977531417bfbd3f89c3b087359b852"
      },
      {
        "url": "/ai-models/heal/heal-moebius-unet-q4f16/part-04.bin",
        "bytes": 20971520,
        "sha256": "5a0cb114094b5d4a1e315aadbc12a31fd4cb8ea82f860e2445f45a491c89f97a"
      },
      {
        "url": "/ai-models/heal/heal-moebius-unet-q4f16/part-05.bin",
        "bytes": 20971520,
        "sha256": "6f3d0a7f775fd89db4ccf0166499c43d006ae6469469e2976d38a6a12ed39d6d"
      },
      {
        "url": "/ai-models/heal/heal-moebius-unet-q4f16/part-06.bin",
        "bytes": 20971520,
        "sha256": "4ef99e9d5fa355cad4675c7a190dc47103af0c4ecfd098508e41f9e83173705c"
      },
      {
        "url": "/ai-models/heal/heal-moebius-unet-q4f16/part-07.bin",
        "bytes": 20971520,
        "sha256": "ab00f220227887805abc5d0520bfd02105e59fdc3695fde19f6f310c0d528031"
      },
      {
        "url": "/ai-models/heal/heal-moebius-unet-q4f16/part-08.bin",
        "bytes": 20971520,
        "sha256": "a611ff42d9856b626aac61597620464062f8fbc8fa0338519ccdadf1e64bb209"
      },
      {
        "url": "/ai-models/heal/heal-moebius-unet-q4f16/part-09.bin",
        "bytes": 20971520,
        "sha256": "a3c5822210bb5c8b3f987316ba3f066185a648c65a72ab325f27a06b157425b6"
      },
      {
        "url": "/ai-models/heal/heal-moebius-unet-q4f16/part-10.bin",
        "bytes": 998642,
        "sha256": "a705b34e4f37f9a050517a0ec42e6de73d0be5a0c3a6b642856e5032104e34b6"
      }
    ]
  }
]);

  const TIER_ROUTES = Object.freeze({
    lite: Object.freeze({
      'JSPE-F066:face-detector': 'yunet-2023mar-v1',
      'JSPE-F066:face-landmarks': 'mediapipe-facemesh-v1',
      'JSPE-F066:burst-embedding': 'mobilenetv4-small-fp16-v1',
      'JSPE-F021:subject-mask': 'u2netp-fp16-v1',
      'JSPE-F021:person-mask': 'modnet-fp16-v1',
      'JSPE-F021:depth-mask': 'depth-anything-v2-small-q4f16-v1',
      'JSPE-F052:healing': 'structure-patch',
      'JSPE-F051:upscale-x2': 'realesr-general-x4v3-fp16-v1',
      'JSPE-F051:upscale-x4': 'realesr-general-x4v3-fp16-v1',
      'JSPE-F051:upscale-wasm': 'realesr-general-x4v3-fp32-v1',
    }),
    high: Object.freeze({
      'JSPE-F066:face-detector': 'yunet-2023mar-v1',
      'JSPE-F066:face-landmarks': 'mediapipe-facemesh-v1',
      'JSPE-F066:burst-embedding': 'dinov2-reg-base-q4f16-v1',
      'JSPE-F021:subject-mask': 'isnet-general-fp16-v1',
      'JSPE-F021:person-mask': 'modnet-fp16-v1',
      'JSPE-F021:person-edge-mask': 'isnet-general-fp16-v1',
      'JSPE-F021:depth-mask': 'depth-anything-3-small-q4f16-v1',
      'JSPE-F052:healing': 'moebius-022b-q4f16-v1',
      'JSPE-F052:healing-vae-encoder': 'taesdxl-encoder-fp16-v1',
      'JSPE-F052:healing-vae-decoder': 'taesdxl-decoder-fp16-v1',
      'JSPE-F051:upscale-x2': 'span-nomos-ldl-x2-fp16-v1',
      'JSPE-F051:upscale-x4': 'realplksr-x4-fp16-v1',
      'JSPE-F051:upscale-wasm': 'realesr-general-x4v3-fp32-v1',
    }),
  });

  function resolveEffectiveTier(preferredTier = 'auto', probe = null) {
    const mode = QUALITY_TIERS.includes(preferredTier) ? preferredTier : 'auto';
    if (mode === 'lite') return 'lite';
    const hasWebGpu = Boolean(probe?.webgpu) && !probe?.webgpuDisabledForSession;
    const hasF16 = probe?.shaderF16 !== false;
    const isFallback = Boolean(probe?.isFallback || probe?.isFallbackAdapter);
    if (mode === 'high') {
      return probe && !hasWebGpu ? 'lite' : 'high';
    }
    if (!hasWebGpu || !hasF16 || isFallback || probe?.demotedTier === 'lite') return 'lite';
    const devMemGiB = Number(globalThis.navigator?.deviceMemory) || 8;
    if (devMemGiB < 6) return 'lite';
    // Validation-based tiering: discrete GPUs run 'high' immediately; integrated/unknown
    // GPUs start conservatively in 'lite' until a lightweight WebGPU validation succeeds
    // with adequate buffer limits, without blind vendor blacklisting.
    const gpuClass = probe?.gpuClass;
    if (gpuClass === 'integrated' || gpuClass === 'unknown') {
      if (!probe?.webgpuValidated) return 'lite';
      const maxBuf = Number(probe?.adapterLimits?.maxBufferSize);
      const maxBind = Number(probe?.adapterLimits?.maxStorageBufferBindingSize);
      if ((Number.isFinite(maxBuf) && maxBuf < 512 * 1024 * 1024) ||
          (Number.isFinite(maxBind) && maxBind < 256 * 1024 * 1024)) {
        return 'lite';
      }
    }
    return 'high';
  }

  function selectModelId({ featureId, role, tier = 'lite', backend = 'webgpu', shaderF16 = true } = {}) {
    const resolvedTier = tier === 'high' ? 'high' : 'lite';
    if (featureId === 'JSPE-F051' && (backend === 'wasm' || shaderF16 === false)) {
      return TIER_ROUTES[resolvedTier]['JSPE-F051:upscale-wasm'];
    }
    if (featureId === 'JSPE-F052' && role === 'healing' && backend === 'wasm') {
      return 'structure-patch';
    }
    const key = `${featureId}:${role}`;
    return TIER_ROUTES[resolvedTier][key] || TIER_ROUTES.lite[key] || null;
  }

  function getModelById(modelId) {
    return MODELS.find(m => m.modelId === modelId) || null;
  }

  function getTierModels(tier = 'lite') {
    const resolved = tier === 'high' ? 'high' : 'lite';
    return MODELS.filter(m => m.tier === 'shared' || m.tier === resolved);
  }

  function getTierTotalBytes(tier = 'lite') {
    const list = getTierModels(tier);
    let total = 0;
    for (const m of list) {
      total += m.bytes;
      for (const ext of m.externalData || []) total += Number(ext.bytes) || 0;
    }
    return total;
  }

  function registerDefaultModels(runtime, { tier = 'all' } = {}) {
    const registered = [];
    for (const model of MODELS) {
      if (tier !== 'all' && model.tier !== 'shared' && model.tier !== tier) continue;
      if (model.parts.some(p => /^0{64}$/.test(p.sha256))) continue;
      registered.push(runtime.registerModel(model));
    }
    return registered;
  }

  return Object.freeze({
    QUALITY_TIERS,
    MODELS,
    TIER_ROUTES,
    resolveEffectiveTier,
    selectModelId,
    getModelById,
    getTierModels,
    getTierTotalBytes,
    registerDefaultModels,
  });
});
