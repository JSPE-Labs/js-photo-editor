# Export codec development dependencies

Pinned npm archives and exact SHA256 file hashes are in manifest.json. tools/fetch-export-codecs.py verifies registry SHA512 integrity and vendors only runtime encoder artifacts, package metadata and licenses inside this worktree. No npm install or runtime CDN is needed. Upstream files are unmodified.

- @jsquash/jpeg1.6.0: Apache-2.0 wrapper, MozJPEG encoder WASM. Source: https://github.com/jamsinclair/jSquash/tree/main/packages/jpeg . Runtime uses the direct factory and default options, with application effort mapping outside vendor code.
- @jsquash/webp1.5.0: Apache-2.0 wrapper, libwebp encoder WASM. Source: https://github.com/jamsinclair/jSquash/tree/main/packages/webp . The scalar encoder is used directly, so wasm-feature-detect and SIMD runtime imports are not shipped.
- fflate0.8.2: MIT, https://github.com/101arrowz/fflate . Deflate and ZIP implementation.

Each package LICENSE accompanies the subset. The additional upstream mozjpeg-LICENSE.md and libwebp-COPYING/PATENTS explain underlying codec notices. MozJPEG also refers to README.ijg and compatible BSD/zlib terms; these accompany the development snapshot. These texts are not proof of a reproducible WASM build. Before public monetized distribution, pin corresponding codec source revisions/build dependencies and complete the binary/source notice audit. The format-level survey in docs/export-format-licensing.md is not a substitute for that audit.

export-srgb.icc is application output profile data generated with Pillow11.1.0 ImageCms.createProfile('sRGB') / LittleCMS2.16. It is not an original photograph's ICC profile. The exact profile bytes are checked during independent output decoding.

This software is based in part on the work of the Independent JPEG Group.
