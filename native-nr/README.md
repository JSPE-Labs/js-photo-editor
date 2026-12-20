# F050 native NR CLI

Independent Rust inference using Burn 0.22.1 and native WGPU/Vulkan. The selected model is the official SimpleBlockMatchingUNet (8 input channels, 4 output channels, 32 base features, 5×5/3×5/3×3 neighbours, search distance 9). Inference never starts Python. Python scripts are offline fixture, RAW normalization and weight-export tools only.

`Cargo.lock` pins the dependency graph. `cargo.ps1` keeps Cargo downloads, target files and temporary files inside this worktree. The default tuned build does not enable persistent autotune caching; kernel choices are reused within a process. The optional persisted build is described below. The ignored `target/environment` location is reserved for any future explicitly enabled runtime cache. Converted weights and binary inputs/outputs stay in the worktree's ignored `.cache/native-nr/`. The CLI reads converted weights locally.

## Commands

Run from this worktree. Build with `native-nr/cargo.ps1 build --release --features tuned`. The untuned build is a separately preserved correctness baseline; `tuned` enables official F32 kernel selection, not reduced precision.

The executable is `.cache/native-nr/target/release/jspe-native-nr.exe`. Run it with `native-nr` as its working directory so the runtime cache remains local:

- `info`: actual adapter, API, F32 mode and device limits.
- `operators <fixture-manifest> <output-dir>`: required GPU operator parity.
- `network <weight-manifest> <fixture-manifest> <output-dir>`: complete selected network against frozen oracle outputs.
- `tiles <weight-manifest> <fixture-manifest> <output-dir>`: separate native/torch and whole/tile comparisons.
- `infer <weight-manifest> <normalized-input-manifest> <output-dir>`: sequential core256/halo128 tiles on one globally padded grid; outputs signed normalized Bayer and delta binary files plus compact JSON.
- `bypass <strength-zero-input-manifest> <output-dir>`: byte-exact normalized original, without GPU or weight initialization.

`oracle.py weights` uses `weights_only=True`, verifies the original checkpoint SHA, and exports 141 named f32 tensors. The Rust loader requires the exact manifest SHA, key set, shapes, byte counts and every tensor hash. `oracle.py operators --device cpu`, `oracle.py network`, and `oracle.py tiles` regenerate the small reference fixtures. Network/tile oracle modes use the existing selected Python CUDA reference. `raw_input.py` reads the one named ARW without modification, independently checks its TIFF camera/ISO metadata, and prepares packed RGBG signal plus sigma using exactly `3.1 * strength/100 * sqrt(a*signal+b)`.

## Contracts and scope

Normalized input manifests contain small JSON descriptors and little-endian f32 files. Original unclipped Bayer values are retained separately from clipped model input. CFA phase, global reflect padding, source hash, exact profile, sigma and payload hashes are checked. The CLI uses F32, preserves signed output and forms delta against the original before WB. It does not decode RAW during inference, apply WB/AHD, change original files, or implement UI/EXE/web transport.

The initial validated profile is Sony ILCE-6600 ISO12800. A valid CLI result is not a general camera/ISO compatibility claim or an image-quality certification. Native storage limits do not establish browser WebGPU support. Timings distinguish input validation, model/weight upload, kernel queue/compute (including first-shape tuning), readback and total CLI time. Allocator snapshots are not driver memory peaks; one execution is not P95 or a warm benchmark.

See `evidence/` for the fixed plans, actual adapter, numeric populations, build logs and execution receipts. Original failures and untuned measurements are retained. Completion status is recorded in the IMAGE report and final evidence summary, not inferred from this README.

## AINR license and citation

On 2026-12-14 Marco Sánchez-Beeckman confirmed that the [MIA-UIB/nonlocal-matchfilter v1.0.0 pretrained weights](https://github.com/MIA-UIB/nonlocal-matchfilter#pretrained-weights), including `rawnoise_25_15_9nbr`, share the code's [MIT License](LICENSE.nonlocal-matchfilter). This permits commercial use, conversion and redistribution. Include the copyright and permission notice with copies or substantial portions, including converted model packages.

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

Implementation references: [Burn](https://github.com/tracel-ai/burn) and [DeformConv2d](https://burn.dev/docs/burn/nn/modules/conv/struct.DeformConv2d.html).

## Optional process-to-process kernel choice cache (IMAGE0.12.1)

Build with `native-nr/cargo.ps1 build --release --features persisted` and set `JSPE_NR_CACHE_DIR` to an absolute private cache directory before launching the CLI. Keep that directory between jobs. The default `tuned` build retains its existing behavior. `bypass` still returns before device/cache initialization.

On the observed Windows I/O backend, upstream CubeCL0.11.3 requests a Turso multiprocess-WAL mode that is unsupported and silently loses disk-cache availability. `prepare-cache.ps1` verifies and extracts the exact public Cargo archive (SHA47ce8012...), applies the one-line Windows-only flag change in cache-windows.patch, and leaves the registry copy unchanged. The persisted CLI holds an exclusive OS file lock for its selected cache database; a competing writer fails explicitly. CPU tests cover schema creation, cross-process value recovery, contention and lock release. The patch affects cache storage only; model/kernel numerical sources are unchanged. Cargo.lock records the local patched dependency.

The same fixed RAW first core was checked twice per process. With the corrected persisted build, cache population took62.54s for the first core; a fresh process reusing it took4.20s, with identical output bytes and no new autotune decisions. Same-process repeat was0.66s. These are combined host/queue/compile/tune/compute intervals, not pureGPU timings, and do not establish a full24MP warm time. Full-photo60s remains unproven. See evidence/gpu-profile-20261023.

`profile-cubecl.toml` is copied to the ignored local `cubecl.toml` only for probe runs; normal CLI builds do not enable diagnostic logging. `profile-run.ps1` collects GPU CSV and native-PID CPU/progress only for one bounded job. `analyze-trace.py` distinguishes global GPU metrics from PID data. `probe-tile` is a diagnostic command: `<weights> <input-manifest> <baseline-bayer-file> <output-dir>` runs exactly the first256×256 core twice with halo128. Diagnostics never change input precision, weights or numerical gates.

The profiling helper leaves its ignored local cubecl.toml in place. Keep it in the profiling worktree, or preserve it elsewhere before normal runs from that directory; a local configuration can opt those runs into logging. No profiling configuration is copied into the desktop package.

## Full-photo cache and ReLU materialization (IMAGE0.12.2)

The fixed IMAGE0.12.1 persisted CLI was measured on the same Sony ILCE6600 ISO12800 RAW (6024×4024, 96 tiles): empty private cache194.3745s, separate-process populated cache123.1882s. Neither is a distribution/P95 claim.

Synchronized interior-core diagnostics found large pending intervals after Wiener ReLU. Burn0.22.1 inherits comparison-mask plus mask-fill ReLU; the Wiener .1/.4 activations now use the dedicated clamp(0,+infinity) kernel, mathematically identical for finite F32. This avoids mask materialization without changing weights, precision, input, core256, halo128, or tolerance. Other activations are unchanged. The traced interior core decreased1309.3205→797.1654ms, both outputs exact against the frozen native reference. These are wall times including synchronization, not pure GPU timings.

The final formatted CLI SHA83530d4c49c693a6abebf9669c277906a5b7302e6f73917f1e31e0847f50ac21 processed the full photo in100.4079s. Full output/delta hashes match the frozen reference; 24,240,576 output values are exact, delta reconstruction outside0. Target60s remains NOT-YET. The optimized full run reused tuning choices but new clamp shapes still required compilation; it is not a warmed shader-cache/P95 claim. Scope is this one RAW, not a fresh full PyTorch or image-quality assessment. See evidence/full-cache-20261023/summary.json.

`stage-tile <weights> <input-manifest> <baseline-bayer-file> <output-dir>` primes one interior core [256,256,256,256], then records116 operator wall intervals and pending-before times. Ordinary infer does not synchronize each operator. The sampler accepts an explicit evidence group and uses the fixed local reference for probes. No resident profiler is added.

## Compiled SPIR-V cache (IMAGE0.12.4)

Build the opt-in native path with `native-nr/cargo.ps1 build --release --features native-spirv --locked`. It enables the existing Vulkan compiler and compiled-artifact store, retaining F32,141 tensors, strength, core256/halo128 and original gates. Standard `persisted` builds keep their existing WGSL path. Set an absolute private `JSPE_NR_CACHE_DIR`; the existing exclusive writer lock covers autotune and compiled entries. `JSPE_NR_COMPILED_CACHE=0` disables compiled artifacts for diagnosis; invalid values reject. OFF/bypass returns before device/cache setup. No model weights are bundled.

`prepare-spirv-cache.ps1` extracts the pinned public cubecl-wgpu0.11.3 archive into a private directory and verifies its hashes. The registry copy is unchanged. The cache key includes the complete expanded compiler input (IR module, metadata, kernel settings, compilation options) plus runtime/device/build identity. Expansion still occurs before a persistent lookup; IR-to-SPIR-V lowering is reused; device module/pipeline creation still occurs and driver-internal caching is not measured. This avoids the reproduced state where one prior key selected different programs. A narrower metadata-only repair failed and remains preserved. Optional `JSPE_NR_CACHE_KEY_TRACE` is a diagnostic sink, disabled for full-photo timing.

The validated CLI SHA is ba77dcca6fca46aa20cb1f912f3a9d294bc3dcb208f689930282e57c452e2d55. Original operator14/network2/tile10 references and the mixed-cache fresh-process actual core2 pass. On the fixed24MP96-tile RAW, the first full run after reference/core preparation took78.1790s; a different process with the populated cache took64.2684s. Both full outputs and delta hashes exactly match the frozen baseline over24,240,576 values. The warm run recorded0 new autotune decisions and0 compilation-log bytes. Previous integrated0.12.2 reported100.4079s, a selected single-run35.99% reduction.60s remains unmet.

These are the existing `totalCliMs` inference measurements, excluding setup before infer::run and excluding RAW decoding, Desktop/UI and export. The observed warm process window was65.485s with1Hz exit-poll uncertainty. The first full run was not an empty-cache cold start. No P95, all-camera, physical HDR, packaged Desktop or whole-image PyTorch quality claim follows. See evidence/next-bottleneck-20261023/final-summary.json and its fixed submission. Desktop must explicitly select the new feature/binary and preserve its actual pin; product integration is separate.
