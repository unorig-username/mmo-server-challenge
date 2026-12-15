//! Per-viewer visibility (spec 6.4): near pass, phased far pass, leaves from the membership bitset.

use crate::grid::{axis, bounds, d2, Grid, GRID};
use crate::players::{Players, SLOTS_PER_WORKER};
use std::cell::RefCell;

const NEAR2: f32 = 50.0 * 50.0;
/// Players enter and leave view at 150 (CORE allows keeping them to 155).
const VIEW: f32 = 150.0;
/// The bots measure `(dx.powi(2) + dy.powi(2)).sqrt()` in f32, which rounds one ulp above 150 * 150 down
/// to 150.0, so `d2 <= VIEW2` is exactly their "within 150".
const VIEW2: f32 = (VIEW * VIEW).next_up();
/// Bits whose index is 0 mod 4; shifted by p it selects phase-p slots (slot % 4 == bit % 4).
const PHASE0: u64 = 0x1111_1111_1111_1111;

thread_local! {
    /// seen_p: members found in range this call; all zero between calls.
    static SEEN: RefCell<Vec<u64>> = const { RefCell::new(Vec::new()) };
}

/// One bitset row per viewer slot, one bit per subject slot. Rows are viewer-major, so each worker's
/// viewer rows form one contiguous chunk. A fresh slot's row must be zeroed (`clear_row`, or
/// `row.fill(0)` on a row taken from a worker chunk) before its first `view`.
pub struct Membership {
    words: usize,
    bits: Vec<u64>,
}

impl Membership {
    pub fn new(slots: usize) -> Self {
        let words = slots.div_ceil(64);
        Membership { words, bits: vec![0; words * slots] }
    }

    /// Call when the slot is (re)allocated, before its first `view`.
    pub fn clear_row(&mut self, viewer: usize) {
        self.row_mut(viewer).fill(0);
    }

    pub fn row_mut(&mut self, viewer: usize) -> &mut [u64] {
        &mut self.bits[viewer * self.words..(viewer + 1) * self.words]
    }

    /// Read before `worker_rows`: viewer v of worker w is
    /// `chunk[(v - w * SLOTS_PER_WORKER) * wpr..][..wpr]`.
    pub fn words_per_row(&self) -> usize {
        self.words
    }

    /// One disjoint chunk per worker holding the rows of its `SLOTS_PER_WORKER` viewer slots.
    pub fn worker_rows(&mut self, workers: usize) -> Vec<&mut [u64]> {
        let rows: Vec<&mut [u64]> = self.bits.chunks_mut(SLOTS_PER_WORKER * self.words).collect();
        assert_eq!(rows.len(), workers, "Membership::new(workers * SLOTS_PER_WORKER) expected");
        rows
    }
}

#[derive(Default)]
pub struct ViewOut {
    /// Slots that need INFO before their first record this tick.
    pub info: Vec<usize>,
    /// Grid indices of the STATE records (`Grid::recs`), near pass first.
    pub records: Vec<u32>,
    /// `records` as merged half-open runs of grid indices, and their count.
    pub spans: Vec<(u32, u32)>,
    pub nrec: usize,
    /// Slots of `leaves`, gathered before sorting.
    pub leave_slots: Vec<usize>,
    /// Ids of players leaving view.
    pub leaves: Vec<u32>,
}

/// Cells along one axis that can hold a point within `r` of `v`; the 0.01 pad keeps f32 rounding at
/// a cell edge from hiding a player the distance test would accept.
pub(crate) fn span(v: f32, r: f32) -> std::ops::RangeInclusive<usize> {
    axis(v - r - 0.01)..=axis(v + r + 0.01)
}

/// Spec 6.4 for one viewer at `tick`. `row` is this viewer's own membership row, the only state written.
pub fn view(tick: u32, viewer: usize, p: &Players, g: &Grid, row: &mut [u64], out: &mut ViewOut) {
    out.info.clear();
    out.records.clear();
    out.leaves.clear();
    let ph = (tick % 4) as usize;
    let (vx, vy) = (p.x[viewer], p.y[viewer]);
    SEEN.with_borrow_mut(|seen| {
        if seen.len() < row.len() {
            seen.resize(row.len(), 0);
        }
        // near pass: every phase within 50; a row of cells is one contiguous range
        for cy in span(vy, 50.0) {
            let xs = span(vx, 50.0);
            for i in g.run(cy * GRID + xs.start(), 0).start..g.run(cy * GRID + xs.end(), 3).end {
                let s = g.slot(i);
                let (x, y) = g.xy(i);
                let (dx, dy) = (x - vx, y - vy);
                if s == viewer || dx * dx + dy * dy > NEAR2 {
                    continue;
                }
                let (w, b) = (s / 64, 1u64 << (s % 64));
                if row[w] & b == 0 {
                    row[w] |= b;
                    out.info.push(s);
                }
                // marks phase-p members too: the far pass skips them, and unseen means LEAVE
                seen[w] |= b;
                out.records.push(i as u32);
            }
        }
        // far pass: phase p only, (50, 150]; the viewer is at 0 and skipped
        // shortcut: scans the whole square, corners too. Clipping rows to the circle's chord saved no net
        // time (corner rejects cost under 1 ns; the per-row chord math cost sparse viewers more; perf
        // findings A4), so retry it only if crowds get much denser.
        for cy in span(vy, VIEW) {
            for cx in span(vx, VIEW) {
                for i in g.run(cy * GRID + cx, ph) {
                    let (x, y) = g.xy(i);
                    let (dx, dy) = (x - vx, y - vy);
                    let d2 = dx * dx + dy * dy;
                    if d2 <= NEAR2 || d2 > VIEW2 {
                        continue;
                    }
                    let s = g.slot(i);
                    let (w, b) = (s / 64, 1u64 << (s % 64));
                    if row[w] & b == 0 {
                        row[w] |= b;
                        out.info.push(s);
                    }
                    seen[w] |= b;
                    out.records.push(i as u32);
                }
            }
        }
        // leaves: phase-p members not seen are beyond 150 or dead. Members and seen bits are only ever
        // slots below their worker block's high-water mark, so only those words are scanned (and cleared).
        let mask = PHASE0 << ph;
        for (k, &hi) in p.hi.iter().enumerate() {
            let lo = k * (SLOTS_PER_WORKER / 64);
            for w in lo..lo + hi.div_ceil(64) {
                let mut gone = row[w] & mask & !seen[w];
                seen[w] = 0;
                if gone != 0 {
                    row[w] &= !gone;
                    while gone != 0 {
                        out.leaves.push(p.id[w * 64 + gone.trailing_zeros() as usize]);
                        gone &= gone - 1;
                    }
                }
            }
        }
    });
    out.spans.clear();
    for &i in &out.records {
        match out.spans.last_mut() {
            Some(r) if r.1 == i => r.1 += 1,
            _ => out.spans.push((i, i + 1)),
        }
    }
    out.nrec = out.records.len();
}

/// Appends grid indices `a..b` to the records, merging with the last run.
#[inline(always)]
fn push(out: &mut ViewOut, a: usize, b: usize) {
    if a == b {
        return;
    }
    out.nrec += b - a;
    match out.spans.last_mut() {
        Some(r) if r.1 as usize == a => r.1 = b as u32,
        _ => out.spans.push((a as u32, b as u32)),
    }
}

/// Spec 6.4 for one viewer at `tick`, with no per-viewer state: the same records, INFO and LEAVE, in
/// the same order, as `vis_ref::view` with its membership rows. Membership just before the tick is
/// `Grid::was`; with nobody joining or jumping in the last 4 ticks it reduces to "within 150 four ticks
/// ago" for a phase-p subject and to "yes" for one within 50 now, so whole buckets are decided by their
/// boxes and only the rest test members one by one.
pub fn view2(tick: u32, v: usize, p: &Players, g: &Grid, out: &mut ViewOut) {
    use crate::grid::{NEAR2, VIEW2};
    out.info.clear();
    out.spans.clear();
    out.nrec = 0;
    out.leaves.clear();
    out.leave_slots.clear();
    let (t, ph) = (tick, (tick % 4) as usize);
    let (vx, vy) = (p.x[v], p.y[v]);
    let iv = g.at[v] as usize;
    // vfresh: v joined or jumped (or the epoch began) in the last 4 ticks, so every INFO takes `was`;
    // vjump: v jumped, so a member may be anywhere it was in view of v in the window
    let (vfresh, vjump) = (g.fresh(p, v, t), g.jumped(p, v, t));
    let (wx, wy) = if vfresh { (vx, vy) } else { g.h(t as i64 - 4, v) };
    let new_info = |out: &mut ViewOut, s: usize| {
        if !g.was(p, v, s, t) {
            out.info.push(s);
        }
    };

    // near pass: every phase within 50, in grid order; a row of cells is one contiguous range of buckets.
    // A pair near now with neither fresh was in view on the subject's last phase tick (within 92 then).
    let xs = span(vx, 50.0);
    for cy in span(vy, 50.0) {
        for k in (cy * GRID + xs.start()) * 4..(cy * GRID + xs.end()) * 4 + 4 {
            let (a, b) = (g.start[k] as usize, g.start[k + 1] as usize);
            if a == b {
                continue;
            }
            let m = &g.meta[k];
            let (lo, hi) = bounds(&m.cur, vx, vy);
            if lo > NEAR2 {
                continue;
            }
            let check = vfresh || m.fresh > 0;
            if hi <= NEAR2 {
                if (a..b).contains(&iv) {
                    push(out, a, iv);
                    push(out, iv + 1, b);
                } else {
                    push(out, a, b);
                }
                if check {
                    for i in (a..b).filter(|&i| i != iv) {
                        let s = g.slot(i);
                        if vfresh || g.fresh(p, s, t) {
                            new_info(out, s);
                        }
                    }
                }
                continue;
            }
            for i in a..b {
                if i != iv && d2(g.x[i], g.y[i], vx, vy) <= NEAR2 {
                    push(out, i, i + 1);
                    let s = g.slot(i);
                    if check && (vfresh || g.fresh(p, s, t)) {
                        new_info(out, s);
                    }
                }
            }
        }
    }

    // far pass: phase-p buckets in (50, 150] now, row-major. LEAVE comes from members in view 4 ticks
    // ago, now within 171 of where v was then, so the square covers that too (and, for a v that jumped,
    // everywhere it stood in the window).
    let (xs, ys) = (span(vx, VIEW), span(vy, VIEW));
    let (mut c0, mut c1, mut r0, mut r1) = (*xs.start(), *xs.end(), *ys.start(), *ys.end());
    let mut cover = |(x, y): (f32, f32)| {
        let (xs, ys) = (span(x, VIEW + 21.0), span(y, VIEW + 21.0));
        (c0, c1) = (c0.min(*xs.start()), c1.max(*xs.end()));
        (r0, r1) = (r0.min(*ys.start()), r1.max(*ys.end()));
    };
    if !vfresh {
        cover((wx, wy));
    } else if vjump {
        let lo = (p.joined[v].max(g.epoch) as i64).max(t as i64 - 4);
        (lo..t as i64).for_each(|u| cover(g.h(u, v)));
    }
    for cy in r0..=r1 {
        for cx in c0..=c1 {
            let k = (cy * GRID + cx) * 4 + ph;
            let (a, b) = (g.start[k] as usize, g.start[k + 1] as usize);
            if a == b {
                continue;
            }
            let m = &g.meta[k];
            let (clo, chi) = bounds(&m.cur, vx, vy);
            if chi <= NEAR2 {
                continue; // all near now: recorded above, and in view, so no LEAVE
            }
            if !vfresh {
                // a fresh (joined or jumped) member never leaves here: one that joined is within 81.5
                // now if it was in view, and a jumper's LEAVE comes from `Grid::jumped`
                let (olo, ohi) = bounds(&m.old, wx, wy);
                if clo > VIEW2 && (m.fresh as usize == b - a || olo > VIEW2) {
                    continue;
                }
                if m.fresh == 0 && clo > NEAR2 && chi <= VIEW2 && ohi <= VIEW2 {
                    push(out, a, b);
                    continue;
                }
                for i in a..b {
                    let d = d2(g.x[i], g.y[i], vx, vy);
                    let (now, rec) = (d <= VIEW2, d <= VIEW2 && d > NEAR2);
                    if rec {
                        push(out, i, i + 1);
                    }
                    let s = g.slot(i);
                    if m.fresh > 0 && g.fresh(p, s, t) {
                        if rec {
                            new_info(out, s);
                        }
                    } else {
                        let was = d2(g.ox[i], g.oy[i], wx, wy) <= VIEW2;
                        if rec && !was {
                            out.info.push(s);
                        } else if !now && was {
                            out.leave_slots.push(s);
                        }
                    }
                }
            } else {
                // a v that joined had everyone it knows within 50 since: all within 81.5 now, none leaving
                if clo > VIEW2 && !vjump {
                    continue;
                }
                for i in a..b {
                    let d = d2(g.x[i], g.y[i], vx, vy);
                    let s = g.slot(i);
                    if d <= VIEW2 && d > NEAR2 {
                        push(out, i, i + 1);
                        new_info(out, s);
                    } else if vjump && d > VIEW2 && !g.jumped(p, s, t) && g.was(p, v, s, t) {
                        out.leave_slots.push(s);
                    }
                }
            }
        }
    }

    // phase-p members that died or jumped in the last 4 ticks
    if vfresh {
        out.leave_slots.extend(g.retired.iter().map(|r| r.2 as usize).filter(|&s| g.was(p, v, s, t)));
    } else {
        let from = g.retired.partition_point(|r| r.0 < wy - 151.0);
        let band = g.retired[from..].iter().take_while(|r| r.0 <= wy + 151.0);
        out.leave_slots.extend(band.filter(|r| d2(r.1, r.0, wx, wy) <= VIEW2).map(|r| r.2 as usize));
    }
    out.leave_slots.extend(g.retired_fresh.iter().map(|&s| s as usize).filter(|&s| g.was(p, v, s, t)));
    let gone = |s: usize| s != v && !(d2(p.x[s], p.y[s], vx, vy) <= VIEW2) && g.was(p, v, s, t);
    out.leave_slots.extend(g.jumped.iter().map(|&s| s as usize).filter(|&s| gone(s)));
    out.leave_slots.sort_unstable();
    out.leaves.extend(out.leave_slots.iter().map(|&s| p.id[s]));
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::grid::CELL;
    use tide::rng::SplitMix64;

    /// Builds the grid, runs `view` and returns the recorded ids in output order.
    fn step(tick: u32, v: usize, p: &Players, g: &mut Grid, out: &mut ViewOut) -> Vec<u32> {
        g.build(p, tick);
        view2(tick, v, p, g, out);
        out.spans.iter().flat_map(|&(a, b)| a..b).map(|i| u32::from_le_bytes(g.recs()[i as usize][..4].try_into().unwrap())).collect()
    }

    #[test]
    fn self_never_recorded() {
        let mut p = Players::new(1);
        let (mut g, mut out) = (Grid::new(p.alive.len()), ViewOut::default());
        let mut v = 0;
        for id in 1..=8 {
            let s = p.alloc(0, id, 0).unwrap();
            (p.x[s], p.y[s]) = (500.0, 500.0);
            if id == 1 {
                v = s;
            }
        }
        for tick in 0..8 {
            let mut ids = step(tick, v, &p, &mut g, &mut out);
            ids.sort();
            assert_eq!(ids, (2..=8).collect::<Vec<u32>>(), "tick {tick}");
            assert!(!out.info.contains(&v) && out.leaves.is_empty(), "tick {tick}");
        }
    }

    /// CORE.md: records every tick within 50, enter within 150. We also leave at 150 (CORE allows
    /// keeping players to 155): a player exactly 150 away is in view, one 150.01 away is not.
    #[test]
    fn edges_50_150() {
        let mut p = Players::new(1);
        let (mut g, mut out) = (Grid::new(p.alive.len()), ViewOut::default());
        // ids 1..=4 land in slots 1, 2, 3, 0, so id 3 has phase 3 and id 2 (inside 50) has phase 2
        let [v, _, at150, _] = [(1, 1000.0), (2, 1050.0), (3, 1150.0), (4, 1150.01)].map(|(id, x)| {
            let s = p.alloc(0, id, 0).unwrap();
            (p.x[s], p.y[s]) = (x, 1000.0);
            s
        });
        for tick in 0..12 {
            match tick {
                4 => p.x[at150] = 1150.01,
                8 => p.x[at150] = 1150.0,
                _ => {}
            }
            let ids = step(tick, v, &p, &mut g, &mut out);
            assert_eq!(ids, if tick == 3 || tick == 11 { vec![2, 3] } else { vec![2] }, "records, tick {tick}");
            let info: Vec<u32> = out.info.iter().map(|&s| p.id[s]).collect();
            assert_eq!(info, match tick { 0 => vec![2], 3 | 11 => vec![3], _ => vec![] }, "info, tick {tick}");
            assert_eq!(out.leaves, if tick == 7 { vec![3] } else { vec![] }, "leaves, tick {tick}");
        }
    }

    /// The view edge is the bots' metric: `d2 <= VIEW2` is exactly `d2.sqrt() <= 150.0` in f32 (the bots
    /// take `(dx.powi(2) + dy.powi(2)).sqrt()`), so a pair the bots put at 150.0 is in view even when its
    /// squared distance rounds above 150 * 150.
    #[test]
    fn view_edge_is_the_bots_metric() {
        let mut d2 = 22_400f32;
        while d2 < 22_600.0 {
            assert_eq!(d2 <= VIEW2, d2.sqrt() <= 150.0, "squared distance {d2}");
            d2 = d2.next_up();
        }
        let mut p = Players::new(1);
        let (mut g, mut out) = (Grid::new(p.alive.len()), ViewOut::default());
        let [v, edge] = [(1, (1000.0, 1000.0)), (2, (1150.0, 1000.04))].map(|(id, xy)| {
            let s = p.alloc(0, id, 0).unwrap();
            (p.x[s], p.y[s]) = xy;
            s
        });
        let (dx, dy) = (p.x[v] - p.x[edge], p.y[v] - p.y[edge]);
        assert!(dx * dx + dy * dy > 150.0 * 150.0 && (dx.powi(2) + dy.powi(2)).sqrt() == 150.0);
        let ids: Vec<u32> = (0..4).flat_map(|t| step(t, v, &p, &mut g, &mut out)).collect();
        assert_eq!(ids, [2]);
    }

    /// Two members high in worker 1's block, above every other slot ever used there: one walks out past
    /// 150 and one dies on the same phase tick, and both get their LEAVE.
    #[test]
    fn leaves_reach_high_slots_of_a_later_block() {
        let mut p = Players::new(2);
        let n = p.alive.len();
        let (mut g, mut out) = (Grid::new(n), ViewOut::default());
        let v = p.alloc(0, 9001, 0).unwrap();
        (p.x[v], p.y[v]) = (5000.0, 5000.0);
        // id k lands in worker 1's local slot k; keep ids 4000 and 8000 (phase 0) and free the rest
        let slots: Vec<usize> = (0..=8000).map(|id| p.alloc(1, id, 0).unwrap()).collect();
        let (walker, dies) = (slots[4000], slots[8000]);
        assert_eq!(dies, SLOTS_PER_WORKER + 8000);
        slots.iter().filter(|&&s| s != walker && s != dies).for_each(|&s| p.free(s, 0));
        (p.x[walker], p.y[walker]) = (5100.0, 5000.0);
        (p.x[dies], p.y[dies]) = (5000.0, 5100.0);
        for tick in 0..8 {
            if tick == 4 {
                p.x[walker] = 5200.0;
                p.free(dies, tick);
            }
            step(tick, v, &p, &mut g, &mut out);
            assert_eq!(out.info, if tick == 0 { vec![walker, dies] } else { vec![] }, "info, tick {tick}");
            assert_eq!(out.leaves, if tick == 4 { vec![4000, 8000] } else { vec![] }, "leaves, tick {tick}");
        }
    }

    /// The cell scan drops no candidate. Viewers sit on and near cell edges and the world edges; players
    /// sit where the 50 and 150 circles cross cell edges, one f32 step either side. `view` must record
    /// exactly what testing every grid member records, in grid order. Any change to which cells the
    /// passes scan (such as a chord clip) must keep this passing.
    #[test]
    fn cell_scan_matches_a_full_scan() {
        let mut rng = SplitMix64(0xC40D);
        let mut p = Players::new(2);
        let mut id = 0u32;
        let mut add = |p: &mut Players, x: f32, y: f32| {
            id += 1;
            let s = p.alloc((id as usize / 4) % 2, id, 0).unwrap();
            (p.x[s], p.y[s]) = (x.clamp(0.0, 10_000.0), y.clamp(0.0, 10_000.0));
            s
        };
        let mut coord = || {
            let k = [0, 1, 2, 100, 101, 102, 198, 199, 200][rng.below(9) as usize] as f32;
            (k * CELL + [0.0, 0.004, -0.004, 0.02, -0.02, 12.5, 25.0, 49.99][rng.below(8) as usize]).clamp(0.0, 10_000.0)
        };
        let mut viewers = Vec::new();
        for _ in 0..32 {
            let (vx, vy) = (coord(), coord());
            viewers.push(add(&mut p, vx, vy));
            let (vx, vy) = (vx as f64, vy as f64);
            for r in [50.0, 150.0] {
                let mut on = vec![(vx - r, vy), (vx + r, vy), (vx, vy - r), (vx, vy + r)];
                for e in (0..=200).map(|k| k as f64 * 50.0) {
                    if (e - vx).abs() < r {
                        let h = (r * r - (e - vx).powi(2)).sqrt();
                        on.extend([(e, vy - h), (e, vy + h)]);
                    }
                    if (e - vy).abs() < r {
                        let h = (r * r - (e - vy).powi(2)).sqrt();
                        on.extend([(vx - h, e), (vx + h, e)]);
                    }
                }
                for (x, y) in on.into_iter().map(|(x, y)| (x as f32, y as f32)) {
                    for x in [x.next_down(), x, x.next_up()] {
                        for y in [y.next_down(), y, y.next_up()] {
                            add(&mut p, x, y);
                        }
                    }
                }
            }
        }
        let (mut g, mut out) = (Grid::new(p.alive.len()), ViewOut::default());
        // ticks 0-3 take the paths for a viewer that just joined, 4-7 the box paths
        for tick in 0..8 {
            g.build(&p, tick);
            let all = g.run(GRID * GRID - 1, 3).end;
            for &v in &viewers {
                view2(tick, v, &p, &g, &mut out);
                let d2 = |i: usize| {
                    let (x, y) = g.xy(i);
                    let (dx, dy) = (x - p.x[v], y - p.y[v]);
                    dx * dx + dy * dy
                };
                let near = (0..all).filter(|&i| g.slot(i) != v && d2(i) <= NEAR2);
                let far = (0..all).filter(|&i| g.slot(i) % 4 == tick as usize % 4 && d2(i) > NEAR2 && d2(i) <= VIEW2);
                let want: Vec<u32> = near.chain(far).map(|i| i as u32).collect();
                let got: Vec<u32> = out.spans.iter().flat_map(|&(a, b)| a..b).collect();
                assert_eq!(got, want, "viewer at ({}, {}), tick {tick}", p.x[v], p.y[v]);
            }
        }
    }
}
