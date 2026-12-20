# JS Photo Editor · RAW processing and distribution notices

JS Photo Editor is distributed under GNU GPL-3.0-or-later.
License text: https://www.gnu.org/licenses/gpl-3.0.txt (repository LICENSE).
The following election supersedes older JSPE licensing annotations for these files.

## LibRaw 0.22.1

JSPE selects LGPL-2.1 for LibRaw in both libraw-wasm and libraw-scene,
the legacy `raw-gpu-shaders.js` and the extracted `raw-gpu-cbrt.bin`.
For the copies incorporated into JSPE, we apply GNU GPL-3.0-or-later
under LGPL-2.1 §3. The original upstream archives, COPYRIGHT and license
texts document upstream terms. See each decoder's LICENSE.LGPL, COPYRIGHT,
PROVENANCE.md and manifest.json under ui-prototype/vendor/ or desktop notices/.

- Copyright (C) 2008–2025 LibRaw LLC. The AHD source credits 2019–2025 LibRaw LLC.
  dcraw.c copyright 1997–2018 Dave Coffin.
  https://github.com/LibRaw/LibRaw/blob/0.22.1/src/demosaic/ahd_demosaic.cpp
- JSPE adapted the AHD equations and camera RGB conversion from LibRaw's
  demosaic and postprocessing sources on 2026-10-19 for WGSL compute stages,
  stripe ownership/layout, integer packing and JavaScript WebGPU integration.
- The Lab table was extracted from the WASM pinned by libraw-wasm/REVISION.txt.
  SHA-256 9fb836a42d4f830ff353cdd868a9a1d82effb4eaead876e052dd7e7631e6a772.
  Extraction and parity records are in ui-prototype/evidence/raw-gpu-develop-20261019/.
- The former floating-point AHD adaptation (2026-10-20) and ratio-map recovery
  based on LibRaw recover_highlights (2026-10-23) are historical. Step 25
  (8121d3f) supplies JSPE's clean-room continuous demosaic in
  `scene-raw-shaders.js` and pointwise C1 highlight recovery in the same
  shader under GPL-3.0-or-later. Sensor preparation is in `scene-raw-profile.js`.

### Additional decoder credits

- DCB/FBDD (BSD-style) © 2010 Jacek Gozdz. X3F (BSD-style) © 2010 Roland Karlsson.
- Adobe DNG SDK 1.4 portions (MIT) © 2005 Adobe Systems Incorporated.
- Little-CMS 2.19.1 (MIT) © 2023 Marti Maria Saguer. See libraw-scene/LCMS-LICENSE.
- Emscripten and its ports retain their own terms. The scene archives include
  IJG JPEG 9f, libpng 1.6.55 and zlib 1.3.1 with their respective notices.
- libraw-wasm wrapper (ISC), ybouane and contributors BeseBarni, lexluthor0304,
  gwennlbh and hrueger. The package declares ISC for the wrapper only.
  https://github.com/ybouane/LibRaw-Wasm/tree/078bdd49c10f62725b460f5594bc3141a82a9579

### libraw-wasm wrapper · ISC License

Copyright © ybouane and libraw-wasm contributors.
The pinned package identifies the authors and license but supplies no
standalone LICENSE or copyright year. The standard ISC terms follow.

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH
REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY
AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,
INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM
LOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR
OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR
PERFORMANCE OF THIS SOFTWARE.

## Other components in the editor

- AINR uses MIA-UIB/nonlocal-matchfilter code and pretrained rawnoise_25_15_9nbr
  weights under MIT. Copyright (c) 2026 Marco Sánchez Beeckman.
  See LICENSE.nonlocal-matchfilter in desktop notices or native-nr/.
  Marco Sánchez-Beeckman and Antoni Buades, “Learned nonlocal feature matching
  and filtering for RAW image denoising”, Neural Networks, Vol. 206, p. 109833,
  2027. https://doi.org/10.1016/j.neunet.2026.109833
- RawTherapee and darktable hotpixel adaptations and darktable noise profile
  extracts are distributed under GPL-3.0-or-later.
- LightCraft selections in frame-cache.js and scene-gpu.js (MIT).
  Copyright (c) 2026 ArtCraft Team and the LightCraft contributors.
- sql.js 1.15.1 and fflate 0.8.2 (MIT). @jsquash/jpeg 1.6.0 and @jsquash/webp
  1.5.0 (Apache-2.0). libwebp (BSD, see libwebp-COPYING and libwebp-PATENTS).
  MozJPEG (BSD/zlib/IJG). This software is based in part on the work of the Independent JPEG Group.
- Rust, Tauri and WebGPU dependencies include MIT and Apache-2.0 components.
  See web-nr/THIRD_PARTY_NOTICES.txt for the dependency inventory.
  The embedded WebAssembly engines contain buildid 1.1.0. Source code for
  the MPL-2.0 components is available free of charge at the following URLs.
  The second entry covers an optional dependency whose linked code was not confirmed.
  - https://static.crates.io/crates/buildid/buildid-1.1.0.crate
  - https://static.crates.io/crates/colored/colored-3.1.1.crate
  - License: https://www.mozilla.org/MPL/2.0/
  - cfg_block 0.1.1 uses Apache-2.0 (Copyright 2022 Trevor Gross).
    Its package uses license-file = "LICENSE", hence the empty SPDX field.
- Site fonts Pretendard and IBM Plex Mono are under SIL OFL 1.1.
  Adobe®, Lightroom® and DaVinci Resolve® belong to their respective owners.
  JS Photo Editor has no official affiliation with them.
