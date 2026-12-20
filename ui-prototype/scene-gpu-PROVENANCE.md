# Scene GPU identity-stage forwarding

## Normal-fit prefix checkpoint (lightcraft-prefix-gpu-20261021)

Also adapted from the same pinned `crates/gpu/src/render.rs`, `GpuStages::get/put`
and the geometry/linear stage reuse in `render` (lines615 onward). JSPE retains
one exact GPU checkpoint before the last normal-fit card. Source ownership,
validated plan scalars and immutable prepared-object identities replace the Rust
source Arc/plan-key matching. No LightCraft pixel equation or shader is imported.
The existing MIT notice in distributed scene-gpu.js also covers this adaptation.
JSPE keeps the original card storage boundaries and borrows an existing normal
scratch buffer just before the last card. No GPU copy or allocation is added.
Only checkpoints up to32MiB and device buffer limits are eligible. The suffix
chooses another output; normal misses replace the key and non-cacheable normal
submissions invalidate it. Overlay/detail neither consume nor overwrite it.
The source slot owns retirement. Other source slots, CPU kernel, scheduler and
output conversion remain unchanged. The rejected dedicated-copy trial is preserved
under evidence/lightcraft-prefix-gpu-20261021/trial-copy-v1.

Feature: JSPE-F061 고급 컬러사이언스 — GPU 중립 카드 패스 생략.

Upstream LightCraft commit `d999e382bafbb5d5c54482fdb1d11f6a63bfdf69`,
[`crates/gpu/src/render.rs::sample`](https://github.com/storytold/lightcraft/blob/d999e382bafbb5d5c54482fdb1d11f6a63bfdf69/crates/gpu/src/render.rs#L519):
an identity geometry stage forwards its input GPU buffer instead of allocating and
dispatching a copy. The selected JSPE adaptation applies that rule to already
validated, exposure-only card plans with gain 1 and f16 input/output storage.
It does not import LightCraft geometry, color equations, Rec.2020 or RGBA8 output.

The Rust crate inherits workspace `MIT OR Apache-2.0`. This adaptation selects MIT;
the full notice is embedded in distributed `scene-gpu.js`, including desktop's
existing runtime packaging. Copyright (c) 2026 ArtCraft Team and the LightCraft
contributors. Preserve that notice in any minification or redistribution.
The pinned upstream source is already preserved at
`evidence/lightcraft-scope-review-20261020/upstream/crates/gpu/src/render.rs`;
its manifest contains SHA256 and verified Git blob identity. Upstream NOTICE and
LICENSE-MIT are preserved in `evidence/lightcraft-selective-port-20261020/upstream`.
No dependency, branding, model weight or additional third-party material is added.

JSPE retains its initial source storage conversion, all f32 arithmetic checkpoints
(including possible device-dependent subnormal behavior), non-identity card checkpoints,
overlay evaluation, source-slot ownership, retirement and explicit output contract.
`cardDispatches` counts encoded card passes; `neutralPassesSkipped` counts forwarding
decisions. Failed renders need not submit these commands; compare successful jobs
and submissions when measuring work. Source conversion and capability probes are separate.
