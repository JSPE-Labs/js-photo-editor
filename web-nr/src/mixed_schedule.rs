//! Disjoint up1/b3 output cores, grouped by actual halo-window shape.
//! The 2x2 stride2 transpose convolution has no cross-low-pixel overlap.
use std::collections::BTreeMap;
#[derive(Clone, Copy, Debug)]
pub struct Window {
    pub y: usize,
    pub left: usize,
    pub end: usize,
    pub right: usize,
    pub top: usize,
    pub first: usize,
    pub bottom: usize,
    pub edge: usize,
}
pub fn windows(h: usize, w: usize) -> Vec<Window> {
    let mut grouped: BTreeMap<(usize, usize), Vec<Window>> = BTreeMap::new();
    for y in (0..h).step_by(64) {
        for left in (0..w).step_by(64) {
            let end = (y + 64).min(h);
            let right = (left + 64).min(w);
            let bottom = (end + 24).min(h);
            let edge = (right + 24).min(w);
            let top = y.saturating_sub(24).min(bottom.saturating_sub(32));
            let first = left.saturating_sub(24).min(edge.saturating_sub(32));
            grouped
                .entry((bottom - top, edge - first))
                .or_default()
                .push(Window {
                    y,
                    left,
                    end,
                    right,
                    top,
                    first,
                    bottom,
                    edge,
                });
        }
    }
    grouped.into_values().flatten().collect()
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn coverage_alignment_and_halo() {
        for (h, w) in [
            (2, 2),
            (16, 18),
            (64, 64),
            (128, 128),
            (256, 256),
            (130, 254),
        ] {
            let mut coverage = vec![0; h * w];
            let mut shape = (0, 0);
            for p in windows(h, w) {
                assert!(
                    p.top <= p.y && p.first <= p.left && p.bottom >= p.end && p.edge >= p.right
                );
                assert!(p.top == 0 || p.y - p.top >= 24);
                assert!(p.first == 0 || p.left - p.first >= 24);
                assert!(p.bottom == h || p.bottom - p.end >= 24);
                assert!(p.edge == w || p.edge - p.right >= 24);
                assert!(p.top / 2 * 2 <= p.top && p.bottom.div_ceil(2) * 2 >= p.bottom);
                let next = (p.bottom - p.top, p.edge - p.first);
                assert!(next >= shape);
                shape = next;
                for y in p.y..p.end {
                    for x in p.left..p.right {
                        coverage[y * w + x] += 1;
                    }
                }
            }
            assert!(coverage.iter().all(|n| *n == 1));
        }
    }
    #[test]
    fn empty_shape_has_no_jobs() {
        assert!(windows(0, 4).is_empty());
        assert!(windows(4, 0).is_empty());
    }
}
