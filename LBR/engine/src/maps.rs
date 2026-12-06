//! Board layouts shared with LBR/vueLBR/src/js/LBRreference.js.
//!
//! Row 0 is the top. `x` is river, `t` is a starting temple holding a treasure.
//! Every board keeps the 16-column storage stride; width and height are the
//! playable corner of it.

pub const ROWS: usize = 11;
pub const COLS: usize = 16;
pub const CELLS: usize = ROWS * COLS;

pub const START_TILES: [u8; 4] = [57, 36, 30, 30]; // R, B, G, K

struct MapDef {
    name: &'static str,
    width: usize,
    height: usize,
    rows: &'static [&'static str],
}

const MAPS: [MapDef; 4] = [
    MapDef {
        name: "default",
        width: 16,
        height: 11,
        rows: &[
            "....xxxxx.t.x...",
            ".t..x.......x..t",
            "...xxt......xx..",
            "xxxx.........xxx",
            ".............txx",
            "..............x.",
            "xxxx.....t..xxx.",
            ".t.xxxxx....x...",
            ".......xxxxxx.t.",
            "......t.........",
            "..........t.....",
        ],
    },
    MapDef {
        name: "twin-bends",
        width: 14,
        height: 11,
        rows: &[
            "..t..x.xx..t....",
            ".....xx.x.......",
            "......xxx.......",
            "....txx......t..",
            ".....xx.........",
            ".t.....t........",
            "..........xxxx..",
            "..........x.....",
            "..........x..t..",
            "....t.....x.....",
            "........t.x.....",
        ],
    },
    MapDef {
        name: "long-bend",
        width: 15,
        height: 8,
        rows: &[
            "....xt..........",
            ".t..x......t....",
            "....xx..........",
            ".....xx.......t.",
            "......xx........",
            ".......x..t.....",
            "t......xxxxxx...",
            "....t..xx...xt..",
        ],
    },
    MapDef {
        name: "the-fork",
        width: 13,
        height: 10,
        rows: &[
            "..t.x..xxx......",
            "....xx...x..t...",
            ".....x...x......",
            "t....x...x......",
            ".....x.t.x......",
            ".....x.xxx......",
            "....txxxx...t...",
            ".....x.x........",
            "t....x.x........",
            ".....x.xx.t.....",
        ],
    },
];

pub struct Map {
    pub name: String,
    pub width: usize,
    pub height: usize,
    pub river: Vec<bool>,
    pub temples: Vec<bool>,
    pub temple_count: usize,
}

pub fn get_map(name: &str) -> Map {
    let def = MAPS.iter().find(|m| m.name == name).unwrap_or(&MAPS[0]);
    let mut river = vec![false; CELLS];
    let mut temples = vec![false; CELLS];
    let mut temple_count = 0;
    for row in 0..def.height {
        for col in 0..def.width {
            let cell = def.rows[row].as_bytes()[col];
            let index = row * COLS + col;
            river[index] = cell == b'x';
            temples[index] = cell == b't';
            if cell == b't' {
                temple_count += 1;
            }
        }
    }
    Map {
        name: def.name.to_string(),
        width: def.width,
        height: def.height,
        river,
        temples,
        temple_count,
    }
}

pub fn row_of(index: usize) -> usize {
    index / COLS
}

pub fn col_of(index: usize) -> usize {
    index % COLS
}

pub fn neighbours(index: usize) -> Vec<usize> {
    let row = row_of(index);
    let col = col_of(index);
    let mut out = Vec::with_capacity(4);
    if row > 0 {
        out.push(index - COLS);
    }
    if row < ROWS - 1 {
        out.push(index + COLS);
    }
    if col > 0 {
        out.push(index - 1);
    }
    if col < COLS - 1 {
        out.push(index + 1);
    }
    out
}

pub fn edge_distance(index: usize, map: &Map) -> usize {
    let row = row_of(index);
    let col = col_of(index);
    [row, map.height - 1 - row, col, map.width - 1 - col]
        .into_iter()
        .min()
        .unwrap_or(0)
}
