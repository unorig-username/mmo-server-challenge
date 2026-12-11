//! The shipped map, terrain.txt (dev/gen_terrain.py): valid, and nine 7 x 7-cell pads of '3' on '1'.

use snow_mans_land_server::load_terrain;
use tide::map::TerrainMap;

const MAP: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../../terrain.txt");

#[test]
fn rooftop_pads() {
    let m = TerrainMap::load(MAP).unwrap();
    let s = m.validate().unwrap_or_else(|e| panic!("invalid map: {e:?}"));
    assert_eq!((s.layers, s.blocked, m.free, m.hot), (2, 0, 0x3, 0x2));
    // pads centred (to half a cell) on 2000, 5000 and 8000: x in [1925, 2100), [4925, 5100), [7925, 8100)
    let pad = |i: usize| [77..=83, 197..=203, 317..=323].iter().any(|p| p.contains(&i));
    for r in 0..400 {
        for c in 0..400 {
            assert_eq!(m.mask(r * 400 + c), if pad(c) && pad(r) { 3 } else { 1 }, "cell ({c}, {r})");
        }
    }
    assert_eq!(m.cells.iter().filter(|&&d| d == 3).count(), 9 * 49);
    assert!(m.hot_at(2000.0, 5000.0) && m.hot_at(8099.9, 7925.0) && !m.hot_at(1924.9, 2000.0) && !m.hot_at(5000.0, 5100.0));
}

#[test]
fn server_loader() {
    let shipped = TerrainMap::load(MAP).unwrap();
    assert_eq!(load_terrain(Some(MAP), "no-such-terrain.txt").unwrap(), shipped);
    assert!(load_terrain(Some("no-such-terrain.txt"), MAP).is_err(), "a named map must exist");
    // no flag: the default if it exists (run.sh: terrain.txt in the entry folder), else the open map
    assert_eq!(load_terrain(None, MAP).unwrap(), shipped);
    assert!(load_terrain(None, "no-such-terrain.txt").unwrap().open);
    let bad = std::env::temp_dir().join(format!("sml-bad-terrain-{}.txt", std::process::id()));
    std::fs::write(&bad, TerrainMap::open().to_text().replace('1', "0")).unwrap();
    let e = load_terrain(Some(bad.to_str().unwrap()), "").unwrap_err();
    std::fs::remove_file(&bad).unwrap();
    assert!(e.contains("invalid map"), "{e}");
    // valid, but its water cells refuse layer 0, which the server's spawns and layer-0 steps assume
    let tidepool = concat!(env!("CARGO_MANIFEST_DIR"), "/../../data/tidepool_terrain.txt");
    TerrainMap::load(tidepool).unwrap().validate().unwrap();
    assert!(load_terrain(Some(tidepool), "").unwrap_err().contains("layer 0 in every cell"));
}
