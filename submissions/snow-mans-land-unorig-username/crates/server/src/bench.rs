//! Offline send-phase harness for `examples/sendbench.rs`: the production join (`tick::apply`), grid
//! build and per-worker send phase (`tick::send`: vis, packer, net) on a crowd the caller moves. Clients
//! ack everything sent at once, and datagrams go to one local UDP sink nobody reads, or nowhere when
//! `send` is off (`SendBatch::dry`).

use crate::net::bind_ports;
use crate::players::{Players, SLOTS_PER_WORKER};
use crate::server::{Msg, Net, Session, St};
use crate::stats::Stats;
use crate::tick::{self, Game, SendScratch};
use crate::vis::Membership;
use std::io;
use std::net::UdpSocket;
use std::sync::atomic::Ordering::Relaxed;
use tide::rng::SplitMix64;

pub use crate::stats::SendSplit;

/// Ports the server binds; worker w owns 2w and 2w + 1.
const PORTS: u32 = 16;

pub struct Bench {
    g: Game,
    sess: Vec<Vec<Session>>,
    nets: Vec<Net>,
    members: Membership,
    scratch: Vec<SendScratch>,
    stats: Stats,
    _sink: UdpSocket,
}

/// One worker's send phase of a tick; `errs` counts `sendmmsg` EAGAIN and other errors.
pub struct WorkerTick {
    pub split: SendSplit,
    pub dgrams: u64,
    pub bytes: u64,
    pub errs: u64,
}

impl Bench {
    /// `n` players joined on tick 0 through phase 2, each from a uniformly random port of the 16 as the bots
    /// connect, so the worker slot blocks fill the way the server fills them. Spawn positions are the
    /// server's; move players with `players` before the first `tick`.
    pub fn new(n: usize, workers: usize, send: bool, seed: u64) -> io::Result<Bench> {
        let sink = UdpSocket::bind("127.0.0.1:0")?;
        let to = sink.local_addr()?;
        let mut rng = SplitMix64(seed);
        let mut sess: Vec<Vec<Session>> = (0..workers).map(|_| Vec::new()).collect();
        for k in 0..n {
            let port = rng.below(PORTS) as usize;
            let mut s = Session::new(St::Open, k as u32, to, port % 2, 0, 0);
            s.inbox.push(Msg::Hello(format!("Snow{}", k % 1000).into_bytes()));
            sess[port / 2 % workers].push(s);
        }
        let (mut g, stats) = (Game::new(Players::new(workers), seed, seed, tide::map::TerrainMap::open()), Stats::default());
        tick::apply(&mut g, &mut sess.iter_mut().collect::<Vec<_>>(), 0, &stats);
        let mut nets = Vec::new();
        for _ in 0..workers {
            let mut socks = bind_ports(to.ip(), 0, 1)?;
            socks.extend(bind_ports(to.ip(), 0, 1)?);
            let mut net = Net::new(socks);
            net.batches.iter_mut().for_each(|b| b.dry = !send);
            nets.push(net);
        }
        let (mut members, scratch) = (Membership::new(workers * SLOTS_PER_WORKER), (0..workers).map(|_| SendScratch::default()).collect());
        small_pages(&mut members, workers);
        Ok(Bench { g, sess, nets, members, scratch, stats, _sink: sink })
    }

    pub fn players(&mut self) -> &mut Players {
        &mut self.g.players
    }

    /// The grid from the current positions, then each worker's send phase in turn, after its clients ack
    /// everything sent so far.
    pub fn tick(&mut self, tick: u32) -> Vec<WorkerTick> {
        self.g.grid.build(&self.g.players, tick);
        let wpr = self.members.words_per_row();
        let mut out = Vec::new();
        for (w, rows) in self.members.worker_rows(self.sess.len()).into_iter().enumerate() {
            for s in &mut self.sess[w] {
                s.out.on_ack(s.max_sent + 1);
            }
            let split = tick::send(&mut self.nets[w], &self.g, &mut self.sess[w], rows, wpr, w, tick, &mut self.scratch[w], &self.stats);
            let st = &self.stats;
            let errs = st.eagain.swap(0, Relaxed) + st.other_err.swap(0, Relaxed);
            out.push(WorkerTick { split, dgrams: st.tx_pkts.swap(0, Relaxed), bytes: st.tx_bytes.swap(0, Relaxed), errs });
        }
        out
    }
}

/// Keeps the membership rows out of transparent huge pages. On the Docker Desktop dev VM, rows in huge
/// pages make `view` about 1.7x slower, and which rows get them depends on the VM's free memory when they
/// first fault, so timings swung between runs. Small pages are also what a host with THP in `madvise`
/// mode gives the server, which never asks for huge pages.
fn small_pages(m: &mut Membership, workers: usize) {
    let rows = m.worker_rows(workers);
    let (start, end) = (rows[0].as_ptr() as usize, rows[workers - 1].as_ptr_range().end as usize);
    // SAFETY: sysconf has no memory effects; madvise covers whole pages inside the rows' own allocation
    // and only changes how they are backed, not their contents.
    unsafe {
        let page = libc::sysconf(libc::_SC_PAGESIZE) as usize;
        let a = start.next_multiple_of(page);
        libc::madvise(a as *mut libc::c_void, (end - a) / page * page, libc::MADV_NOHUGEPAGE);
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use std::alloc::{GlobalAlloc, Layout, System};
    use std::cell::Cell;

    thread_local! {
        /// Heap allocations and reallocations on this thread while counting; `None` when not counting.
        static ALLOCS: Cell<Option<u64>> = const { Cell::new(None) };
        /// Bytes asked for on this thread, always counted (the fuzz tests bound them).
        static BYTES: Cell<usize> = const { Cell::new(0) };
    }

    struct Counting;

    fn count(bytes: usize) {
        let _ = ALLOCS.try_with(|c| c.set(c.get().map(|n| n + 1)));
        let _ = BYTES.try_with(|c| c.set(c.get() + bytes));
    }

    /// Bytes this thread has asked the allocator for so far.
    pub(crate) fn allocated() -> usize {
        BYTES.with(Cell::get)
    }

    // SAFETY: forwards every call to the system allocator unchanged; counting only touches a thread-local Cell.
    unsafe impl GlobalAlloc for Counting {
        unsafe fn alloc(&self, l: Layout) -> *mut u8 {
            count(l.size());
            System.alloc(l)
        }
        unsafe fn dealloc(&self, p: *mut u8, l: Layout) {
            System.dealloc(p, l)
        }
        unsafe fn realloc(&self, p: *mut u8, l: Layout, size: usize) -> *mut u8 {
            count(size);
            System.realloc(p, l, size)
        }
    }

    #[global_allocator]
    static COUNTING: Counting = Counting;

    /// Once every buffer has grown to its working size, a send phase allocates nothing. A crowd stands still
    /// within 110 of each other; ticks 400..800 repeat every push cadence of 0..400 (MINIMAP is the longest).
    #[test]
    fn warm_send_phase_allocates_nothing() {
        let mut b = Bench::new(100, 2, true, 5).unwrap();
        let p = b.players();
        for s in (0..p.alive.len()).filter(|&s| p.alive[s]) {
            (p.x[s], p.y[s]) = (5000.0 + (s % 10) as f32 * 11.0, 5000.0 + (s / 10 % 10) as f32 * 11.0);
        }
        (0..400).for_each(|t| drop(b.tick(t)));
        let mut n = 0;
        for t in 400..800 {
            // Bench::tick, counting only inside tick::send
            b.g.grid.build(&b.g.players, t);
            let wpr = b.members.words_per_row();
            for (w, rows) in b.members.worker_rows(2).into_iter().enumerate() {
                b.sess[w].iter_mut().for_each(|s| s.out.on_ack(s.max_sent + 1));
                ALLOCS.set(Some(0));
                tick::send(&mut b.nets[w], &b.g, &mut b.sess[w], rows, wpr, w, t, &mut b.scratch[w], &b.stats);
                n += ALLOCS.take().unwrap();
            }
        }
        assert_eq!(n, 0, "allocations in 400 warm ticks of 100 clients");
    }

    /// 400 players within 135 units of each other: each sees the other 399, those within 50 every tick
    /// and the rest a quarter at a time; the sink and dry runs build the same datagrams.
    #[test]
    fn sink_and_dry_runs_match() {
        let run = |send: bool| {
            let mut b = Bench::new(400, 2, send, 7).unwrap();
            let p = b.players();
            for s in (0..p.alive.len()).filter(|&s| p.alive[s]) {
                (p.x[s], p.y[s]) = (5000.0 + (s % 20) as f32 * 5.0, 5000.0 + (s / 20 % 20) as f32 * 5.0);
            }
            (0..8).map(|t| b.tick(t).iter().map(|w| (w.split.records, w.dgrams, w.bytes, w.errs)).collect::<Vec<_>>()).collect::<Vec<_>>()
        };
        let (sink, dry) = (run(true), run(false));
        assert_eq!(sink, dry);
        let recs: u64 = sink[7].iter().map(|w| w.0).sum();
        assert!(recs > 400 * 399 / 4 && recs <= 400 * 399, "{recs}");
        assert!(sink[7].iter().all(|w| w.1 > 0 && w.2 > 0 && w.3 == 0));
    }

    /// Every message `send` queues for a fixed scene, in queue order per socket, against the GSO message
    /// count, byte count and FNV-1a hash captured from the build that copied each record three times
    /// (cda107e), then recaptured when view began leaving at 150 instead of 155 (more LEAVE and INFO
    /// for the walkers), and again when every join bundle gained a RESUME_TOKEN (the only change: with
    /// it switched off the merged build matches the old hash; the random token bytes are zeroed). The scene has joins, near and phased far records, multi-segment clients, leaves
    /// and re-entries, extension pushes (a MINIMAP on tick 1300) and a hotspot tick.
    #[test]
    fn fixed_scene_bytes_unchanged() {
        let mut b = Bench::new(300, 2, false, 11).unwrap();
        b.nets.iter_mut().flat_map(|n| &mut n.batches).for_each(|t| t.tap = Some(Vec::new()));
        let mut counted = (0, 0);
        for t in (0..12).chain([1200, 1201, 1300]) {
            let p = b.players();
            for s in (0..p.alive.len()).filter(|&s| p.alive[s]) {
                // every 7th player steps 200 east on ticks 5-8 (leaves), then comes back (re-entries)
                let away = if s % 7 == 0 && (5..9).contains(&t) { 200.0 } else { 0.0 };
                (p.x[s], p.y[s]) = (5000.0 + (s % 20) as f32 * 9.5 + (s % 3) as f32 * 0.37 + away, 5000.0 + (s / 20 % 15) as f32 * 9.5 + t as f32 * 0.25);
            }
            for w in b.tick(t) {
                counted = (counted.0 + w.dgrams, counted.1 + w.bytes);
            }
        }
        let (mut msgs, mut dgrams, mut bytes, mut multi, mut h) = (0, 0, 0, 0, 0xcbf2_9ce4_8422_2325u64);
        // resume tokens are keyed from OS randomness: zero each one's 8 bytes before hashing
        let toks: Vec<[u8; 8]> = (0..b.g.players.alive.len()).map(|s| b.g.tokens.of(s)).filter(|&t| t != 0).map(u64::to_le_bytes).collect();
        for (_, mut m, segs) in b.nets.iter_mut().flat_map(|n| &mut n.batches).flat_map(|t| t.tap.take().unwrap()) {
            for i in 0..m.len().saturating_sub(7) {
                if toks.iter().any(|t| m[i..i + 8] == *t) {
                    m[i..i + 8].fill(0);
                }
            }
            (msgs, dgrams, bytes, multi) = (msgs + 1, dgrams + segs as u64, bytes + m.len(), multi + (segs > 1) as usize);
            for &x in segs.to_le_bytes().iter().chain(&(m.len() as u32).to_le_bytes()).chain(&m) {
                h = (h ^ x as u64).wrapping_mul(0x100_0000_01b3);
            }
        }
        assert!(multi > 0, "some clients need more than one segment");
        assert_eq!((msgs, bytes, h), (4500, 9_491_688, 0xf8fe_ad59_1a31_3bf2));
        assert_eq!(counted, (dgrams, bytes as u64), "tx_pkts and tx_bytes count every queued datagram and byte");
    }
}
