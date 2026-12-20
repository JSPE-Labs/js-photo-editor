# Native copy admission uses a separate matching-policy target

The contract is the selected wide/F16 checkpoint converted through CPU getImageData(sRGB,F16) and putImageData into the working surface, followed by the existing global HQ resize.

Small native tests on2026-11-04 found that H's read-optimized probe targets passed while its ordinary working target produced different opaque JPEG checkpoint/fit values in GPU-enabled mode.0.6.7 rejected its copy-only policy but fell back to that affected native path. Software mode remained exact. These observations do not identify every canvas backing or native internal cause.

Use separate source/reference/native probe surfaces, matching the actual working target's reported color type/space, readback preference, alpha, desynchronization and tone-mapping settings. Require exact CPU reference/native/expected Float16 values. Recheck per decode instead of caching by color space. Failure selects the existing CPU readback/put path.

Do not read or write the real working target during qualification. That attempted fix preserved working checkpoints but changed final HQ fit values (up to76.9482421875); it was rejected. A same-settings clone avoids the observed mutation, but differing dimensions can still select differing backing and conservatively reject a valid large native route. This is a correctness fallback, not a speed claim.

The later copy-only gate remains conditional. GPU-enabled small samples use CPU fallback; software samples can use the copy-only path. Large-original speed/peak, arbitrary ICC/backend equivalence, full APP and physical HDR require separate validation; prior H original performance is not reassigned to this new source.

Evidence: [native target-policy qualification](../../evidence/render-copy-browser-fix2-20261104/README.md), including frozen counterexamples and the rejected actual-target-read attempt.
