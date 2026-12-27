#![no_std]

use core::arch::wasm32::*;
use core::panic::PanicInfo;

#[panic_handler]
fn panic(_info: &PanicInfo) -> ! {
    core::arch::wasm32::unreachable()
}

unsafe extern "C" {
    static __heap_base: u8;
}

const ABI_VERSION: u32 = 2;
const APRON: usize = 4; // 16-byte aligned left apron; indices 1,2,3 store x=-3,-2,-1
const ERR_OK: i32 = 0;
const ERR_NONFINITE_SCENE: i32 = -1;
const ERR_HALF_RANGE_OVERFLOW: i32 = -2;
const ERR_INVALID_ARGS: i32 = -3;

// Params u32 header indices (0..20)
const P_TILE_W: usize = 0;
const P_TILE_H: usize = 1;
const P_SENSOR_START_Y: usize = 2;
const P_SENSOR_ROWS: usize = 3;
const P_GREEN_START_Y: usize = 4;
const P_GREEN_ROWS: usize = 5;
const P_CORE_LEFT: usize = 6;
const P_CORE_RIGHT: usize = 7;
const P_BAYER_PHASE: usize = 8;
const P_FLAGS: usize = 9; // bit0=is_normalized, bit1=dst_half, bit2=count_extrema, bit3=flip_x, bit4=flip_y, bit5=swap, bit6=fit_reduce, bit7=linear_rgb
const FLAG_NORMALIZED: u32 = 1 << 0;
const FLAG_DST_HALF: u32 = 1 << 1;
const FLAG_COUNT_EXTREMA: u32 = 1 << 2;
const FLAG_FLIP_X: u32 = 1 << 3;
const FLAG_FLIP_Y: u32 = 1 << 4;
const FLAG_SWAP: u32 = 1 << 5;
const FLAG_FIT_REDUCE: u32 = 1 << 6;
const FLAG_LINEAR_RGB: u32 = 1 << 7;
const P_SENSOR_STRIDE: usize = 10;
const P_GREEN_STRIDE: usize = 11;
const P_RAW_IN_PTR: usize = 12;
const P_SENSOR_PTR: usize = 13;
const P_GREEN_PTR: usize = 14;
const P_RING_PTR: usize = 15;
const P_OUT_PTR: usize = 16;
const P_STATS_PTR: usize = 17;
const P_RING_STATE_PTR: usize = 18; // 7 * i32 (28 bytes, 32-byte slot)

// Params f32 constant indices (starting at offset 20 floats = 80 bytes)
const PF_BLACK0: usize = 20;
const PF_SPAN0: usize = 24;
const PF_WB0: usize = 28;
const PF_G2_SCALE: usize = 32;
const PF_CAM00: usize = 33;
const PF_RANGE_R: usize = 42;
const PF_RANGE_B: usize = 44;

// Params u32 fused-Fit extension indices (45..=55; unused/zeroed by legacy callers)
const P_FIT_W: usize = 45;
const P_FIT_H: usize = 46;
const P_FIT_SPANS_X_PTR: usize = 47; // fit_w * 24 bytes: [first:u32, last:u32, left:f64, right:f64]
const P_FIT_SPANS_Y_PTR: usize = 48; // fit_h * 24 bytes
const P_FIT_HROW_PTR: usize = 49;    // landscape: fit_w*3*f64; portrait: display_h*3*f64
const P_FIT_WIDE_ACC_PTR: usize = 50; // landscape: fit_w*3*f64; portrait: unused (0)
const P_FIT_COMP_ACC_PTR: usize = 51; // landscape: fit_w*3*f64; portrait: unused (0)
const P_FIT_STATE_PTR: usize = 52;    // 8 * u32: [next_out, emitted, first_out, disp_start, sx_lo, sx_hi, sy_lo, sy_hi]
const P_FIT_OUT_WIDE_PTR: usize = 53; // landscape: max_emit*fit_w*4*f32; portrait: max_emit*fit_h*3*f32
const P_FIT_OUT_COMP_PTR: usize = 54; // landscape: max_emit*fit_w*3*f32; portrait: max_emit*fit_h*3*f32
const P_FIT_MAX_EMIT: usize = 55;

// Stats u32 layout (at stats_ptr)
const S_MIN_ORD: usize = 0;
const S_MAX_ORD: usize = 1;
const S_NEGATIVE: usize = 2;
const S_ABOVE_ONE: usize = 3;
const S_ERROR_CODE: usize = 4;
const S_OVERFLOW_BITS: usize = 5;

#[unsafe(no_mangle)]
pub extern "C" fn abi_version() -> u32 {
    ABI_VERSION
}

#[unsafe(no_mangle)]
pub extern "C" fn scratch_base() -> u32 {
    let raw = core::ptr::addr_of!(__heap_base) as usize;
    ((raw + 15) & !15) as u32
}

#[unsafe(no_mangle)]
pub extern "C" fn scratch_capacity() -> u32 {
    let total = (memory_size(0) as u32).saturating_mul(65536);
    total.saturating_sub(scratch_base())
}

#[inline(always)]
fn mirror(t: isize, end: isize) -> usize {
    if end <= 0 {
        return 0;
    }
    let p = 2 * end;
    let r = t.rem_euclid(p);
    (if r <= end { r } else { p - r }) as usize
}

#[inline(always)]
fn check_span(ptr: u32, len_bytes: Option<usize>, align: u32, base: u32, mem_bytes: u32) -> bool {
    if !align.is_power_of_two() {
        return false;
    }
    let Some(len) = len_bytes else {
        return false;
    };
    if len > isize::MAX as usize {
        return false;
    }
    let Ok(len_u32) = u32::try_from(len) else {
        return false;
    };
    if ptr < base || (ptr & (align - 1)) != 0 {
        return false;
    }
    match ptr.checked_add(len_u32) {
        Some(end) => end <= mem_bytes,
        None => false,
    }
}

#[inline(always)]
fn span_range(
    ptr: u32,
    len_bytes: Option<usize>,
    align: u32,
    base: u32,
    mem_bytes: u32,
) -> Option<(u32, u32)> {
    if !check_span(ptr, len_bytes, align, base, mem_bytes) {
        return None;
    }
    let len_u32 = u32::try_from(len_bytes?).ok()?;
    Some((ptr, ptr.checked_add(len_u32)?))
}

#[inline(always)]
fn overlaps(a: (u32, u32), b: (u32, u32)) -> bool {
    a.0 < b.1 && b.0 < a.1
}

#[inline(always)]
fn has_mut_overlap(mut_spans: &[(u32, u32)], read_spans: &[(u32, u32)]) -> bool {
    let mut i = 0;
    while i < mut_spans.len() {
        let a = mut_spans[i];
        let mut j = i + 1;
        while j < mut_spans.len() {
            if overlaps(a, mut_spans[j]) {
                return true;
            }
            j += 1;
        }
        let mut k = 0;
        while k < read_spans.len() {
            if overlaps(a, read_spans[k]) {
                return true;
            }
            k += 1;
        }
        i += 1;
    }
    false
}

#[inline(always)]
fn cfa4_at(phase: u32, x_par: usize, y_par: usize) -> usize {
    let site = ((y_par & 1) << 1) | (x_par & 1);
    ((phase >> (site * 2)) & 3) as usize
}

#[inline(always)]
fn color_of(c4: usize) -> usize {
    if c4 == 3 { 1 } else { c4 }
}

// IEEE-754 sortable u32 key matching scene-raw-shaders.js `ordered(v)`.
#[inline(always)]
fn ordered_scalar(v: f32) -> u32 {
    let b = v.to_bits();
    if b >= 0x8000_0000 { !b } else { b ^ 0x8000_0000 }
}

#[inline(always)]
fn ordered4(v: v128) -> v128 {
    let neg_mask = i32x4_lt(v, i32x4_splat(0));
    v128_bitselect(v128_not(v), v128_xor(v, u32x4_splat(0x8000_0000)), neg_mask)
}

#[inline(always)]
fn f32_to_half_rne_scalar(v: f32) -> u16 {
    let bits = v.to_bits();
    let sign = (bits >> 16) & 0x8000;
    let a = bits & 0x7fff_ffff;
    if a < 0x3300_0000 {
        return sign as u16;
    }
    if a > 0x477f_e000 {
        return (sign | 0x7c00) as u16;
    }
    if a >= 0x3880_0000 {
        return (sign | ((a - 0x3800_0000 + 0x0fff + ((a >> 13) & 1)) >> 13)) as u16;
    }
    let shift = 126 - (a >> 23);
    let m = (a & 0x007f_ffff) | 0x0080_0000;
    let bias = (1u32 << (shift - 1)) - 1 + ((m >> shift) & 1);
    (sign | ((m + bias) >> shift)) as u16
}

// Normal & tiny-zero lanes in pure u32x4; subnormal lanes fall back to scalar.
#[inline(always)]
fn f32x4_to_half_rne(v: v128) -> [u16; 4] {
    let a = v128_and(v, u32x4_splat(0x7fff_ffff));
    let ge_tiny = u32x4_ge(a, u32x4_splat(0x3300_0000));
    let lt_norm = u32x4_lt(a, u32x4_splat(0x3880_0000));
    let has_subnormal = v128_any_true(v128_and(ge_tiny, lt_norm));
    if !has_subnormal {
        let sign = v128_and(u32x4_shr(v, 16), u32x4_splat(0x8000));
        let lsb = v128_and(u32x4_shr(a, 13), u32x4_splat(1));
        let rounded = u32x4_shr(
            u32x4_add(u32x4_add(u32x4_sub(a, u32x4_splat(0x3800_0000)), u32x4_splat(0x0fff)), lsb),
            13,
        );
        let norm = v128_or(sign, rounded);
        let is_norm = u32x4_ge(a, u32x4_splat(0x3880_0000));
        let res = v128_bitselect(norm, sign, is_norm);
        [
            u32x4_extract_lane::<0>(res) as u16,
            u32x4_extract_lane::<1>(res) as u16,
            u32x4_extract_lane::<2>(res) as u16,
            u32x4_extract_lane::<3>(res) as u16,
        ]
    } else {
        [
            f32_to_half_rne_scalar(f32x4_extract_lane::<0>(v)),
            f32_to_half_rne_scalar(f32x4_extract_lane::<1>(v)),
            f32_to_half_rne_scalar(f32x4_extract_lane::<2>(v)),
            f32_to_half_rne_scalar(f32x4_extract_lane::<3>(v)),
        ]
    }
}

#[inline(always)]
fn half_to_f32(h: u16) -> f32 {
    let bits = h as u32;
    let sign = (bits & 0x8000) << 16;
    let em = bits & 0x7fff;
    // Fast single-check branch for normal binary16 (exp in 1..=30, >99.9% of pixels)
    if em.wrapping_sub(0x0400) < 0x7800 {
        return f32::from_bits(sign | ((em + 0x1c000) << 13));
    }
    if em == 0 {
        return f32::from_bits(sign);
    }
    if em >= 0x7c00 {
        return f32::NAN;
    }
    let val = (em as f32) * (1.0_f32 / 16777216.0_f32);
    if sign != 0 { -val } else { val }
}

#[repr(C)]
#[derive(Clone, Copy)]
struct FitSpan {
    first: u32,
    last: u32,
    left: f64,
    right: f64,
}

#[inline(always)]
fn read_f64_from_u32_pair(lo: u32, hi: u32) -> f64 {
    f64::from_bits((lo as u64) | ((hi as u64) << 32))
}

#[inline(always)]
fn smoothstep32_js(e0: f64, e1: f64, x: f32) -> f32 {
    let num = ((x as f64) - e0) as f32;
    let den = (e1 - e0) as f32;
    let mut u = num / den;
    if u < 0.0 {
        u = 0.0;
    } else if u > 1.0 {
        u = 1.0;
    }
    let u2 = u * u;
    let t = 3.0_f32 - (2.0_f32 * u);
    u2 * t
}

#[inline(always)]
fn pos32_js(x: f32) -> f32 {
    let mut u = x * 1000.0_f32;
    if u < 0.0 {
        u = 0.0;
    } else if u > 1.0 {
        u = 1.0;
    }
    (x * u) * (2.0_f32 - u)
}

// Exact M4 checkpoint-preserving scalar highlight recovery for developLinearRgbPacket.
// Matches scene-raw-producer.js lines 89-110 to 0 differing bits across all 65,536 codes.
#[inline(never)]
fn recover_linear_rgb_exact(
    qr: f32,
    qg: f32,
    qb: f32,
    wb0: f32,
    wb1: f32,
    wb2: f32,
    range_r: f32,
    range_b: f32,
) -> (f32, f32, f32) {
    let mr = qr * wb0;
    let mg = qg * wb1;
    let mb = qb * wb2;
    let w_r = smoothstep32_js(0.85_f64, 0.995_f64, qr);
    let w_g = smoothstep32_js(0.85_f64, 0.995_f64, qg);
    let w_b = smoothstep32_js(0.85_f64, 0.995_f64, qb);
    let cam_r = mr - pos32_js((((qr as f64) - 0.999_f64) as f32) * wb0);
    let cam_g = mg - pos32_js((((qg as f64) - 0.999_f64) as f32) * wb1);
    let cam_b = mb - pos32_js((((qb as f64) - 0.999_f64) as f32) * wb2);
    let upper_r = cam_g + pos32_js(cam_b - cam_g);
    let upper_b = cam_r + pos32_js(cam_g - cam_r);
    let str_r = smoothstep32_js(0.23_f64, 0.99_f64, qr);
    let str_g = smoothstep32_js(0.23_f64, 0.99_f64, qg);
    let str_b = smoothstep32_js(0.23_f64, 0.99_f64, qb);
    let pres_r = 1.0_f32 - ((1.0_f32 - w_g) * (1.0_f32 - w_b));
    let pres_b = 1.0_f32 - ((1.0_f32 - w_r) * (1.0_f32 - w_g));
    let sup_r = (pres_r * str_g) * str_b;
    let sup_b = (pres_b * str_r) * str_g;
    let om_r = 1.0_f32 - smoothstep32_js(0.07_f64, 0.94_f64, qr);
    let om_r2 = om_r * om_r;
    let broaden_r = 1.0_f32 - ((om_r2 * om_r2) * om_r);
    let om_b = 1.0_f32 - smoothstep32_js(0.07_f64, 0.94_f64, qb);
    let om_b2 = om_b * om_b;
    let broaden_b = 1.0_f32 - ((om_b2 * om_b2) * om_b);
    let soft_r = cam_r + (((sup_r * range_r) * broaden_r) * pos32_js(upper_r - cam_r));
    let soft_g = cam_g;
    let soft_b = cam_b + (((sup_b * range_b) * broaden_b) * pos32_js(upper_b - cam_b));

    let dif_r = soft_g - soft_b;
    let jk_r = soft_g + soft_b;
    let bias_r = ((0.47_f64 * ((dif_r * dif_r) as f64)) as f32)
        / ((((jk_r * jk_r) as f64) + 0.001_f64) as f32);
    let donor_r = (0.5_f32
        * ((jk_r + (w_g * pos32_js(soft_b - soft_g))) + (w_b * pos32_js(soft_g - soft_b))))
        - (bias_r * ((pos32_js(dif_r) * (1.0_f32 - w_b)) + (pos32_js(-dif_r) * (1.0_f32 - w_g))));
    let vr = soft_r + (w_r * pos32_js(donor_r - soft_r));

    let dif_g = soft_b - soft_r;
    let jk_g = soft_b + soft_r;
    let bias_g = ((0.47_f64 * ((dif_g * dif_g) as f64)) as f32)
        / ((((jk_g * jk_g) as f64) + 0.001_f64) as f32);
    let donor_g = (0.5_f32
        * ((jk_g + (w_b * pos32_js(soft_r - soft_b))) + (w_r * pos32_js(soft_b - soft_r))))
        - (bias_g * ((pos32_js(dif_g) * (1.0_f32 - w_r)) + (pos32_js(-dif_g) * (1.0_f32 - w_b))));
    let vg = soft_g + (w_g * pos32_js(donor_g - soft_g));

    let dif_b = soft_r - soft_g;
    let jk_b = soft_r + soft_g;
    let bias_b = ((0.47_f64 * ((dif_b * dif_b) as f64)) as f32)
        / ((((jk_b * jk_b) as f64) + 0.001_f64) as f32);
    let donor_b = (0.5_f32
        * ((jk_b + (w_r * pos32_js(soft_g - soft_r))) + (w_g * pos32_js(soft_r - soft_g))))
        - (bias_b * ((pos32_js(dif_b) * (1.0_f32 - w_g)) + (pos32_js(-dif_b) * (1.0_f32 - w_r))));
    let vb = soft_b + (w_b * pos32_js(donor_b - soft_b));

    (vr, vg, vb)
}

#[inline(never)]
unsafe fn develop_linear_rgb_slice(params_ptr: u32, y_start: u32, y_end: u32) -> i32 {
    unsafe {
        let base = scratch_base();
        let mem_bytes = (memory_size(0) as u32).saturating_mul(65536);
        let Some(params_span) = span_range(params_ptr, Some(256), 16, base, mem_bytes) else {
            return ERR_INVALID_ARGS;
        };
        let pu = params_ptr as *const u32;
        let pf = params_ptr as *const f32;

        let width = *pu.add(P_TILE_W) as usize;
        let slice_rows = *pu.add(P_TILE_H) as usize;
        let flags = *pu.add(P_FLAGS);
        if (flags & FLAG_FIT_REDUCE) != 0 {
            return ERR_INVALID_ARGS;
        }
        let dst_half = (flags & FLAG_DST_HALF) != 0;
        let count_extrema = (flags & FLAG_COUNT_EXTREMA) != 0;
        let flip_x = (flags & FLAG_FLIP_X) != 0;
        let flip_y = (flags & FLAG_FLIP_Y) != 0;
        let swap = (flags & FLAG_SWAP) != 0;

        let raw_in_ptr_u32 = *pu.add(P_RAW_IN_PTR);
        let out_ptr_u32 = *pu.add(P_OUT_PTR);
        let stats_ptr_u32 = *pu.add(P_STATS_PTR);

        if width == 0
            || slice_rows == 0
            || width > 65536
            || slice_rows > 65536
            || y_start != 0
            || (y_end as usize) != slice_rows
        {
            return ERR_INVALID_ARGS;
        }
        let out_bpe = if dst_half { 2usize } else { 4usize };
        let in_bytes = slice_rows
            .checked_mul(width)
            .and_then(|n| n.checked_mul(3))
            .and_then(|n| n.checked_mul(2));
        let out_bytes = slice_rows
            .checked_mul(width)
            .and_then(|n| n.checked_mul(3))
            .and_then(|n| n.checked_mul(out_bpe));
        let (Some(raw_in_span), Some(out_span), Some(stats_span)) = (
            span_range(raw_in_ptr_u32, in_bytes, 2, base, mem_bytes),
            span_range(out_ptr_u32, out_bytes, out_bpe as u32, base, mem_bytes),
            span_range(stats_ptr_u32, Some(6 * 4), 4, base, mem_bytes),
        ) else {
            return ERR_INVALID_ARGS;
        };
        if has_mut_overlap(&[out_span, stats_span], &[params_span, raw_in_span]) {
            return ERR_INVALID_ARGS;
        }

        let wb0_s = *pf.add(PF_WB0);
        let wb1_s = *pf.add(PF_WB0 + 1);
        let wb2_s = *pf.add(PF_WB0 + 2);
        let range_r_s = *pf.add(PF_RANGE_R);
        let range_b_s = *pf.add(PF_RANGE_B);
        let wb_fast_safe = wb0_s.is_finite()
            && wb1_s.is_finite()
            && wb2_s.is_finite()
            && wb0_s > 0.0
            && wb1_s > 0.0
            && wb2_s > 0.0
            && wb0_s <= 1024.0
            && wb1_s <= 1024.0
            && wb2_s <= 1024.0
            && range_r_s.is_finite()
            && range_b_s.is_finite();

        let inv_white = f32x4_splat((1.0_f64 / 65535.0_f64) as f32);
        let zero = f32x4_splat(0.0);
        let wb0 = f32x4_splat(wb0_s);
        let wb1 = f32x4_splat(wb1_s);
        let wb2 = f32x4_splat(wb2_s);
        let c00 = f32x4_splat(*pf.add(PF_CAM00));
        let c01 = f32x4_splat(*pf.add(PF_CAM00 + 1));
        let c02 = f32x4_splat(*pf.add(PF_CAM00 + 2));
        let c10 = f32x4_splat(*pf.add(PF_CAM00 + 3));
        let c11 = f32x4_splat(*pf.add(PF_CAM00 + 4));
        let c12 = f32x4_splat(*pf.add(PF_CAM00 + 5));
        let c20 = f32x4_splat(*pf.add(PF_CAM00 + 6));
        let c21 = f32x4_splat(*pf.add(PF_CAM00 + 7));
        let c22 = f32x4_splat(*pf.add(PF_CAM00 + 8));
        let k_085 = f32x4_splat(0.85_f32);

        let abs_mask = u32x4_splat(0x7fff_ffff);
        let inf_bits = u32x4_splat(0x7f80_0000);
        let half_max_bits = u32x4_splat(0x477f_e000);
        let neg_zero_ord = u32x4_splat(0x7fff_ffff);
        let one_ord = u32x4_splat(0xbf80_0000);

        let mut min_ord_v = u32x4_splat(0xffff_ffff);
        let mut max_ord_v = u32x4_splat(0);
        let mut neg_cnt_v = u32x4_splat(0);
        let mut over_cnt_v = u32x4_splat(0);
        let mut min_ord_s: u32 = 0xffff_ffff;
        let mut max_ord_s: u32 = 0;
        let mut neg_cnt_s: u32 = 0;
        let mut over_cnt_s: u32 = 0;

        let src_u16 = raw_in_ptr_u32 as *const u16;
        let out_f32 = out_ptr_u32 as *mut f32;
        let out_u16 = out_ptr_u32 as *mut u16;
        let stats_ptr = stats_ptr_u32 as *mut u32;

        for r in 0..slice_rows {
            let local_dy = if flip_y { slice_rows - 1 - r } else { r };
            let row_src = src_u16.add(r * width * 3);
            let mut x = 0usize;
            while x + 4 <= width {
                let p = row_src.add(x * 3);
                // Vectorized load of 12 u16 samples (24 bytes): v0=[r0,g0,b0,r1,g1,b1,r2,g2], v1=[b2,r3,g3,b3, ...]
                let v0 = v128_load(p as *const v128);
                let v1 = v128_load64_zero(p.add(8) as *const u64);
                let r_u16 = i16x8_shuffle::<0, 3, 6, 9, 0, 0, 0, 0>(v0, v1);
                let g_u16 = i16x8_shuffle::<1, 4, 7, 10, 0, 0, 0, 0>(v0, v1);
                let b_u16 = i16x8_shuffle::<2, 5, 8, 11, 0, 0, 0, 0>(v0, v1);
                let r_v = u32x4_extend_low_u16x8(r_u16);
                let g_v = u32x4_extend_low_u16x8(g_u16);
                let b_v = u32x4_extend_low_u16x8(b_u16);

                let qr = f32x4_mul(f32x4_convert_u32x4(r_v), inv_white);
                let qg = f32x4_mul(f32x4_convert_u32x4(g_v), inv_white);
                let qb = f32x4_mul(f32x4_convert_u32x4(b_v), inv_white);

                let fast = v128_and(
                    f32x4_lt(qr, k_085),
                    v128_and(f32x4_lt(qg, k_085), f32x4_lt(qb, k_085)),
                );
                let (vr, vg, vb) = if wb_fast_safe && i32x4_all_true(fast) {
                    (
                        f32x4_add(f32x4_mul(qr, wb0), zero),
                        f32x4_add(f32x4_mul(qg, wb1), zero),
                        f32x4_add(f32x4_mul(qb, wb2), zero),
                    )
                } else {
                    let qrs = [
                        f32x4_extract_lane::<0>(qr),
                        f32x4_extract_lane::<1>(qr),
                        f32x4_extract_lane::<2>(qr),
                        f32x4_extract_lane::<3>(qr),
                    ];
                    let qgs = [
                        f32x4_extract_lane::<0>(qg),
                        f32x4_extract_lane::<1>(qg),
                        f32x4_extract_lane::<2>(qg),
                        f32x4_extract_lane::<3>(qg),
                    ];
                    let qbs = [
                        f32x4_extract_lane::<0>(qb),
                        f32x4_extract_lane::<1>(qb),
                        f32x4_extract_lane::<2>(qb),
                        f32x4_extract_lane::<3>(qb),
                    ];
                    let mut vrs = [0.0_f32; 4];
                    let mut vgs = [0.0_f32; 4];
                    let mut vbs = [0.0_f32; 4];
                    for lane in 0..4 {
                        if wb_fast_safe
                            && qrs[lane] < 0.85_f32
                            && qgs[lane] < 0.85_f32
                            && qbs[lane] < 0.85_f32
                        {
                            vrs[lane] = (qrs[lane] * wb0_s) + 0.0_f32;
                            vgs[lane] = (qgs[lane] * wb1_s) + 0.0_f32;
                            vbs[lane] = (qbs[lane] * wb2_s) + 0.0_f32;
                        } else {
                            let (a, b, c) = recover_linear_rgb_exact(
                                qrs[lane], qgs[lane], qbs[lane], wb0_s, wb1_s, wb2_s, range_r_s, range_b_s,
                            );
                            vrs[lane] = a;
                            vgs[lane] = b;
                            vbs[lane] = c;
                        }
                    }
                    (
                        f32x4(vrs[0], vrs[1], vrs[2], vrs[3]),
                        f32x4(vgs[0], vgs[1], vgs[2], vgs[3]),
                        f32x4(vbs[0], vbs[1], vbs[2], vbs[3]),
                    )
                };

                let dr = f32x4_add(f32x4_add(f32x4_mul(c00, vr), f32x4_mul(c01, vg)), f32x4_mul(c02, vb));
                let dg = f32x4_add(f32x4_add(f32x4_mul(c10, vr), f32x4_mul(c11, vg)), f32x4_mul(c12, vb));
                let db = f32x4_add(f32x4_add(f32x4_mul(c20, vr), f32x4_mul(c21, vg)), f32x4_mul(c22, vb));

                let abs_r = v128_and(dr, abs_mask);
                let abs_g = v128_and(dg, abs_mask);
                let abs_b = v128_and(db, abs_mask);
                let max_abs_b = u32x4_max(u32x4_max(abs_r, abs_g), abs_b);
                if v128_any_true(u32x4_ge(max_abs_b, inf_bits)) {
                    *stats_ptr.add(S_ERROR_CODE) = ERR_NONFINITE_SCENE as u32;
                    return ERR_NONFINITE_SCENE;
                }
                if dst_half && v128_any_true(u32x4_gt(max_abs_b, half_max_bits)) {
                    let m0 = u32x4_extract_lane::<0>(max_abs_b).max(u32x4_extract_lane::<1>(max_abs_b));
                    let m1 = u32x4_extract_lane::<2>(max_abs_b).max(u32x4_extract_lane::<3>(max_abs_b));
                    *stats_ptr.add(S_ERROR_CODE) = ERR_HALF_RANGE_OVERFLOW as u32;
                    *stats_ptr.add(S_OVERFLOW_BITS) = m0.max(m1);
                    return ERR_HALF_RANGE_OVERFLOW;
                }

                let or_r = ordered4(dr);
                let or_g = ordered4(dg);
                let or_b = ordered4(db);
                min_ord_v = u32x4_min(min_ord_v, u32x4_min(u32x4_min(or_r, or_g), or_b));
                max_ord_v = u32x4_max(max_ord_v, u32x4_max(u32x4_max(or_r, or_g), or_b));
                if count_extrema {
                    let nr = v128_and(u32x4_lt(or_r, neg_zero_ord), u32x4_splat(1));
                    let ng = v128_and(u32x4_lt(or_g, neg_zero_ord), u32x4_splat(1));
                    let nb = v128_and(u32x4_lt(or_b, neg_zero_ord), u32x4_splat(1));
                    neg_cnt_v = u32x4_add(neg_cnt_v, u32x4_add(u32x4_add(nr, ng), nb));

                    let ar = v128_and(u32x4_gt(or_r, one_ord), u32x4_splat(1));
                    let ag = v128_and(u32x4_gt(or_g, one_ord), u32x4_splat(1));
                    let ab_v = v128_and(u32x4_gt(or_b, one_ord), u32x4_splat(1));
                    over_cnt_v = u32x4_add(over_cnt_v, u32x4_add(u32x4_add(ar, ag), ab_v));
                }

                if dst_half {
                    let hr = f32x4_to_half_rne(dr);
                    let hg = f32x4_to_half_rne(dg);
                    let hb = f32x4_to_half_rne(db);
                    if !swap && !flip_x {
                        let base_idx = (local_dy * width + x) * 3;
                        for lane in 0..4 {
                            let idx = base_idx + lane * 3;
                            *out_u16.add(idx) = hr[lane];
                            *out_u16.add(idx + 1) = hg[lane];
                            *out_u16.add(idx + 2) = hb[lane];
                        }
                    } else {
                        for lane in 0..4 {
                            let cx = x + lane;
                            let dx_local = if flip_x { width - 1 - cx } else { cx };
                            let idx = if swap {
                                (dx_local * slice_rows + local_dy) * 3
                            } else {
                                (local_dy * width + dx_local) * 3
                            };
                            *out_u16.add(idx) = hr[lane];
                            *out_u16.add(idx + 1) = hg[lane];
                            *out_u16.add(idx + 2) = hb[lane];
                        }
                    }
                } else {
                    let rr = [
                        f32x4_extract_lane::<0>(dr),
                        f32x4_extract_lane::<1>(dr),
                        f32x4_extract_lane::<2>(dr),
                        f32x4_extract_lane::<3>(dr),
                    ];
                    let gg = [
                        f32x4_extract_lane::<0>(dg),
                        f32x4_extract_lane::<1>(dg),
                        f32x4_extract_lane::<2>(dg),
                        f32x4_extract_lane::<3>(dg),
                    ];
                    let bb = [
                        f32x4_extract_lane::<0>(db),
                        f32x4_extract_lane::<1>(db),
                        f32x4_extract_lane::<2>(db),
                        f32x4_extract_lane::<3>(db),
                    ];
                    if !swap && !flip_x {
                        let base_idx = (local_dy * width + x) * 3;
                        for lane in 0..4 {
                            let idx = base_idx + lane * 3;
                            *out_f32.add(idx) = rr[lane];
                            *out_f32.add(idx + 1) = gg[lane];
                            *out_f32.add(idx + 2) = bb[lane];
                        }
                    } else {
                        for lane in 0..4 {
                            let cx = x + lane;
                            let dx_local = if flip_x { width - 1 - cx } else { cx };
                            let idx = if swap {
                                (dx_local * slice_rows + local_dy) * 3
                            } else {
                                (local_dy * width + dx_local) * 3
                            };
                            *out_f32.add(idx) = rr[lane];
                            *out_f32.add(idx + 1) = gg[lane];
                            *out_f32.add(idx + 2) = bb[lane];
                        }
                    }
                }
                x += 4;
            }

            // Scalar tail for width % 4 != 0
            let inv_w_s = (1.0_f64 / 65535.0_f64) as f32;
            let c00_s = *pf.add(PF_CAM00);
            let c01_s = *pf.add(PF_CAM00 + 1);
            let c02_s = *pf.add(PF_CAM00 + 2);
            let c10_s = *pf.add(PF_CAM00 + 3);
            let c11_s = *pf.add(PF_CAM00 + 4);
            let c12_s = *pf.add(PF_CAM00 + 5);
            let c20_s = *pf.add(PF_CAM00 + 6);
            let c21_s = *pf.add(PF_CAM00 + 7);
            let c22_s = *pf.add(PF_CAM00 + 8);
            while x < width {
                let p = row_src.add(x * 3);
                let qr = (*p as f32) * inv_w_s;
                let qg = (*p.add(1) as f32) * inv_w_s;
                let qb = (*p.add(2) as f32) * inv_w_s;
                let (vr, vg, vb) = if wb_fast_safe
                    && qr < 0.85_f32
                    && qg < 0.85_f32
                    && qb < 0.85_f32
                {
                    ((qr * wb0_s) + 0.0_f32, (qg * wb1_s) + 0.0_f32, (qb * wb2_s) + 0.0_f32)
                } else {
                    recover_linear_rgb_exact(qr, qg, qb, wb0_s, wb1_s, wb2_s, range_r_s, range_b_s)
                };
                let rv = ((c00_s * vr) + (c01_s * vg)) + (c02_s * vb);
                let gv = ((c10_s * vr) + (c11_s * vg)) + (c12_s * vb);
                let bv = ((c20_s * vr) + (c21_s * vg)) + (c22_s * vb);
                let max_ab = (rv.to_bits() & 0x7fff_ffff)
                    .max(gv.to_bits() & 0x7fff_ffff)
                    .max(bv.to_bits() & 0x7fff_ffff);
                if max_ab >= 0x7f80_0000 {
                    *stats_ptr.add(S_ERROR_CODE) = ERR_NONFINITE_SCENE as u32;
                    return ERR_NONFINITE_SCENE;
                }
                if dst_half && max_ab > 0x477f_e000 {
                    *stats_ptr.add(S_ERROR_CODE) = ERR_HALF_RANGE_OVERFLOW as u32;
                    *stats_ptr.add(S_OVERFLOW_BITS) = max_ab;
                    return ERR_HALF_RANGE_OVERFLOW;
                }
                let ok_r = ordered_scalar(rv);
                let ok_g = ordered_scalar(gv);
                let ok_b = ordered_scalar(bv);
                min_ord_s = min_ord_s.min(ok_r).min(ok_g).min(ok_b);
                max_ord_s = max_ord_s.max(ok_r).max(ok_g).max(ok_b);
                if count_extrema {
                    neg_cnt_s += (ok_r < 0x7fff_ffff) as u32
                        + (ok_g < 0x7fff_ffff) as u32
                        + (ok_b < 0x7fff_ffff) as u32;
                    over_cnt_s += (ok_r > 0xbf80_0000) as u32
                        + (ok_g > 0xbf80_0000) as u32
                        + (ok_b > 0xbf80_0000) as u32;
                }
                let dx_local = if flip_x { width - 1 - x } else { x };
                let idx = if swap {
                    (dx_local * slice_rows + local_dy) * 3
                } else {
                    (local_dy * width + dx_local) * 3
                };
                if dst_half {
                    *out_u16.add(idx) = f32_to_half_rne_scalar(rv);
                    *out_u16.add(idx + 1) = f32_to_half_rne_scalar(gv);
                    *out_u16.add(idx + 2) = f32_to_half_rne_scalar(bv);
                } else {
                    *out_f32.add(idx) = rv;
                    *out_f32.add(idx + 1) = gv;
                    *out_f32.add(idx + 2) = bv;
                }
                x += 1;
            }
        }

        let min_ord = min_ord_s
            .min(u32x4_extract_lane::<0>(min_ord_v))
            .min(u32x4_extract_lane::<1>(min_ord_v))
            .min(u32x4_extract_lane::<2>(min_ord_v))
            .min(u32x4_extract_lane::<3>(min_ord_v));
        let max_ord = max_ord_s
            .max(u32x4_extract_lane::<0>(max_ord_v))
            .max(u32x4_extract_lane::<1>(max_ord_v))
            .max(u32x4_extract_lane::<2>(max_ord_v))
            .max(u32x4_extract_lane::<3>(max_ord_v));
        let neg_cnt = neg_cnt_s
            .wrapping_add(u32x4_extract_lane::<0>(neg_cnt_v))
            .wrapping_add(u32x4_extract_lane::<1>(neg_cnt_v))
            .wrapping_add(u32x4_extract_lane::<2>(neg_cnt_v))
            .wrapping_add(u32x4_extract_lane::<3>(neg_cnt_v));
        let over_cnt = over_cnt_s
            .wrapping_add(u32x4_extract_lane::<0>(over_cnt_v))
            .wrapping_add(u32x4_extract_lane::<1>(over_cnt_v))
            .wrapping_add(u32x4_extract_lane::<2>(over_cnt_v))
            .wrapping_add(u32x4_extract_lane::<3>(over_cnt_v));

        *stats_ptr.add(S_MIN_ORD) = min_ord;
        *stats_ptr.add(S_MAX_ORD) = max_ord;
        *stats_ptr.add(S_NEGATIVE) = neg_cnt;
        *stats_ptr.add(S_ABOVE_ONE) = over_cnt;
        *stats_ptr.add(S_ERROR_CODE) = ERR_OK as u32;
        *stats_ptr.add(S_OVERFLOW_BITS) = 0;

        ERR_OK
    }
}

#[inline(never)]
unsafe fn fit_reduce_landscape(
    out_ptr: usize,
    dst_half: bool,
    display_w: usize,
    slice_rows: usize,
    fit_w: usize,
    fit_h: usize,
    spans_x: *const FitSpan,
    spans_y: *const FitSpan,
    hrow: *mut f64,
    wide_acc: *mut f64,
    comp_acc: *mut f64,
    state: *mut u32,
    out_wide: *mut f32,
    out_comp: *mut f32,
    max_emit: usize,
) -> i32 {
    unsafe {
        let mut next_oy = *state.add(0) as usize;
        let disp_y0 = *state.add(3) as usize;
        let sx = read_f64_from_u32_pair(*state.add(4), *state.add(5));
        let sy = read_f64_from_u32_pair(*state.add(6), *state.add(7));
        let first_oy = next_oy;
        let mut emitted = 0usize;
        let fit_w3 = fit_w * 3;

        for r in 0..slice_rows {
            let iy = disp_y0 + r;
            if next_oy >= fit_h {
                break;
            }
            if iy < ((*spans_y.add(next_oy)).first as usize) {
                continue;
            }
            // Horizontal reduction for display row iy in exact f64 order
            if dst_half {
                let row = (out_ptr as *const u16).add(r * display_w * 3);
                for ox in 0..fit_w {
                    let sp = *spans_x.add(ox);
                    let first = sp.first as usize;
                    let last = sp.last as usize;
                    let p0 = row.add(first * 3);
                    let mut rr = 0.0_f64 + (half_to_f32(*p0) as f64) * sp.left;
                    let mut gg = 0.0_f64 + (half_to_f32(*p0.add(1)) as f64) * sp.left;
                    let mut bb = 0.0_f64 + (half_to_f32(*p0.add(2)) as f64) * sp.left;
                    let mut i = first + 1;
                    while i < last {
                        let pi = row.add(i * 3);
                        rr += half_to_f32(*pi) as f64;
                        gg += half_to_f32(*pi.add(1)) as f64;
                        bb += half_to_f32(*pi.add(2)) as f64;
                        i += 1;
                    }
                    if last > first {
                        let pl = row.add(last * 3);
                        rr += (half_to_f32(*pl) as f64) * sp.right;
                        gg += (half_to_f32(*pl.add(1)) as f64) * sp.right;
                        bb += (half_to_f32(*pl.add(2)) as f64) * sp.right;
                    }
                    let k = ox * 3;
                    *hrow.add(k) = rr / sx;
                    *hrow.add(k + 1) = gg / sx;
                    *hrow.add(k + 2) = bb / sx;
                }
            } else {
                let row = (out_ptr as *const f32).add(r * display_w * 3);
                for ox in 0..fit_w {
                    let sp = *spans_x.add(ox);
                    let first = sp.first as usize;
                    let last = sp.last as usize;
                    let p0 = row.add(first * 3);
                    let mut rr = 0.0_f64 + (*p0 as f64) * sp.left;
                    let mut gg = 0.0_f64 + (*p0.add(1) as f64) * sp.left;
                    let mut bb = 0.0_f64 + (*p0.add(2) as f64) * sp.left;
                    let mut i = first + 1;
                    while i < last {
                        let pi = row.add(i * 3);
                        rr += *pi as f64;
                        gg += *pi.add(1) as f64;
                        bb += *pi.add(2) as f64;
                        i += 1;
                    }
                    if last > first {
                        let pl = row.add(last * 3);
                        rr += (*pl as f64) * sp.right;
                        gg += (*pl.add(1) as f64) * sp.right;
                        bb += (*pl.add(2) as f64) * sp.right;
                    }
                    let k = ox * 3;
                    *hrow.add(k) = rr / sx;
                    *hrow.add(k + 1) = gg / sx;
                    *hrow.add(k + 2) = bb / sx;
                }
            }

            // Vertical accumulation into every output row oy whose span contains iy
            while next_oy < fit_h {
                let sy_span = *spans_y.add(next_oy);
                let first_y = sy_span.first as usize;
                let last_y = sy_span.last as usize;
                if iy < first_y {
                    break;
                }
                let wy = if iy == first_y {
                    sy_span.left
                } else if iy == last_y {
                    sy_span.right
                } else {
                    1.0_f64
                };
                let wy_v = f64x2_splat(wy);
                let z64_v = f64x2_splat(0.0_f64);
                if iy == first_y {
                    let mut k = 0usize;
                    while k + 2 <= fit_w3 {
                        let hv = v128_load(hrow.add(k) as *const v128);
                        v128_store(wide_acc.add(k) as *mut v128, f64x2_add(z64_v, f64x2_mul(hv, wy_v)));
                        let c0 = (*hrow.add(k) as f32) as f64;
                        let c1 = (*hrow.add(k + 1) as f32) as f64;
                        v128_store(comp_acc.add(k) as *mut v128, f64x2_add(z64_v, f64x2_mul(f64x2(c0, c1), wy_v)));
                        k += 2;
                    }
                    if k < fit_w3 {
                        let v = *hrow.add(k);
                        *wide_acc.add(k) = 0.0_f64 + v * wy;
                        *comp_acc.add(k) = 0.0_f64 + ((v as f32) as f64) * wy;
                    }
                } else {
                    let mut k = 0usize;
                    while k + 2 <= fit_w3 {
                        let hv = v128_load(hrow.add(k) as *const v128);
                        let wa = v128_load(wide_acc.add(k) as *const v128);
                        v128_store(wide_acc.add(k) as *mut v128, f64x2_add(wa, f64x2_mul(hv, wy_v)));
                        let c0 = (*hrow.add(k) as f32) as f64;
                        let c1 = (*hrow.add(k + 1) as f32) as f64;
                        let ca = v128_load(comp_acc.add(k) as *const v128);
                        v128_store(comp_acc.add(k) as *mut v128, f64x2_add(ca, f64x2_mul(f64x2(c0, c1), wy_v)));
                        k += 2;
                    }
                    if k < fit_w3 {
                        let v = *hrow.add(k);
                        *wide_acc.add(k) += v * wy;
                        *comp_acc.add(k) += ((v as f32) as f64) * wy;
                    }
                }
                if iy == last_y {
                    if emitted >= max_emit {
                        return ERR_INVALID_ARGS;
                    }
                    let dst_w = out_wide.add(emitted * fit_w * 4);
                    let dst_c = out_comp.add(emitted * fit_w3);
                    for ox in 0..fit_w {
                        let k = ox * 3;
                        let wr = (*wide_acc.add(k) / sy) as f32;
                        let wg = (*wide_acc.add(k + 1) / sy) as f32;
                        let wb = (*wide_acc.add(k + 2) / sy) as f32;
                        if !wr.is_finite() || !wg.is_finite() || !wb.is_finite() {
                            return ERR_NONFINITE_SCENE;
                        }
                        let d4 = ox * 4;
                        *dst_w.add(d4) = wr;
                        *dst_w.add(d4 + 1) = wg;
                        *dst_w.add(d4 + 2) = wb;
                        *dst_w.add(d4 + 3) = 1.0_f32;
                        *dst_c.add(k) = (*comp_acc.add(k) / sy) as f32;
                        *dst_c.add(k + 1) = (*comp_acc.add(k + 1) / sy) as f32;
                        *dst_c.add(k + 2) = (*comp_acc.add(k + 2) / sy) as f32;
                    }
                    emitted += 1;
                    next_oy += 1;
                } else {
                    break;
                }
            }
        }

        *state.add(0) = next_oy as u32;
        *state.add(1) = emitted as u32;
        *state.add(2) = first_oy as u32;
        ERR_OK
    }
}

#[inline(never)]
unsafe fn fit_reduce_portrait(
    out_ptr: usize,
    dst_half: bool,
    display_h: usize,
    slice_cols: usize,
    fit_w: usize,
    fit_h: usize,
    spans_x: *const FitSpan,
    spans_y: *const FitSpan,
    hcol_acc: *mut f64,
    state: *mut u32,
    out_wide: *mut f32,
    out_comp: *mut f32,
    max_emit: usize,
) -> i32 {
    unsafe {
        let mut next_ox = *state.add(0) as usize;
        let disp_x0 = *state.add(3) as usize;
        let sx = read_f64_from_u32_pair(*state.add(4), *state.add(5));
        let sy = read_f64_from_u32_pair(*state.add(6), *state.add(7));
        let first_ox = next_ox;
        let mut emitted = 0usize;
        let disp_h3 = display_h * 3;

        for r in 0..slice_cols {
            let ix = disp_x0 + r;
            if next_ox >= fit_w {
                break;
            }
            if ix < ((*spans_x.add(next_ox)).first as usize) {
                continue;
            }
            while next_ox < fit_w {
                let sx_span = *spans_x.add(next_ox);
                let first_x = sx_span.first as usize;
                let last_x = sx_span.last as usize;
                if ix < first_x {
                    break;
                }
                let wx = if ix == first_x {
                    sx_span.left
                } else if ix == last_x {
                    sx_span.right
                } else {
                    1.0_f64
                };
                if dst_half {
                    let col = (out_ptr as *const u16).add(r * disp_h3);
                    if ix == first_x {
                        for k in 0..disp_h3 {
                            *hcol_acc.add(k) = 0.0_f64 + (half_to_f32(*col.add(k)) as f64) * wx;
                        }
                    } else if wx == 1.0_f64 {
                        for k in 0..disp_h3 {
                            *hcol_acc.add(k) += half_to_f32(*col.add(k)) as f64;
                        }
                    } else {
                        for k in 0..disp_h3 {
                            *hcol_acc.add(k) += (half_to_f32(*col.add(k)) as f64) * wx;
                        }
                    }
                } else {
                    let col = (out_ptr as *const f32).add(r * disp_h3);
                    if ix == first_x {
                        for k in 0..disp_h3 {
                            *hcol_acc.add(k) = 0.0_f64 + (*col.add(k) as f64) * wx;
                        }
                    } else if wx == 1.0_f64 {
                        for k in 0..disp_h3 {
                            *hcol_acc.add(k) += *col.add(k) as f64;
                        }
                    } else {
                        for k in 0..disp_h3 {
                            *hcol_acc.add(k) += (*col.add(k) as f64) * wx;
                        }
                    }
                }

                if ix == last_x {
                    if emitted >= max_emit {
                        return ERR_INVALID_ARGS;
                    }
                    // Finalize horizontal division by sx across all display_h rows for this ox
                    let sx_v = f64x2_splat(sx);
                    let mut k = 0usize;
                    while k + 2 <= disp_h3 {
                        let v = v128_load(hcol_acc.add(k) as *const v128);
                        v128_store(hcol_acc.add(k) as *mut v128, f64x2_div(v, sx_v));
                        k += 2;
                    }
                    if k < disp_h3 {
                        *hcol_acc.add(k) /= sx;
                    }
                    // Exact vertical reduction over oy = 0..fit_h in increasing iy order
                    let dst_w = out_wide.add(emitted * fit_h * 3);
                    let dst_c = out_comp.add(emitted * fit_h * 3);
                    for oy in 0..fit_h {
                        let sp = *spans_y.add(oy);
                        let fy = sp.first as usize;
                        let ly = sp.last as usize;
                        let mut wr = 0.0_f64;
                        let mut wg = 0.0_f64;
                        let mut wb = 0.0_f64;
                        let mut cr = 0.0_f64;
                        let mut cg = 0.0_f64;
                        let mut cb = 0.0_f64;
                        let mut iy = fy;
                        while iy <= ly {
                            let wy = if iy == fy {
                                sp.left
                            } else if iy == ly {
                                sp.right
                            } else {
                                1.0_f64
                            };
                            let p = hcol_acc.add(iy * 3);
                            let hr = *p;
                            let hg = *p.add(1);
                            let hb = *p.add(2);
                            wr += hr * wy;
                            wg += hg * wy;
                            wb += hb * wy;
                            cr += ((hr as f32) as f64) * wy;
                            cg += ((hg as f32) as f64) * wy;
                            cb += ((hb as f32) as f64) * wy;
                            iy += 1;
                        }
                        let fr = (wr / sy) as f32;
                        let fg = (wg / sy) as f32;
                        let fb = (wb / sy) as f32;
                        if !fr.is_finite() || !fg.is_finite() || !fb.is_finite() {
                            return ERR_NONFINITE_SCENE;
                        }
                        let o3 = oy * 3;
                        *dst_w.add(o3) = fr;
                        *dst_w.add(o3 + 1) = fg;
                        *dst_w.add(o3 + 2) = fb;
                        *dst_c.add(o3) = (cr / sy) as f32;
                        *dst_c.add(o3 + 1) = (cg / sy) as f32;
                        *dst_c.add(o3 + 2) = (cb / sy) as f32;
                    }
                    emitted += 1;
                    next_ox += 1;
                } else {
                    break;
                }
            }
        }

        *state.add(0) = next_ox as u32;
        *state.add(1) = emitted as u32;
        *state.add(2) = first_ox as u32;
        ERR_OK
    }
}

// Match JS `a < b ? a : b` and `a > b ? a : b` exactly (including NaN preservation).
#[inline(always)]
fn min4(a: v128, b: v128) -> v128 {
    // WASM f32x4.pmin(x, y) = if y < x { y } else { x }
    f32x4_pmin(b, a)
}

#[inline(always)]
fn max4(a: v128, b: v128) -> v128 {
    // WASM f32x4.pmax(x, y) = if x < y { y } else { x }
    f32x4_pmax(b, a)
}

#[inline(always)]
fn clamp4(x: v128, lo: v128, hi: v128) -> v128 {
    // If x < lo -> lo; else if hi < x -> hi; else x (NaN preserved)
    f32x4_pmin(f32x4_pmax(x, lo), hi)
}

#[inline(always)]
fn smoothstep4(e0: f32, e1: f32, x: v128) -> v128 {
    let den = f32x4_splat(e1 - e0);
    let t0 = f32x4_div(f32x4_sub(x, f32x4_splat(e0)), den);
    let t = clamp4(t0, f32x4_splat(0.0), f32x4_splat(1.0));
    let t2 = f32x4_mul(t, t);
    let two_t = f32x4_mul(f32x4_splat(2.0), t);
    f32x4_mul(t2, f32x4_sub(f32x4_splat(3.0), two_t))
}

#[inline(always)]
fn mix4(a: v128, b: v128, t: v128) -> v128 {
    f32x4_add(a, f32x4_mul(f32x4_sub(b, a), t))
}

#[inline(always)]
fn pos4(x: v128) -> v128 {
    let u = clamp4(f32x4_mul(x, f32x4_splat(1000.0)), f32x4_splat(0.0), f32x4_splat(1.0));
    f32x4_mul(f32x4_mul(x, u), f32x4_sub(f32x4_splat(2.0), u))
}

#[inline(always)]
fn axis_eval4(a: v128, b: v128, ca: v128, cb: v128, q: v128, gain: v128) -> (v128, v128) {
    let mx = max4(max4(a, b), max4(q, max4(ca, cb)));
    let s05_40 = smoothstep4(0.05, 0.4, mx);
    let one = f32x4_splat(1.0);
    let zero = f32x4_splat(0.0);
    let one_m_s = f32x4_sub(one, s05_40);
    let strength = mix4(
        f32x4_mul(gain, f32x4_add(one, f32x4_mul(f32x4_splat(0.20), one_m_s))),
        one,
        smoothstep4(0.70, 0.96, mx),
    );
    let d2 = f32x4_abs(f32x4_sub(f32x4_sub(f32x4_mul(f32x4_splat(2.0), q), ca), cb));
    let ab = f32x4_abs(f32x4_sub(a, b));
    let grad = f32x4_add(ab, f32x4_mul(d2, strength));
    let u = f32x4_add(grad, f32x4_mul(f32x4_mul(f32x4_splat(0.4), f32x4_abs(f32x4_sub(q, ca))), strength));
    let v = f32x4_add(grad, f32x4_mul(f32x4_mul(f32x4_splat(0.4), f32x4_abs(f32x4_sub(q, cb))), strength));
    let noise = f32x4_add(f32x4_splat(0.003), f32x4_mul(f32x4_splat(0.012), max4(mx, zero)));
    let n2 = f32x4_mul(noise, noise);
    let wa = f32x4_div(one, f32x4_add(n2, f32x4_mul(u, u)));
    let wb_w = f32x4_div(one, f32x4_add(n2, f32x4_mul(v, v)));
    let lo = min4(a, b);
    let hi = max4(a, b);
    let w_sum = f32x4_add(wa, wb_w);
    let half = f32x4_splat(0.5);
    let term_a = f32x4_mul(wa, f32x4_add(a, f32x4_mul(f32x4_mul(half, f32x4_sub(q, ca)), strength)));
    let term_b = f32x4_mul(wb_w, f32x4_add(b, f32x4_mul(f32x4_mul(half, f32x4_sub(q, cb)), strength)));
    let est = f32x4_div(f32x4_add(term_a, term_b), w_sum);
    let slack_l = f32x4_mul(f32x4_splat(0.16), max4(lo, zero));
    let slack_r = f32x4_add(f32x4_mul(f32x4_splat(0.22), ab), f32x4_mul(f32x4_mul(f32x4_splat(0.09), d2), strength));
    let slack = f32x4_mul(one_m_s, min4(slack_l, slack_r));
    let vx = f32x4_mul(clamp4(est, f32x4_sub(lo, slack), f32x4_add(hi, slack)), w_sum);
    (vx, w_sum)
}

#[inline(always)]
fn interp4_core(
    sx: v128, sy: v128, sz: v128, sw: v128,
    gx: v128, gy: v128, gz: v128, gw: v128,
    g: v128, gain: v128, peak: v128,
) -> v128 {
    let lo = min4(min4(sx, sy), min4(sz, sw));
    let hi = max4(max4(sx, sy), max4(sz, sw));
    let c025 = f32x4_splat(0.25);
    let c012g = f32x4_mul(f32x4_splat(0.12), gain);
    let g12 = f32x4_mul(c025, f32x4_abs(f32x4_sub(gx, gy)));
    let g34 = f32x4_mul(c025, f32x4_abs(f32x4_sub(gz, gw)));
    let s12 = f32x4_mul(c012g, f32x4_abs(f32x4_sub(sx, sy)));
    let s34 = f32x4_mul(c012g, f32x4_abs(f32x4_sub(sz, sw)));
    let gr_x = f32x4_add(f32x4_add(f32x4_abs(f32x4_sub(gx, g)), g12), s12);
    let gr_y = f32x4_add(f32x4_add(f32x4_abs(f32x4_sub(gy, g)), g12), s12);
    let gr_z = f32x4_add(f32x4_add(f32x4_abs(f32x4_sub(gz, g)), g34), s34);
    let gr_w = f32x4_add(f32x4_add(f32x4_abs(f32x4_sub(gw, g)), g34), s34);
    let zero = f32x4_splat(0.0);
    let one = f32x4_splat(1.0);
    let eps = f32x4_add(f32x4_splat(0.009), f32x4_mul(f32x4_splat(0.035), max4(g, zero)));
    let e2 = f32x4_mul(eps, eps);
    let wx = f32x4_div(one, f32x4_add(e2, f32x4_mul(gr_x, gr_x)));
    let wy = f32x4_div(one, f32x4_add(e2, f32x4_mul(gr_y, gr_y)));
    let wz = f32x4_div(one, f32x4_add(e2, f32x4_mul(gr_z, gr_z)));
    let ww = f32x4_div(one, f32x4_add(e2, f32x4_mul(gr_w, gr_w)));
    let w_tot = f32x4_add(f32x4_add(wx, wy), f32x4_add(wz, ww));
    let a0 = f32x4_div(wx, w_tot);
    let a1 = f32x4_div(wy, w_tot);
    let a2 = f32x4_div(wz, w_tot);
    let a3 = f32x4_div(ww, w_tot);
    let mean = f32x4_add(
        f32x4_add(f32x4_mul(sx, a0), f32x4_mul(sy, a1)),
        f32x4_add(f32x4_mul(sz, a2), f32x4_mul(sw, a3)),
    );
    let guide = f32x4_add(
        f32x4_add(f32x4_mul(gx, a0), f32x4_mul(gy, a1)),
        f32x4_add(f32x4_mul(gz, a2), f32x4_mul(gw, a3)),
    );
    let delta = f32x4_div(f32x4_sub(g, guide), gain);
    let bound = smoothstep4(0.65, 0.90, peak);
    let edge = smoothstep4(
        0.1,
        0.55,
        f32x4_div(f32x4_abs(f32x4_sub(g, guide)), f32x4_add(f32x4_splat(0.03), max4(g, guide))),
    );
    let raw = f32x4_add(mean, delta);
    let v = mix4(raw, clamp4(raw, lo, hi), max4(bound, edge));
    clamp4(v, min4(lo, zero), max4(hi, one))
}

#[inline(always)]
unsafe fn fill_row_apron(row: *mut f32, tile_w: usize, stride: usize) {
    unsafe {
        let end_x = (tile_w - 1) as isize;
        *row.add(0) = *row.add(APRON + mirror(-4, end_x));
        *row.add(1) = *row.add(APRON + mirror(-3, end_x));
        *row.add(2) = *row.add(APRON + mirror(-2, end_x));
        *row.add(3) = *row.add(APRON + mirror(-1, end_x));
        let mut k = 0usize;
        while APRON + tile_w + k < stride {
            let mx = mirror((tile_w + k) as isize, end_x);
            *row.add(APRON + tile_w + k) = *row.add(APRON + mx);
            k += 1;
        }
    }
}

#[inline(always)]
unsafe fn sensor_row_ptr(sensor_ptr: *const f32, sensor_start_y: usize, tile_h: usize, stride: usize, y: isize) -> *const f32 {
    let my = if y >= 0 && (y as usize) < tile_h {
        y as usize
    } else {
        mirror(y, (tile_h - 1) as isize)
    };
    unsafe { sensor_ptr.add((my - sensor_start_y) * stride) }
}

#[inline(always)]
unsafe fn green_row_ptr(green_ptr: *const f32, green_start_y: usize, tile_h: usize, stride: usize, y: isize) -> *const f32 {
    let my = if y >= 0 && (y as usize) < tile_h {
        y as usize
    } else {
        mirror(y, (tile_h - 1) as isize)
    };
    unsafe { green_ptr.add((my - green_start_y) * stride) }
}

// Compute horizontal 7-wide extrema (min_chr, max_chr, min_grn, max_grn) for row `ay` into ring slot `slot`.
#[inline(always)]
unsafe fn compute_ring_row(
    sensor_ptr: *const f32,
    sensor_start_y: usize,
    tile_w: usize,
    tile_h: usize,
    stride: usize,
    phase: u32,
    ring_ptr: *mut f32,
    slot: usize,
    ay: isize,
) {
    unsafe {
        let s_row = sensor_row_ptr(sensor_ptr, sensor_start_y, tile_h, stride, ay);
        let slot_base = ring_ptr.add(slot * 4 * stride);
        let out_min_chr = slot_base;
        let out_max_chr = slot_base.add(stride);
        let out_min_grn = slot_base.add(2 * stride);
        let out_max_grn = slot_base.add(3 * stride);

        let ay_par = (ay & 1) as usize;
        let even_is_chr = color_of(cfa4_at(phase, 0, ay_par)) != 1;
        let even_mask = u32x4(0xffff_ffff, 0, 0xffff_ffff, 0);
        let c_hi = f32x4_splat(1e8);
        let c_lo = f32x4_splat(-1e8);

        let mut x = 0usize;
        while x < tile_w {
            let p = s_row.add(APRON + x);
            let vm3 = v128_load(p.sub(3) as *const v128);
            let vm2 = v128_load(p.sub(2) as *const v128);
            let vm1 = v128_load(p.sub(1) as *const v128);
            let v0 = v128_load(p as *const v128);
            let vp1 = v128_load(p.add(1) as *const v128);
            let vp2 = v128_load(p.add(2) as *const v128);
            let vp3 = v128_load(p.add(3) as *const v128);

            // Preserve exact `low = 1e8; if val < low { low = val }` and `high = -1e8; if val > high { high = val }`
            let opp_min = f32x4_pmin(
                f32x4_pmin(f32x4_pmin(f32x4_pmin(c_hi, vm3), vm1), vp1),
                vp3,
            );
            let opp_max = f32x4_pmax(
                f32x4_pmax(f32x4_pmax(f32x4_pmax(c_lo, vm3), vm1), vp1),
                vp3,
            );
            let same_min = f32x4_pmin(f32x4_pmin(f32x4_pmin(c_hi, vm2), v0), vp2);
            let same_max = f32x4_pmax(f32x4_pmax(f32x4_pmax(c_lo, vm2), v0), vp2);

            let (min_chr, max_chr, min_grn, max_grn) = if even_is_chr {
                (
                    v128_bitselect(same_min, opp_min, even_mask),
                    v128_bitselect(same_max, opp_max, even_mask),
                    v128_bitselect(opp_min, same_min, even_mask),
                    v128_bitselect(opp_max, same_max, even_mask),
                )
            } else {
                (
                    v128_bitselect(opp_min, same_min, even_mask),
                    v128_bitselect(opp_max, same_max, even_mask),
                    v128_bitselect(same_min, opp_min, even_mask),
                    v128_bitselect(same_max, opp_max, even_mask),
                )
            };

            v128_store(out_min_chr.add(x) as *mut v128, min_chr);
            v128_store(out_max_chr.add(x) as *mut v128, max_chr);
            v128_store(out_min_grn.add(x) as *mut v128, min_grn);
            v128_store(out_max_grn.add(x) as *mut v128, max_grn);
            x += 4;
        }
    }
}

#[inline(always)]
unsafe fn ensure_ring_row(
    ring_state: *mut i32,
    sensor_ptr: *const f32,
    sensor_start_y: usize,
    tile_w: usize,
    tile_h: usize,
    stride: usize,
    phase: u32,
    ring_ptr: *mut f32,
    ay: isize,
) -> usize {
    let slot = ay.rem_euclid(7) as usize;
    let key = ay as i32;
    unsafe {
        if *ring_state.add(slot) != key {
            compute_ring_row(sensor_ptr, sensor_start_y, tile_w, tile_h, stride, phase, ring_ptr, slot, ay);
            *ring_state.add(slot) = key;
        }
    }
    slot
}

#[unsafe(no_mangle)]
pub extern "C" fn prepare_stripe(params_ptr: u32) -> i32 {
    unsafe {
        let base = scratch_base();
        let mem_bytes = (memory_size(0) as u32).saturating_mul(65536);
        let Some(params_span) = span_range(params_ptr, Some(256), 16, base, mem_bytes) else {
            return ERR_INVALID_ARGS;
        };
        let pu = params_ptr as *const u32;
        let pf = params_ptr as *const f32;

        let tile_w = *pu.add(P_TILE_W) as usize;
        let tile_h = *pu.add(P_TILE_H) as usize;
        let sensor_start_y = *pu.add(P_SENSOR_START_Y) as usize;
        let sensor_rows = *pu.add(P_SENSOR_ROWS) as usize;
        let green_start_y = *pu.add(P_GREEN_START_Y) as usize;
        let green_rows = *pu.add(P_GREEN_ROWS) as usize;
        let phase = *pu.add(P_BAYER_PHASE);
        let flags = *pu.add(P_FLAGS);
        let is_normalized = (flags & FLAG_NORMALIZED) != 0;
        let s_stride = *pu.add(P_SENSOR_STRIDE) as usize;
        let g_stride = *pu.add(P_GREEN_STRIDE) as usize;
        let raw_in_ptr_u32 = *pu.add(P_RAW_IN_PTR);
        let sensor_ptr_u32 = *pu.add(P_SENSOR_PTR);
        let green_ptr_u32 = *pu.add(P_GREEN_PTR);
        let ring_state_ptr_u32 = *pu.add(P_RING_STATE_PTR);

        if tile_w < 4 || tile_h < 4 || tile_w > 0x3fff_ffff || tile_h > 0x3fff_ffff {
            return ERR_INVALID_ARGS;
        }
        if sensor_rows == 0 || green_rows == 0 {
            return ERR_INVALID_ARGS;
        }
        let Some(sensor_end_y) = sensor_start_y.checked_add(sensor_rows) else {
            return ERR_INVALID_ARGS;
        };
        let Some(green_end_y) = green_start_y.checked_add(green_rows) else {
            return ERR_INVALID_ARGS;
        };
        if sensor_end_y > tile_h || green_end_y > tile_h {
            return ERR_INVALID_ARGS;
        }
        let Some(min_s_stride) = tile_w.checked_add(10) else {
            return ERR_INVALID_ARGS;
        };
        let Some(min_g_stride) = tile_w.checked_add(8) else {
            return ERR_INVALID_ARGS;
        };
        if s_stride < min_s_stride || g_stride < min_g_stride {
            return ERR_INVALID_ARGS;
        }
        let need_sensor_start = green_start_y.saturating_sub(2);
        let need_sensor_end = green_end_y.saturating_add(2).min(tile_h);
        if sensor_start_y > need_sensor_start || sensor_end_y < need_sensor_end {
            return ERR_INVALID_ARGS;
        }

        let raw_in_bpe = if is_normalized { 4usize } else { 2usize };
        let raw_in_bytes = sensor_rows
            .checked_mul(tile_w)
            .and_then(|n| n.checked_mul(raw_in_bpe));
        let sensor_bytes = sensor_rows
            .checked_mul(s_stride)
            .and_then(|n| n.checked_mul(4));
        let green_bytes = green_rows
            .checked_mul(g_stride)
            .and_then(|n| n.checked_mul(4));
        let (Some(raw_in_span), Some(sensor_span), Some(green_span), Some(ring_state_span)) = (
            span_range(raw_in_ptr_u32, raw_in_bytes, raw_in_bpe as u32, base, mem_bytes),
            span_range(sensor_ptr_u32, sensor_bytes, 4, base, mem_bytes),
            span_range(green_ptr_u32, green_bytes, 4, base, mem_bytes),
            span_range(ring_state_ptr_u32, Some(7 * 4), 4, base, mem_bytes),
        ) else {
            return ERR_INVALID_ARGS;
        };
        if has_mut_overlap(
            &[sensor_span, green_span, ring_state_span],
            &[params_span, raw_in_span],
        ) {
            return ERR_INVALID_ARGS;
        }

        let raw_in_ptr = raw_in_ptr_u32 as usize;
        let sensor_ptr = sensor_ptr_u32 as *mut f32;
        let green_ptr = green_ptr_u32 as *mut f32;
        let ring_state = ring_state_ptr_u32 as *mut i32;

        let black = [
            *pf.add(PF_BLACK0),
            *pf.add(PF_BLACK0 + 1),
            *pf.add(PF_BLACK0 + 2),
            *pf.add(PF_BLACK0 + 3),
        ];
        let span = [
            *pf.add(PF_SPAN0),
            *pf.add(PF_SPAN0 + 1),
            *pf.add(PF_SPAN0 + 2),
            *pf.add(PF_SPAN0 + 3),
        ];
        let wb = [
            *pf.add(PF_WB0),
            *pf.add(PF_WB0 + 1),
            *pf.add(PF_WB0 + 2),
            *pf.add(PF_WB0 + 3),
        ];
        let g2_scale = *pf.add(PF_G2_SCALE);

        // Invalidate 7-row ring state for this stripe
        for i in 0..7 {
            *ring_state.add(i) = i32::MIN;
        }

        // 1. Normalize sensor rows [sensor_start_y .. sensor_start_y + sensor_rows) + fill aprons
        for r in 0..sensor_rows {
            let sy = sensor_start_y + r;
            let y_par = sy & 1;
            let c_even = cfa4_at(phase, 0, y_par);
            let c_odd = cfa4_at(phase, 1, y_par);
            let s_row = sensor_ptr.add(r * s_stride);
            let s_dst = s_row.add(APRON);
            let v_g2 = f32x4(
                if c_even == 3 { g2_scale } else { 1.0 },
                if c_odd == 3 { g2_scale } else { 1.0 },
                if c_even == 3 { g2_scale } else { 1.0 },
                if c_odd == 3 { g2_scale } else { 1.0 },
            );
            let has_g2 = c_even == 3 || c_odd == 3;
            let g2_mask = u32x4(
                if c_even == 3 { 0xffff_ffff } else { 0 },
                if c_odd == 3 { 0xffff_ffff } else { 0 },
                if c_even == 3 { 0xffff_ffff } else { 0 },
                if c_odd == 3 { 0xffff_ffff } else { 0 },
            );

            if is_normalized {
                let raw_row = (raw_in_ptr as *const f32).add(r * tile_w);
                let mut x = 0usize;
                while x + 4 <= tile_w {
                    let q = v128_load(raw_row.add(x) as *const v128);
                    let out = if has_g2 {
                        v128_bitselect(f32x4_mul(q, v_g2), q, g2_mask)
                    } else {
                        q
                    };
                    v128_store(s_dst.add(x) as *mut v128, out);
                    x += 4;
                }
                while x < tile_w {
                    let c = if (x & 1) == 0 { c_even } else { c_odd };
                    let q = *raw_row.add(x);
                    *s_dst.add(x) = if c == 3 { q * g2_scale } else { q };
                    x += 1;
                }
            } else {
                let raw_row = (raw_in_ptr as *const u16).add(r * tile_w);
                let v_blk = f32x4(black[c_even], black[c_odd], black[c_even], black[c_odd]);
                let v_spn = f32x4(span[c_even], span[c_odd], span[c_even], span[c_odd]);
                let mut x = 0usize;
                while x + 4 <= tile_w {
                    let u16_lo = v128_load64_zero(raw_row.add(x) as *const u64);
                    let dn = f32x4_convert_u32x4(u32x4_extend_low_u16x8(u16_lo));
                    let q = f32x4_div(f32x4_sub(dn, v_blk), v_spn);
                    let out = if has_g2 {
                        v128_bitselect(f32x4_mul(q, v_g2), q, g2_mask)
                    } else {
                        q
                    };
                    v128_store(s_dst.add(x) as *mut v128, out);
                    x += 4;
                }
                while x < tile_w {
                    let c = if (x & 1) == 0 { c_even } else { c_odd };
                    let dn = (*raw_row.add(x)) as f32;
                    let q = (dn - black[c]) / span[c];
                    *s_dst.add(x) = if c == 3 { q * g2_scale } else { q };
                    x += 1;
                }
            }
            fill_row_apron(s_row, tile_w, s_stride);
        }

        // 2. Green pass for rows [green_start_y .. green_start_y + green_rows)
        // Only chromatic sites (every 2nd pixel on each row) need directional interpolation.
        for r in 0..green_rows {
            let gy = (green_start_y + r) as isize;
            let y_par = (gy & 1) as usize;
            let c_even = color_of(cfa4_at(phase, 0, y_par));
            let c_odd = color_of(cfa4_at(phase, 1, y_par));
            let even_is_chr = c_even != 1;
            let c_chr = if even_is_chr { c_even } else { c_odd };
            let gain = f32x4_splat(wb[c_chr]);

            let s_m2 = sensor_row_ptr(sensor_ptr, sensor_start_y, tile_h, s_stride, gy - 2);
            let s_m1 = sensor_row_ptr(sensor_ptr, sensor_start_y, tile_h, s_stride, gy - 1);
            let s_0 = sensor_row_ptr(sensor_ptr, sensor_start_y, tile_h, s_stride, gy);
            let s_p1 = sensor_row_ptr(sensor_ptr, sensor_start_y, tile_h, s_stride, gy + 1);
            let s_p2 = sensor_row_ptr(sensor_ptr, sensor_start_y, tile_h, s_stride, gy + 2);
            let g_row = green_ptr.add(r * g_stride);
            let g_dst = g_row.add(APRON);

            // Process 8 pixels (4 chromatic + 4 green) per SIMD iteration!
            let chr_off = if even_is_chr { 0usize } else { 1usize };
            let mut x = 0usize;
            while x + 8 <= tile_w {
                let p0 = s_0.add(APRON + x);
                let lo = v128_load(p0 as *const v128);
                let hi = v128_load(p0.add(4) as *const v128);

                // Deinterleave 4 chromatic pixels (at x + chr_off + 0,2,4,6) and 4 measured green pixels.
                let (q, g_meas) = if even_is_chr {
                    (
                        i32x4_shuffle::<0, 2, 4, 6>(lo, hi),
                        i32x4_shuffle::<1, 3, 5, 7>(lo, hi),
                    )
                } else {
                    (
                        i32x4_shuffle::<1, 3, 5, 7>(lo, hi),
                        i32x4_shuffle::<0, 2, 4, 6>(lo, hi),
                    )
                };

                // Axis X neighbors for chromatic sites at cx = x + chr_off + {0,2,4,6}
                let pc = s_0.add(APRON + x + chr_off);
                let ax = i32x4_shuffle::<0, 2, 4, 6>(
                    v128_load(pc.sub(1) as *const v128),
                    v128_load(pc.add(3) as *const v128),
                );
                let bx = i32x4_shuffle::<0, 2, 4, 6>(
                    v128_load(pc.add(1) as *const v128),
                    v128_load(pc.add(5) as *const v128),
                );
                let cax = i32x4_shuffle::<0, 2, 4, 6>(
                    v128_load(pc.sub(2) as *const v128),
                    v128_load(pc.add(2) as *const v128),
                );
                let cbx = i32x4_shuffle::<0, 2, 4, 6>(
                    v128_load(pc.add(2) as *const v128),
                    v128_load(pc.add(6) as *const v128),
                );
                let (vx0, vy0) = axis_eval4(ax, bx, cax, cbx, q, gain);

                // Axis Y neighbors at cx = x + chr_off + {0,2,4,6}
                let ay_n = i32x4_shuffle::<0, 2, 4, 6>(
                    v128_load(s_m1.add(APRON + x + chr_off) as *const v128),
                    v128_load(s_m1.add(APRON + x + chr_off + 4) as *const v128),
                );
                let by_n = i32x4_shuffle::<0, 2, 4, 6>(
                    v128_load(s_p1.add(APRON + x + chr_off) as *const v128),
                    v128_load(s_p1.add(APRON + x + chr_off + 4) as *const v128),
                );
                let cay_n = i32x4_shuffle::<0, 2, 4, 6>(
                    v128_load(s_m2.add(APRON + x + chr_off) as *const v128),
                    v128_load(s_m2.add(APRON + x + chr_off + 4) as *const v128),
                );
                let cby_n = i32x4_shuffle::<0, 2, 4, 6>(
                    v128_load(s_p2.add(APRON + x + chr_off) as *const v128),
                    v128_load(s_p2.add(APRON + x + chr_off + 4) as *const v128),
                );
                let (vx1, vy1) = axis_eval4(ay_n, by_n, cay_n, cby_n, q, gain);

                let g_chr = f32x4_div(f32x4_add(vx0, vx1), f32x4_add(vy0, vy1));

                let (out_lo, out_hi) = if even_is_chr {
                    (
                        i32x4_shuffle::<0, 4, 1, 5>(g_chr, g_meas),
                        i32x4_shuffle::<2, 6, 3, 7>(g_chr, g_meas),
                    )
                } else {
                    (
                        i32x4_shuffle::<0, 4, 1, 5>(g_meas, g_chr),
                        i32x4_shuffle::<2, 6, 3, 7>(g_meas, g_chr),
                    )
                };
                v128_store(g_dst.add(x) as *mut v128, out_lo);
                v128_store(g_dst.add(x + 4) as *mut v128, out_hi);
                x += 8;
            }

            // Scalar tail for remaining < 8 pixels (reuse SIMD helper via splat for exact parity)
            while x < tile_w {
                let c = if (x & 1) == 0 { c_even } else { c_odd };
                let q_s = *s_0.add(APRON + x);
                if c == 1 {
                    *g_dst.add(x) = q_s;
                } else {
                    let q = f32x4_splat(q_s);
                    let ax = f32x4_splat(*s_0.add(APRON + x - 1));
                    let bx = f32x4_splat(*s_0.add(APRON + x + 1));
                    let cax = f32x4_splat(*s_0.add(APRON + x - 2));
                    let cbx = f32x4_splat(*s_0.add(APRON + x + 2));
                    let (vx0, vy0) = axis_eval4(ax, bx, cax, cbx, q, gain);
                    let ay_n = f32x4_splat(*s_m1.add(APRON + x));
                    let by_n = f32x4_splat(*s_p1.add(APRON + x));
                    let cay_n = f32x4_splat(*s_m2.add(APRON + x));
                    let cby_n = f32x4_splat(*s_p2.add(APRON + x));
                    let (vx1, vy1) = axis_eval4(ay_n, by_n, cay_n, cby_n, q, gain);
                    let g_val = f32x4_div(f32x4_add(vx0, vx1), f32x4_add(vy0, vy1));
                    *g_dst.add(x) = f32x4_extract_lane::<0>(g_val);
                }
                x += 1;
            }
            fill_row_apron(g_row, tile_w, g_stride);
        }

        ERR_OK
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn develop_slice(params_ptr: u32, y_start: u32, y_end: u32) -> i32 {
    unsafe {
        let base = scratch_base();
        let mem_bytes = (memory_size(0) as u32).saturating_mul(65536);
        let Some(params_span) = span_range(params_ptr, Some(256), 16, base, mem_bytes) else {
            return ERR_INVALID_ARGS;
        };
        let pu = params_ptr as *const u32;
        let pf = params_ptr as *const f32;

        let flags = *pu.add(P_FLAGS);
        if (flags & FLAG_LINEAR_RGB) != 0 {
            if (flags & FLAG_FIT_REDUCE) != 0 {
                return ERR_INVALID_ARGS;
            }
            return develop_linear_rgb_slice(params_ptr, y_start, y_end);
        }

        let tile_w = *pu.add(P_TILE_W) as usize;
        let tile_h = *pu.add(P_TILE_H) as usize;
        let sensor_start_y = *pu.add(P_SENSOR_START_Y) as usize;
        let sensor_rows = *pu.add(P_SENSOR_ROWS) as usize;
        let green_start_y = *pu.add(P_GREEN_START_Y) as usize;
        let green_rows = *pu.add(P_GREEN_ROWS) as usize;
        let core_left = *pu.add(P_CORE_LEFT) as usize;
        let core_right = *pu.add(P_CORE_RIGHT) as usize;
        let phase = *pu.add(P_BAYER_PHASE);
        let dst_half = (flags & FLAG_DST_HALF) != 0;
        let count_extrema = (flags & FLAG_COUNT_EXTREMA) != 0;
        let flip_x = (flags & FLAG_FLIP_X) != 0;
        let flip_y = (flags & FLAG_FLIP_Y) != 0;
        let swap = (flags & FLAG_SWAP) != 0;
        let fit_reduce = (flags & FLAG_FIT_REDUCE) != 0;
        let out_swap = swap && !fit_reduce;

        let s_stride = *pu.add(P_SENSOR_STRIDE) as usize;
        let g_stride = *pu.add(P_GREEN_STRIDE) as usize;
        let sensor_ptr_u32 = *pu.add(P_SENSOR_PTR);
        let green_ptr_u32 = *pu.add(P_GREEN_PTR);
        let ring_ptr_u32 = *pu.add(P_RING_PTR);
        let out_ptr_u32 = *pu.add(P_OUT_PTR);
        let stats_ptr_u32 = *pu.add(P_STATS_PTR);
        let ring_state_ptr_u32 = *pu.add(P_RING_STATE_PTR);

        let y0 = y_start as usize;
        let y1 = y_end as usize;
        if tile_w < 4 || tile_h < 4 || tile_w > 0x3fff_ffff || tile_h > 0x3fff_ffff {
            return ERR_INVALID_ARGS;
        }
        if sensor_rows == 0 || green_rows == 0 {
            return ERR_INVALID_ARGS;
        }
        let Some(sensor_end_y) = sensor_start_y.checked_add(sensor_rows) else {
            return ERR_INVALID_ARGS;
        };
        let Some(green_end_y) = green_start_y.checked_add(green_rows) else {
            return ERR_INVALID_ARGS;
        };
        if sensor_end_y > tile_h || green_end_y > tile_h {
            return ERR_INVALID_ARGS;
        }
        let Some(min_s_stride) = tile_w.checked_add(10) else {
            return ERR_INVALID_ARGS;
        };
        let Some(min_g_stride) = tile_w.checked_add(8) else {
            return ERR_INVALID_ARGS;
        };
        if s_stride < min_s_stride || g_stride < min_g_stride {
            return ERR_INVALID_ARGS;
        }
        if y0 >= y1 || y1 > tile_h || core_left >= core_right || core_right > tile_w {
            return ERR_INVALID_ARGS;
        }
        let need_sensor_start = y0.saturating_sub(3);
        let need_sensor_end = y1.saturating_add(3).min(tile_h);
        if sensor_start_y > need_sensor_start || sensor_end_y < need_sensor_end {
            return ERR_INVALID_ARGS;
        }
        let need_green_start = y0.saturating_sub(1);
        let need_green_end = y1.saturating_add(1).min(tile_h);
        if green_start_y > need_green_start || green_end_y < need_green_end {
            return ERR_INVALID_ARGS;
        }

        let slice_rows = y1 - y0;
        let core_w = core_right - core_left;
        let out_bpe = if dst_half { 2usize } else { 4usize };
        let sensor_bytes = sensor_rows
            .checked_mul(s_stride)
            .and_then(|n| n.checked_mul(4));
        let green_bytes = green_rows
            .checked_mul(g_stride)
            .and_then(|n| n.checked_mul(4));
        let ring_bytes = s_stride
            .checked_mul(7 * 4)
            .and_then(|n| n.checked_mul(4));
        let out_bytes = slice_rows
            .checked_mul(core_w)
            .and_then(|n| n.checked_mul(3))
            .and_then(|n| n.checked_mul(out_bpe));
        let (
            Some(sensor_span),
            Some(green_span),
            Some(ring_span),
            Some(out_span),
            Some(stats_span),
            Some(ring_state_span),
        ) = (
            span_range(sensor_ptr_u32, sensor_bytes, 4, base, mem_bytes),
            span_range(green_ptr_u32, green_bytes, 4, base, mem_bytes),
            span_range(ring_ptr_u32, ring_bytes, 4, base, mem_bytes),
            span_range(out_ptr_u32, out_bytes, out_bpe as u32, base, mem_bytes),
            span_range(stats_ptr_u32, Some(6 * 4), 4, base, mem_bytes),
            span_range(ring_state_ptr_u32, Some(7 * 4), 4, base, mem_bytes),
        ) else {
            return ERR_INVALID_ARGS;
        };
        if has_mut_overlap(
            &[ring_span, out_span, stats_span, ring_state_span],
            &[params_span, sensor_span, green_span],
        ) {
            return ERR_INVALID_ARGS;
        }

        // Validate fused-Fit spans up front before any pixel computation or write.
        let mut fit_w = 0usize;
        let mut fit_h = 0usize;
        let mut fit_max_emit = 0usize;
        let mut fit_spans_x_ptr = 0u32;
        let mut fit_spans_y_ptr = 0u32;
        let mut fit_hrow_ptr = 0u32;
        let mut fit_wide_acc_ptr = 0u32;
        let mut fit_comp_acc_ptr = 0u32;
        let mut fit_state_ptr = 0u32;
        let mut fit_out_wide_ptr = 0u32;
        let mut fit_out_comp_ptr = 0u32;
        if fit_reduce {
            fit_w = *pu.add(P_FIT_W) as usize;
            fit_h = *pu.add(P_FIT_H) as usize;
            fit_max_emit = *pu.add(P_FIT_MAX_EMIT) as usize;
            fit_spans_x_ptr = *pu.add(P_FIT_SPANS_X_PTR);
            fit_spans_y_ptr = *pu.add(P_FIT_SPANS_Y_PTR);
            fit_hrow_ptr = *pu.add(P_FIT_HROW_PTR);
            fit_wide_acc_ptr = *pu.add(P_FIT_WIDE_ACC_PTR);
            fit_comp_acc_ptr = *pu.add(P_FIT_COMP_ACC_PTR);
            fit_state_ptr = *pu.add(P_FIT_STATE_PTR);
            fit_out_wide_ptr = *pu.add(P_FIT_OUT_WIDE_PTR);
            fit_out_comp_ptr = *pu.add(P_FIT_OUT_COMP_PTR);

            if fit_w == 0 || fit_h == 0 || fit_w > 65536 || fit_h > 65536 || fit_max_emit == 0 || fit_max_emit > 65536 {
                return ERR_INVALID_ARGS;
            }
            let spans_x_bytes = fit_w.checked_mul(24);
            let spans_y_bytes = fit_h.checked_mul(24);
            let hrow_len = if swap { core_w } else { fit_w };
            let hrow_bytes = hrow_len.checked_mul(3).and_then(|n| n.checked_mul(8));
            let out_wide_bytes = if swap {
                fit_max_emit.checked_mul(fit_h).and_then(|n| n.checked_mul(3)).and_then(|n| n.checked_mul(4))
            } else {
                fit_max_emit.checked_mul(fit_w).and_then(|n| n.checked_mul(4)).and_then(|n| n.checked_mul(4))
            };
            let out_comp_bytes = if swap {
                fit_max_emit.checked_mul(fit_h).and_then(|n| n.checked_mul(3)).and_then(|n| n.checked_mul(4))
            } else {
                fit_max_emit.checked_mul(fit_w).and_then(|n| n.checked_mul(3)).and_then(|n| n.checked_mul(4))
            };
            let (
                Some(sx_span),
                Some(sy_span),
                Some(hrow_span),
                Some(state_span),
                Some(ow_span),
                Some(oc_span),
            ) = (
                span_range(fit_spans_x_ptr, spans_x_bytes, 8, base, mem_bytes),
                span_range(fit_spans_y_ptr, spans_y_bytes, 8, base, mem_bytes),
                span_range(fit_hrow_ptr, hrow_bytes, 8, base, mem_bytes),
                span_range(fit_state_ptr, Some(8 * 4), 4, base, mem_bytes),
                span_range(fit_out_wide_ptr, out_wide_bytes, 4, base, mem_bytes),
                span_range(fit_out_comp_ptr, out_comp_bytes, 4, base, mem_bytes),
            ) else {
                return ERR_INVALID_ARGS;
            };
            if swap {
                if has_mut_overlap(
                    &[ring_span, out_span, stats_span, ring_state_span, hrow_span, state_span, ow_span, oc_span],
                    &[params_span, sensor_span, green_span, sx_span, sy_span],
                ) {
                    return ERR_INVALID_ARGS;
                }
            } else {
                let acc_bytes = fit_w.checked_mul(3).and_then(|n| n.checked_mul(8));
                let (Some(wa_span), Some(ca_span)) = (
                    span_range(fit_wide_acc_ptr, acc_bytes, 8, base, mem_bytes),
                    span_range(fit_comp_acc_ptr, acc_bytes, 8, base, mem_bytes),
                ) else {
                    return ERR_INVALID_ARGS;
                };
                if has_mut_overlap(
                    &[ring_span, out_span, stats_span, ring_state_span, hrow_span, wa_span, ca_span, state_span, ow_span, oc_span],
                    &[params_span, sensor_span, green_span, sx_span, sy_span],
                ) {
                    return ERR_INVALID_ARGS;
                }
            }
            // Validate span indices are within display dimensions to guarantee 0 OOB in fit_reduce.
            let disp_w = if swap { tile_h } else { core_w };
            let disp_h = if swap { core_w } else { tile_h };
            let sx_ptr = fit_spans_x_ptr as *const FitSpan;
            for ox in 0..fit_w {
                let sp = *sx_ptr.add(ox);
                if (sp.first as usize) > (sp.last as usize) || (sp.last as usize) >= disp_w {
                    return ERR_INVALID_ARGS;
                }
            }
            let sy_ptr = fit_spans_y_ptr as *const FitSpan;
            for oy in 0..fit_h {
                let sp = *sy_ptr.add(oy);
                if (sp.first as usize) > (sp.last as usize) || (sp.last as usize) >= disp_h {
                    return ERR_INVALID_ARGS;
                }
            }
        }

        let sensor_ptr = sensor_ptr_u32 as *const f32;
        let green_ptr = green_ptr_u32 as *const f32;
        let ring_ptr = ring_ptr_u32 as *mut f32;
        let out_ptr = out_ptr_u32 as usize;
        let stats_ptr = stats_ptr_u32 as *mut u32;
        let ring_state = ring_state_ptr_u32 as *mut i32;

        let wb0_s = *pf.add(PF_WB0);
        let wb1_s = *pf.add(PF_WB0 + 1);
        let wb2_s = *pf.add(PF_WB0 + 2);
        let range_r_s = *pf.add(PF_RANGE_R);
        let range_b_s = *pf.add(PF_RANGE_B);
        let wb_fast_safe = wb0_s.is_finite()
            && wb1_s.is_finite()
            && wb2_s.is_finite()
            && wb0_s > 0.0
            && wb1_s > 0.0
            && wb2_s > 0.0
            && wb0_s <= 1024.0
            && wb1_s <= 1024.0
            && wb2_s <= 1024.0
            && range_r_s.is_finite()
            && range_b_s.is_finite();

        let wb0 = f32x4_splat(wb0_s);
        let wb1 = f32x4_splat(wb1_s);
        let wb2 = f32x4_splat(wb2_s);
        let c00 = f32x4_splat(*pf.add(PF_CAM00));
        let c01 = f32x4_splat(*pf.add(PF_CAM00 + 1));
        let c02 = f32x4_splat(*pf.add(PF_CAM00 + 2));
        let c10 = f32x4_splat(*pf.add(PF_CAM00 + 3));
        let c11 = f32x4_splat(*pf.add(PF_CAM00 + 4));
        let c12 = f32x4_splat(*pf.add(PF_CAM00 + 5));
        let c20 = f32x4_splat(*pf.add(PF_CAM00 + 6));
        let c21 = f32x4_splat(*pf.add(PF_CAM00 + 7));
        let c22 = f32x4_splat(*pf.add(PF_CAM00 + 8));
        let range_r = f32x4_splat(range_r_s);
        let range_b = f32x4_splat(range_b_s);

        let zero = f32x4_splat(0.0);
        let one = f32x4_splat(1.0);
        let half_c = f32x4_splat(0.5);
        let k_009 = f32x4_splat(0.09);
        let k_085 = f32x4_splat(0.85);
        let k_neg1024 = f32x4_splat(-1024.0);
        let k_999 = f32x4_splat(0.999);
        let k_047 = f32x4_splat(0.47);
        let k_0001 = f32x4_splat(0.001);
        let k_013 = f32x4_splat(0.13);
        let k_0135 = f32x4_splat(0.135);
        let k_312 = f32x4_splat(3.12);
        let k_0312 = f32x4_splat(0.312);

        let abs_mask = u32x4_splat(0x7fff_ffff);
        let inf_bits = u32x4_splat(0x7f80_0000);
        let half_max_bits = u32x4_splat(0x477f_e000);
        let neg_zero_ord = u32x4_splat(0x7fff_ffff);
        let one_ord = u32x4_splat(0xbf80_0000);

        let mut min_ord_v = u32x4_splat(0xffff_ffff);
        let mut max_ord_v = u32x4_splat(0);
        let mut neg_cnt_v = u32x4_splat(0);
        let mut over_cnt_v = u32x4_splat(0);
        let mut min_ord_s: u32 = 0xffff_ffff;
        let mut max_ord_s: u32 = 0;
        let mut neg_cnt_s: u32 = 0;
        let mut over_cnt_s: u32 = 0;

        let out_f32 = out_ptr as *mut f32;
        let out_u16 = out_ptr as *mut u16;

        for r in 0..slice_rows {
            let y = (y0 + r) as isize;
            let y_par = (y & 1) as usize;
            let c_even = color_of(cfa4_at(phase, 0, y_par));
            let c_odd = color_of(cfa4_at(phase, 1, y_par));
            let is_red_row = c_even == 0 || c_odd == 0;
            let chr_par = if c_even != 1 { 0usize } else { 1usize };

            let s_m1 = sensor_row_ptr(sensor_ptr, sensor_start_y, tile_h, s_stride, y - 1);
            let s_0 = sensor_row_ptr(sensor_ptr, sensor_start_y, tile_h, s_stride, y);
            let s_p1 = sensor_row_ptr(sensor_ptr, sensor_start_y, tile_h, s_stride, y + 1);
            let g_m1 = green_row_ptr(green_ptr, green_start_y, tile_h, g_stride, y - 1);
            let g_0 = green_row_ptr(green_ptr, green_start_y, tile_h, g_stride, y);
            let g_p1 = green_row_ptr(green_ptr, green_start_y, tile_h, g_stride, y + 1);

            let mut ring_slots = [0usize; 7];
            let mut ring_ready = false;

            let local_dy = if flip_y { slice_rows - 1 - r } else { r };

            let mut x = core_left;
            while x < core_right {
                let valid_lanes = (core_right - x).min(4);
                let x_par = x & 1;
                let mask_chr = if x_par == chr_par {
                    u32x4(0xffff_ffff, 0, 0xffff_ffff, 0)
                } else {
                    u32x4(0, 0xffff_ffff, 0, 0xffff_ffff)
                };

                let ps_m1 = s_m1.add(APRON + x);
                let ps_0 = s_0.add(APRON + x);
                let ps_p1 = s_p1.add(APRON + x);
                let pg_m1 = g_m1.add(APRON + x);
                let pg_0 = g_0.add(APRON + x);
                let pg_p1 = g_p1.add(APRON + x);

                // 3x3 peak (exact match to loop jj=-1..=1, ii=-1..=1)
                let s0_c = v128_load(ps_0 as *const v128);
                let s0_l = v128_load(ps_0.sub(1) as *const v128);
                let s0_r = v128_load(ps_0.add(1) as *const v128);
                let sm1_l = v128_load(ps_m1.sub(1) as *const v128);
                let sm1_c = v128_load(ps_m1 as *const v128);
                let sm1_r = v128_load(ps_m1.add(1) as *const v128);
                let sp1_l = v128_load(ps_p1.sub(1) as *const v128);
                let sp1_c = v128_load(ps_p1 as *const v128);
                let sp1_r = v128_load(ps_p1.add(1) as *const v128);

                let mut peak = s0_c;
                peak = f32x4_pmax(peak, sm1_l);
                peak = f32x4_pmax(peak, sm1_c);
                peak = f32x4_pmax(peak, sm1_r);
                peak = f32x4_pmax(peak, s0_l);
                peak = f32x4_pmax(peak, s0_r);
                peak = f32x4_pmax(peak, sp1_l);
                peak = f32x4_pmax(peak, sp1_c);
                peak = f32x4_pmax(peak, sp1_r);

                let g = v128_load(pg_0 as *const v128);
                let g0_l = v128_load(pg_0.sub(1) as *const v128);
                let g0_r = v128_load(pg_0.add(1) as *const v128);
                let gm1_l = v128_load(pg_m1.sub(1) as *const v128);
                let gm1_c = v128_load(pg_m1 as *const v128);
                let gm1_r = v128_load(pg_m1.add(1) as *const v128);
                let gp1_l = v128_load(pg_p1.sub(1) as *const v128);
                let gp1_c = v128_load(pg_p1 as *const v128);
                let gp1_r = v128_load(pg_p1.add(1) as *const v128);

                // Row's own chromatic channel: measured at chr sites, axial-H at G sites
                let row_chr_gain = if is_red_row { wb0 } else { wb2 };
                let row_chr_interp = interp4_core(
                    s0_l, s0_r, s0_l, s0_r,
                    g0_l, g0_r, g0_l, g0_r,
                    g, row_chr_gain, peak,
                );
                let row_chr_val = v128_bitselect(s0_c, row_chr_interp, mask_chr);

                // Opposite chromatic channel: diagonal at chr sites, axial-V at G sites
                let opp_chr_gain = if is_red_row { wb2 } else { wb0 };
                let sx_o = v128_bitselect(sm1_l, sm1_c, mask_chr);
                let sy_o = v128_bitselect(sp1_r, sp1_c, mask_chr);
                let sz_o = v128_bitselect(sp1_l, sm1_c, mask_chr);
                let sw_o = v128_bitselect(sm1_r, sp1_c, mask_chr);
                let gx_o = v128_bitselect(gm1_l, gm1_c, mask_chr);
                let gy_o = v128_bitselect(gp1_r, gp1_c, mask_chr);
                let gz_o = v128_bitselect(gp1_l, gm1_c, mask_chr);
                let gw_o = v128_bitselect(gm1_r, gp1_c, mask_chr);
                let opp_chr_val = interp4_core(
                    sx_o, sy_o, sz_o, sw_o,
                    gx_o, gy_o, gz_o, gw_o,
                    g, opp_chr_gain, peak,
                );

                let (r_val, b_val) = if is_red_row {
                    (row_chr_val, opp_chr_val)
                } else {
                    (opp_chr_val, row_chr_val)
                };

                let mut qr = r_val;
                let mut qg = g;
                let mut qb = b_val;

                // 7x7 highlight hazard clamp (lane-masked; skipped completely on dark blocks!)
                let peak_mask = f32x4_gt(peak, k_009);
                if v128_any_true(peak_mask) {
                    if !ring_ready {
                        for jj in 0..7isize {
                            ring_slots[jj as usize] = ensure_ring_row(
                                ring_state, sensor_ptr, sensor_start_y, tile_w, tile_h, s_stride, phase, ring_ptr, y + jj - 3,
                            );
                        }
                        ring_ready = true;
                    }
                    let load_ring = |slot: usize, plane: usize| -> v128 {
                        v128_load(ring_ptr.add((slot * 4 + plane) * s_stride + x) as *const v128)
                    };
                    // Same-parity rows: jj = -2 (idx 1), 0 (idx 3), +2 (idx 5)
                    let low_same = f32x4_pmin(
                        f32x4_pmin(load_ring(ring_slots[1], 0), load_ring(ring_slots[3], 0)),
                        load_ring(ring_slots[5], 0),
                    );
                    let high_same = f32x4_pmax(
                        f32x4_pmax(load_ring(ring_slots[1], 1), load_ring(ring_slots[3], 1)),
                        load_ring(ring_slots[5], 1),
                    );
                    // Opposite-parity rows: jj = -3 (idx 0), -1 (idx 2), +1 (idx 4), +3 (idx 6)
                    let low_opp = f32x4_pmin(
                        f32x4_pmin(load_ring(ring_slots[0], 0), load_ring(ring_slots[2], 0)),
                        f32x4_pmin(load_ring(ring_slots[4], 0), load_ring(ring_slots[6], 0)),
                    );
                    let high_opp = f32x4_pmax(
                        f32x4_pmax(load_ring(ring_slots[0], 1), load_ring(ring_slots[2], 1)),
                        f32x4_pmax(load_ring(ring_slots[4], 1), load_ring(ring_slots[6], 1)),
                    );
                    // Green across all 7 rows
                    let low1 = f32x4_pmin(
                        f32x4_pmin(
                            f32x4_pmin(load_ring(ring_slots[0], 2), load_ring(ring_slots[1], 2)),
                            f32x4_pmin(load_ring(ring_slots[2], 2), load_ring(ring_slots[3], 2)),
                        ),
                        f32x4_pmin(
                            f32x4_pmin(load_ring(ring_slots[4], 2), load_ring(ring_slots[5], 2)),
                            load_ring(ring_slots[6], 2),
                        ),
                    );
                    let high1 = f32x4_pmax(
                        f32x4_pmax(
                            f32x4_pmax(load_ring(ring_slots[0], 3), load_ring(ring_slots[1], 3)),
                            f32x4_pmax(load_ring(ring_slots[2], 3), load_ring(ring_slots[3], 3)),
                        ),
                        f32x4_pmax(
                            f32x4_pmax(load_ring(ring_slots[4], 3), load_ring(ring_slots[5], 3)),
                            load_ring(ring_slots[6], 3),
                        ),
                    );
                    let (low0, high0, low2, high2) = if is_red_row {
                        (low_same, high_same, low_opp, high_opp)
                    } else {
                        (low_opp, high_opp, low_same, high_same)
                    };

                    let rgb_r = f32x4_mul(r_val, wb0);
                    let rgb_b = f32x4_mul(b_val, wb2);
                    let max_high = max4(high1, max4(high0, high2));
                    let nearby = f32x4_mul(smoothstep4(0.09, 0.17, peak), smoothstep4(0.68, 0.96, max_high));
                    let risk = f32x4_mul(nearby, f32x4_sub(one, smoothstep4(0.90, 0.995, g)));
                    let min_rb = min4(rgb_r, rgb_b);
                    let max_rb = max4(rgb_r, rgb_b);
                    let deficit = f32x4_sub(min_rb, g);
                    let hazard = smoothstep4(-0.025, 0.005, f32x4_add(deficit, f32x4_mul(k_013, f32x4_sub(max_rb, g))));
                    let ceil_r = f32x4_sub(g, f32x4_mul(k_0135, max4(f32x4_sub(rgb_b, g), zero)));
                    let ceil_b = f32x4_sub(g, f32x4_mul(k_0135, max4(f32x4_sub(rgb_r, g), zero)));
                    let hr = f32x4_mul(hazard, risk);
                    let rb_r = mix4(rgb_r, min4(rgb_r, ceil_r), hr);
                    let rb_b = mix4(rgb_b, min4(rgb_b, ceil_b), hr);
                    let est_g = mix4(g, max4(g, min_rb), hr);
                    let adj_r = rb_r;
                    let adj_g = min4(est_g, f32x4_mul(k_312, rgb_b));
                    let adj_b = max4(rb_b, f32x4_mul(k_0312, est_g));
                    let lim_r = clamp4(f32x4_div(adj_r, wb0), max4(low0, zero), max4(high0, zero));
                    let lim_g = clamp4(f32x4_div(adj_g, wb1), max4(low1, zero), max4(high1, zero));
                    let lim_b = clamp4(f32x4_div(adj_b, wb2), max4(low2, zero), max4(high2, zero));
                    let mut n_qr = mix4(r_val, lim_r, nearby);
                    let mut n_qg = mix4(g, lim_g, nearby);
                    let mut n_qb = mix4(b_val, lim_b, nearby);
                    // Preserve exact measured CFA sample!
                    if is_red_row {
                        n_qr = v128_bitselect(r_val, n_qr, mask_chr);
                        n_qg = v128_bitselect(n_qg, g, mask_chr);
                    } else {
                        n_qb = v128_bitselect(b_val, n_qb, mask_chr);
                        n_qg = v128_bitselect(n_qg, g, mask_chr);
                    }
                    qr = v128_bitselect(n_qr, r_val, peak_mask);
                    qg = v128_bitselect(n_qg, g, peak_mask);
                    qb = v128_bitselect(n_qb, b_val, peak_mask);
                }

                // Pointwise C1 highlight recovery with guarded <0.85 0-ULP fast path.
                // Adding +0.0 canonicalizes -0.0 -> +0.0 identically to mr - pos4((q-0.999)*wb)
                // while leaving every finite nonzero float bit-identical.
                let mr = f32x4_mul(qr, wb0);
                let mg = f32x4_mul(qg, wb1);
                let mb = f32x4_mul(qb, wb2);
                let below_085 = v128_and(
                    f32x4_lt(qr, k_085),
                    v128_and(f32x4_lt(qg, k_085), f32x4_lt(qb, k_085)),
                );
                let above_lo = v128_and(
                    f32x4_gt(qr, k_neg1024),
                    v128_and(f32x4_gt(qg, k_neg1024), f32x4_gt(qb, k_neg1024)),
                );
                let (vr, vg, vb) = if wb_fast_safe && i32x4_all_true(v128_and(below_085, above_lo)) {
                    (f32x4_add(mr, zero), f32x4_add(mg, zero), f32x4_add(mb, zero))
                } else {
                    let w_r = smoothstep4(0.85, 0.995, qr);
                    let w_g = smoothstep4(0.85, 0.995, qg);
                    let w_b = smoothstep4(0.85, 0.995, qb);
                    let cam_r = f32x4_sub(mr, pos4(f32x4_mul(f32x4_sub(qr, k_999), wb0)));
                    let cam_g = f32x4_sub(mg, pos4(f32x4_mul(f32x4_sub(qg, k_999), wb1)));
                    let cam_b = f32x4_sub(mb, pos4(f32x4_mul(f32x4_sub(qb, k_999), wb2)));
                    let upper_r = f32x4_add(cam_g, pos4(f32x4_sub(cam_b, cam_g)));
                    let upper_b = f32x4_add(cam_r, pos4(f32x4_sub(cam_g, cam_r)));
                    let str_r = smoothstep4(0.23, 0.99, qr);
                    let str_g = smoothstep4(0.23, 0.99, qg);
                    let str_b = smoothstep4(0.23, 0.99, qb);
                    let om_wr = f32x4_sub(one, w_r);
                    let om_wg = f32x4_sub(one, w_g);
                    let om_wb = f32x4_sub(one, w_b);
                    let pres_r = f32x4_sub(one, f32x4_mul(om_wg, om_wb));
                    let pres_b = f32x4_sub(one, f32x4_mul(om_wr, om_wg));
                    let sup_r = f32x4_mul(f32x4_mul(pres_r, str_g), str_b);
                    let sup_b = f32x4_mul(f32x4_mul(pres_b, str_r), str_g);

                    let u_r = smoothstep4(0.07, 0.94, qr);
                    let om_r = f32x4_sub(one, u_r);
                    let om_r2 = f32x4_mul(om_r, om_r);
                    let broaden_r = f32x4_sub(one, f32x4_mul(f32x4_mul(om_r2, om_r2), om_r));

                    let u_b = smoothstep4(0.07, 0.94, qb);
                    let om_b = f32x4_sub(one, u_b);
                    let om_b2 = f32x4_mul(om_b, om_b);
                    let broaden_b = f32x4_sub(one, f32x4_mul(f32x4_mul(om_b2, om_b2), om_b));

                    let soft_r = f32x4_add(
                        cam_r,
                        f32x4_mul(f32x4_mul(f32x4_mul(sup_r, range_r), broaden_r), pos4(f32x4_sub(upper_r, cam_r))),
                    );
                    let soft_g = cam_g;
                    let soft_b = f32x4_add(
                        cam_b,
                        f32x4_mul(f32x4_mul(f32x4_mul(sup_b, range_b), broaden_b), pos4(f32x4_sub(upper_b, cam_b))),
                    );

                    // Channel R donor from (softG, softB)
                    let dif_r = f32x4_sub(soft_g, soft_b);
                    let jk_r = f32x4_add(soft_g, soft_b);
                    let bias_r = f32x4_div(
                        f32x4_mul(k_047, f32x4_mul(dif_r, dif_r)),
                        f32x4_add(f32x4_mul(jk_r, jk_r), k_0001),
                    );
                    let donor_r = f32x4_sub(
                        f32x4_mul(
                            half_c,
                            f32x4_add(
                                f32x4_add(jk_r, f32x4_mul(w_g, pos4(f32x4_sub(soft_b, soft_g)))),
                                f32x4_mul(w_b, pos4(f32x4_sub(soft_g, soft_b))),
                            ),
                        ),
                        f32x4_mul(
                            bias_r,
                            f32x4_add(
                                f32x4_mul(pos4(dif_r), om_wb),
                                f32x4_mul(pos4(f32x4_neg(dif_r)), om_wg),
                            ),
                        ),
                    );
                    let vr = f32x4_add(soft_r, f32x4_mul(w_r, pos4(f32x4_sub(donor_r, soft_r))));

                    // Channel G donor from (softB, softR)
                    let dif_g = f32x4_sub(soft_b, soft_r);
                    let jk_g = f32x4_add(soft_b, soft_r);
                    let bias_g = f32x4_div(
                        f32x4_mul(k_047, f32x4_mul(dif_g, dif_g)),
                        f32x4_add(f32x4_mul(jk_g, jk_g), k_0001),
                    );
                    let donor_g = f32x4_sub(
                        f32x4_mul(
                            half_c,
                            f32x4_add(
                                f32x4_add(jk_g, f32x4_mul(w_b, pos4(f32x4_sub(soft_r, soft_b)))),
                                f32x4_mul(w_r, pos4(f32x4_sub(soft_b, soft_r))),
                            ),
                        ),
                        f32x4_mul(
                            bias_g,
                            f32x4_add(
                                f32x4_mul(pos4(dif_g), om_wr),
                                f32x4_mul(pos4(f32x4_neg(dif_g)), om_wb),
                            ),
                        ),
                    );
                    let vg = f32x4_add(soft_g, f32x4_mul(w_g, pos4(f32x4_sub(donor_g, soft_g))));

                    // Channel B donor from (softR, softG)
                    let dif_b = f32x4_sub(soft_r, soft_g);
                    let jk_b = f32x4_add(soft_r, soft_g);
                    let bias_b = f32x4_div(
                        f32x4_mul(k_047, f32x4_mul(dif_b, dif_b)),
                        f32x4_add(f32x4_mul(jk_b, jk_b), k_0001),
                    );
                    let donor_b = f32x4_sub(
                        f32x4_mul(
                            half_c,
                            f32x4_add(
                                f32x4_add(jk_b, f32x4_mul(w_r, pos4(f32x4_sub(soft_g, soft_r)))),
                                f32x4_mul(w_g, pos4(f32x4_sub(soft_r, soft_g))),
                            ),
                        ),
                        f32x4_mul(
                            bias_b,
                            f32x4_add(
                                f32x4_mul(pos4(dif_b), om_wg),
                                f32x4_mul(pos4(f32x4_neg(dif_b)), om_wr),
                            ),
                        ),
                    );
                    let vb = f32x4_add(soft_b, f32x4_mul(w_b, pos4(f32x4_sub(donor_b, soft_b))));
                    (vr, vg, vb)
                };

                // 3x3 cameraToDWG
                let dr = f32x4_add(f32x4_add(f32x4_mul(c00, vr), f32x4_mul(c01, vg)), f32x4_mul(c02, vb));
                let dg = f32x4_add(f32x4_add(f32x4_mul(c10, vr), f32x4_mul(c11, vg)), f32x4_mul(c12, vb));
                let db = f32x4_add(f32x4_add(f32x4_mul(c20, vr), f32x4_mul(c21, vg)), f32x4_mul(c22, vb));

                if valid_lanes == 4 {
                    let abs_r = v128_and(dr, abs_mask);
                    let abs_g = v128_and(dg, abs_mask);
                    let abs_b = v128_and(db, abs_mask);
                    let max_abs_b = u32x4_max(u32x4_max(abs_r, abs_g), abs_b);
                    if v128_any_true(u32x4_ge(max_abs_b, inf_bits)) {
                        *stats_ptr.add(S_ERROR_CODE) = ERR_NONFINITE_SCENE as u32;
                        return ERR_NONFINITE_SCENE;
                    }
                    if dst_half && v128_any_true(u32x4_gt(max_abs_b, half_max_bits)) {
                        let m0 = u32x4_extract_lane::<0>(max_abs_b).max(u32x4_extract_lane::<1>(max_abs_b));
                        let m1 = u32x4_extract_lane::<2>(max_abs_b).max(u32x4_extract_lane::<3>(max_abs_b));
                        *stats_ptr.add(S_ERROR_CODE) = ERR_HALF_RANGE_OVERFLOW as u32;
                        *stats_ptr.add(S_OVERFLOW_BITS) = m0.max(m1);
                        return ERR_HALF_RANGE_OVERFLOW;
                    }

                    let or_r = ordered4(dr);
                    let or_g = ordered4(dg);
                    let or_b = ordered4(db);
                    min_ord_v = u32x4_min(min_ord_v, u32x4_min(u32x4_min(or_r, or_g), or_b));
                    max_ord_v = u32x4_max(max_ord_v, u32x4_max(u32x4_max(or_r, or_g), or_b));

                    if count_extrema {
                        let nr = v128_and(u32x4_lt(or_r, neg_zero_ord), u32x4_splat(1));
                        let ng = v128_and(u32x4_lt(or_g, neg_zero_ord), u32x4_splat(1));
                        let nb = v128_and(u32x4_lt(or_b, neg_zero_ord), u32x4_splat(1));
                        neg_cnt_v = u32x4_add(neg_cnt_v, u32x4_add(u32x4_add(nr, ng), nb));

                        let ar = v128_and(u32x4_gt(or_r, one_ord), u32x4_splat(1));
                        let ag = v128_and(u32x4_gt(or_g, one_ord), u32x4_splat(1));
                        let ab_v = v128_and(u32x4_gt(or_b, one_ord), u32x4_splat(1));
                        over_cnt_v = u32x4_add(over_cnt_v, u32x4_add(u32x4_add(ar, ag), ab_v));
                    }

                    let cx0 = x - core_left;
                    if dst_half {
                        let hr = f32x4_to_half_rne(dr);
                        let hg = f32x4_to_half_rne(dg);
                        let hb = f32x4_to_half_rne(db);
                        if !out_swap && !flip_x {
                            let base_idx = (local_dy * core_w + cx0) * 3;
                            for lane in 0..4 {
                                let idx = base_idx + lane * 3;
                                *out_u16.add(idx) = hr[lane];
                                *out_u16.add(idx + 1) = hg[lane];
                                *out_u16.add(idx + 2) = hb[lane];
                            }
                        } else {
                            for lane in 0..4 {
                                let cx = cx0 + lane;
                                let dx_local = if flip_x { core_w - 1 - cx } else { cx };
                                let idx = if out_swap {
                                    (dx_local * slice_rows + local_dy) * 3
                                } else {
                                    (local_dy * core_w + dx_local) * 3
                                };
                                *out_u16.add(idx) = hr[lane];
                                *out_u16.add(idx + 1) = hg[lane];
                                *out_u16.add(idx + 2) = hb[lane];
                            }
                        }
                    } else {
                        let rr = [
                            f32x4_extract_lane::<0>(dr),
                            f32x4_extract_lane::<1>(dr),
                            f32x4_extract_lane::<2>(dr),
                            f32x4_extract_lane::<3>(dr),
                        ];
                        let gg = [
                            f32x4_extract_lane::<0>(dg),
                            f32x4_extract_lane::<1>(dg),
                            f32x4_extract_lane::<2>(dg),
                            f32x4_extract_lane::<3>(dg),
                        ];
                        let bb = [
                            f32x4_extract_lane::<0>(db),
                            f32x4_extract_lane::<1>(db),
                            f32x4_extract_lane::<2>(db),
                            f32x4_extract_lane::<3>(db),
                        ];
                        if !out_swap && !flip_x {
                            let base_idx = (local_dy * core_w + cx0) * 3;
                            for lane in 0..4 {
                                let idx = base_idx + lane * 3;
                                *out_f32.add(idx) = rr[lane];
                                *out_f32.add(idx + 1) = gg[lane];
                                *out_f32.add(idx + 2) = bb[lane];
                            }
                        } else {
                            for lane in 0..4 {
                                let cx = cx0 + lane;
                                let dx_local = if flip_x { core_w - 1 - cx } else { cx };
                                let idx = if out_swap {
                                    (dx_local * slice_rows + local_dy) * 3
                                } else {
                                    (local_dy * core_w + dx_local) * 3
                                };
                                *out_f32.add(idx) = rr[lane];
                                *out_f32.add(idx + 1) = gg[lane];
                                *out_f32.add(idx + 2) = bb[lane];
                            }
                        }
                    }
                } else {
                    // Partial tail: inspect ONLY lanes 0..valid_lanes!
                    let rr = [
                        f32x4_extract_lane::<0>(dr),
                        f32x4_extract_lane::<1>(dr),
                        f32x4_extract_lane::<2>(dr),
                        f32x4_extract_lane::<3>(dr),
                    ];
                    let gg = [
                        f32x4_extract_lane::<0>(dg),
                        f32x4_extract_lane::<1>(dg),
                        f32x4_extract_lane::<2>(dg),
                        f32x4_extract_lane::<3>(dg),
                    ];
                    let bb = [
                        f32x4_extract_lane::<0>(db),
                        f32x4_extract_lane::<1>(db),
                        f32x4_extract_lane::<2>(db),
                        f32x4_extract_lane::<3>(db),
                    ];
                    let cx0 = x - core_left;
                    for lane in 0..valid_lanes {
                        let rv = rr[lane];
                        let gv = gg[lane];
                        let bv = bb[lane];
                        let ar = rv.to_bits() & 0x7fff_ffff;
                        let ag = gv.to_bits() & 0x7fff_ffff;
                        let ab_b = bv.to_bits() & 0x7fff_ffff;
                        let max_ab = ar.max(ag).max(ab_b);
                        if max_ab >= 0x7f80_0000 {
                            *stats_ptr.add(S_ERROR_CODE) = ERR_NONFINITE_SCENE as u32;
                            return ERR_NONFINITE_SCENE;
                        }
                        if dst_half && max_ab > 0x477f_e000 {
                            *stats_ptr.add(S_ERROR_CODE) = ERR_HALF_RANGE_OVERFLOW as u32;
                            *stats_ptr.add(S_OVERFLOW_BITS) = max_ab;
                            return ERR_HALF_RANGE_OVERFLOW;
                        }
                        let ok_r = ordered_scalar(rv);
                        let ok_g = ordered_scalar(gv);
                        let ok_b = ordered_scalar(bv);
                        min_ord_s = min_ord_s.min(ok_r).min(ok_g).min(ok_b);
                        max_ord_s = max_ord_s.max(ok_r).max(ok_g).max(ok_b);
                        if count_extrema {
                            neg_cnt_s += (ok_r < 0x7fff_ffff) as u32
                                + (ok_g < 0x7fff_ffff) as u32
                                + (ok_b < 0x7fff_ffff) as u32;
                            over_cnt_s += (ok_r > 0xbf80_0000) as u32
                                + (ok_g > 0xbf80_0000) as u32
                                + (ok_b > 0xbf80_0000) as u32;
                        }
                        let cx = cx0 + lane;
                        let dx_local = if flip_x { core_w - 1 - cx } else { cx };
                        let idx = if out_swap {
                            (dx_local * slice_rows + local_dy) * 3
                        } else {
                            (local_dy * core_w + dx_local) * 3
                        };
                        if dst_half {
                            *out_u16.add(idx) = f32_to_half_rne_scalar(rv);
                            *out_u16.add(idx + 1) = f32_to_half_rne_scalar(gv);
                            *out_u16.add(idx + 2) = f32_to_half_rne_scalar(bv);
                        } else {
                            *out_f32.add(idx) = rv;
                            *out_f32.add(idx + 1) = gv;
                            *out_f32.add(idx + 2) = bv;
                        }
                    }
                }

                x += 4;
            }
        }

        // Reduce SIMD lane stats + scalar tail stats into stats_ptr
        let min_ord = min_ord_s
            .min(u32x4_extract_lane::<0>(min_ord_v))
            .min(u32x4_extract_lane::<1>(min_ord_v))
            .min(u32x4_extract_lane::<2>(min_ord_v))
            .min(u32x4_extract_lane::<3>(min_ord_v));
        let max_ord = max_ord_s
            .max(u32x4_extract_lane::<0>(max_ord_v))
            .max(u32x4_extract_lane::<1>(max_ord_v))
            .max(u32x4_extract_lane::<2>(max_ord_v))
            .max(u32x4_extract_lane::<3>(max_ord_v));
        let neg_cnt = neg_cnt_s
            .wrapping_add(u32x4_extract_lane::<0>(neg_cnt_v))
            .wrapping_add(u32x4_extract_lane::<1>(neg_cnt_v))
            .wrapping_add(u32x4_extract_lane::<2>(neg_cnt_v))
            .wrapping_add(u32x4_extract_lane::<3>(neg_cnt_v));
        let over_cnt = over_cnt_s
            .wrapping_add(u32x4_extract_lane::<0>(over_cnt_v))
            .wrapping_add(u32x4_extract_lane::<1>(over_cnt_v))
            .wrapping_add(u32x4_extract_lane::<2>(over_cnt_v))
            .wrapping_add(u32x4_extract_lane::<3>(over_cnt_v));

        *stats_ptr.add(S_MIN_ORD) = min_ord;
        *stats_ptr.add(S_MAX_ORD) = max_ord;
        *stats_ptr.add(S_NEGATIVE) = neg_cnt;
        *stats_ptr.add(S_ABOVE_ONE) = over_cnt;
        *stats_ptr.add(S_ERROR_CODE) = ERR_OK as u32;
        *stats_ptr.add(S_OVERFLOW_BITS) = 0;

        if fit_reduce {
            let rc = if swap {
                fit_reduce_portrait(
                    out_ptr,
                    dst_half,
                    core_w,
                    slice_rows,
                    fit_w,
                    fit_h,
                    fit_spans_x_ptr as *const FitSpan,
                    fit_spans_y_ptr as *const FitSpan,
                    fit_hrow_ptr as *mut f64,
                    fit_state_ptr as *mut u32,
                    fit_out_wide_ptr as *mut f32,
                    fit_out_comp_ptr as *mut f32,
                    fit_max_emit,
                )
            } else {
                fit_reduce_landscape(
                    out_ptr,
                    dst_half,
                    core_w,
                    slice_rows,
                    fit_w,
                    fit_h,
                    fit_spans_x_ptr as *const FitSpan,
                    fit_spans_y_ptr as *const FitSpan,
                    fit_hrow_ptr as *mut f64,
                    fit_wide_acc_ptr as *mut f64,
                    fit_comp_acc_ptr as *mut f64,
                    fit_state_ptr as *mut u32,
                    fit_out_wide_ptr as *mut f32,
                    fit_out_comp_ptr as *mut f32,
                    fit_max_emit,
                )
            };
            if rc != ERR_OK {
                *stats_ptr.add(S_ERROR_CODE) = rc as u32;
                return rc;
            }
        }

        ERR_OK
    }
}
