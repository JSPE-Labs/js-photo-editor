# Decoded frame cache provenance

- Upstream: https://github.com/storytold/lightcraft
- Pinned commit: `d999e382bafbb5d5c54482fdb1d11f6a63bfdf69`
- Adapted source: `crates/preview/src/lru.rs` (`get/touch`, cost accounting, eviction retaining the newest singleton).
- Additional lifecycle reference: `crates/preview/src/lib.rs` generation guards. JSPE uses entry object identity to prevent late async completion from repopulating an evicted/replaced cache.
- Local implementation: `frame-cache.js`. Rust maps/tick ordering translated to JavaScript Map insertion ordering; async frame promises and a four-entry limit added. No Rust runtime or dependency added.

Upstream workspace uses `MIT OR Apache-2.0`; this adaptation elects MIT. Copyright (c) 2026 ArtCraft Team and the LightCraft contributors. The full MIT copyright, grant and disclaimer are embedded in the distributed `frame-cache.js` itself, so both web serving and the existing desktop runtime selection carry the notice. Preserve that comment in minification and redistribution. The source snapshot and upstream LICENSE-MIT/NOTICE are under `evidence/lightcraft-selective-port-20261020/upstream`.

Reviewed upstream NOTICE: brand/logo rights are separate; no branding, fonts, photographs, camera spectral table, SAM3, RawNIND weights or other third-party material is imported. `lru.rs` uses Rust standard library collections/hash/atomic only; the JavaScript port adds no package dependency. The upstream global atomic tick for comparing different caches is omitted because this cache has one local eviction domain.

This is a decoded-frame memory cache. It does not implement the planned persistent disk cache, change color processing, or expand RAW decoder compatibility.
