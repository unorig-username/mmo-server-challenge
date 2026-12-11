pub mod actions;
pub mod ext;
pub mod game;
pub mod names;
pub mod players;
pub mod spawn;
pub mod handshake;
pub mod packer;
pub mod reliable;
pub mod wire;
pub mod grid;
pub mod vis;
pub mod net;
mod server;
mod stats;
mod tick;
use std::net::IpAddr;
use tide::map::TerrainMap;

pub struct Config {
    pub bind: IpAddr,
    pub port: u16,
    pub seed: u64,
    pub workers: usize,
    /// Test hook: the first tick's number (always 0 in the real server).
    #[doc(hidden)]
    pub start_tick: u32,
    /// The terrain map (`load_terrain`); the hotspot path depends on it.
    pub map: TerrainMap,
}

/// The map at `path` (--terrain), which must exist and be valid; with no path, terrain.txt in the working
/// directory (run.sh runs from the entry folder) if there is one, else the open map. Logs which one.
pub fn load_terrain(path: Option<&str>) -> Result<TerrainMap, String> {
    let path = match path {
        Some(p) => p,
        None if std::path::Path::new("terrain.txt").exists() => "terrain.txt",
        None => {
            eprintln!("terrain: no terrain.txt, open map");
            return Ok(TerrainMap::open());
        }
    };
    let m = TerrainMap::load(path)?;
    let s = m.validate().map_err(|e| format!("{path}: invalid map: {}", e.join("; ")))?;
    eprintln!("terrain: {path} ({} layers, free {:X}, hotspot {:X}, {} hotspot cells)", s.layers, m.free, m.hot, (0..s.cells).filter(|&i| m.is_hot(i)).count());
    Ok(m)
}

/// Blocks running the server on `port..port + 16`; returns early only if a port can't be bound.
pub fn run(cfg: Config) -> std::io::Result<()> {
    server::run(cfg)
}
