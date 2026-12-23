//! Static game data. The three JSON files in `data/` are the single source for
//! cards, regions, orders and event tiles; the small tables below are read
//! from the board and dial images (see README "Data TODOs").

use serde::Deserialize;
use std::sync::OnceLock;

pub const REGIONS: usize = 8;
pub const ORDERS: usize = 17;
pub const PUNJAB: u8 = 0;
pub const DELHI: u8 = 1;
pub const BENGAL: u8 = 2;
pub const BOMBAY: u8 = 3;
pub const MARATHA: u8 = 4;
pub const HYDERABAD: u8 = 5;
pub const MYSORE: u8 = 6;
pub const MADRAS: u8 = 7;
/// Presidency index (Bombay, Madras, Bengal) -> its home region.
pub const PRES_REGION: [u8; 3] = [BOMBAY, MADRAS, BENGAL];
pub const PRES_NAMES: [&str; 3] = ["Bombay", "Madras", "Bengal"];
/// Sea zones: 0 West Indian, 1 South Indian, 2 East Indian, 3 Superintendent in China.
pub const ZONES: usize = 4;
pub const CHINA: u8 = 3;

/// Prize boxes: (cost, upkeep, windows, victory points).
// Slot 1 prints only its cost: no upkeep, windows or VP diamond.
pub const PRIZES: [(u32, u32, u32, i32); 5] = [
    (2, 0, 0, 0),
    (4, 1, 1, 2),
    (8, 2, 2, 4),
    (14, 3, 3, 8),
    (20, 4, 4, 12),
];

/// Company Standing expectations by track index (index 0 is failure).
pub const EXPECT: [u32; 8] = [0, 4, 6, 8, 10, 12, 14, 16];
/// Standing / Debt spaces with a lined background and with a star.
pub const STANDING_LINED: [bool; 8] = [false, true, true, true, false, false, false, false];
pub const STANDING_STAR: [bool; 8] = [false, true, false, false, false, false, false, false];
pub const DEBT_LINED: [bool; 9] = [false, false, false, false, false, true, true, true, true];
pub const DEBT_STAR: [bool; 9] = [false, false, false, false, false, false, false, false, true];
pub const DEBT_MAX: u8 = 8;
/// Stock Exchange prices, leftmost slot first. The rightmost piece joins the Court first.
pub const EXCHANGE: [u32; 5] = [2, 3, 3, 4, 5];

/// Power track tokens and positions. Positions: 0 top (2), 1 middle (1), 2 and 3 bottom (0).
pub const POWER_AT: [i32; 4] = [2, 1, 0, 0];
pub const TOK_SOCIAL: usize = 0;
pub const TOK_SHARES: usize = 1;
pub const TOK_SHIPPING: usize = 2;
pub const TOK_MANUF: usize = 3;
pub const POWER_EDGES: [(usize, usize); 3] = [(0, 1), (1, 2), (1, 3)];

/// Policy dial, clockwise from the "tax heart" space: (consequence, target, window tax).
/// Consequence 0 tax, 1 bonus, 2 power. Target is a power token (see TOK_*).
pub const DIAL: [(u8, usize, bool); 14] = [
    (0, TOK_SHARES, false),
    (2, TOK_SHIPPING, false),
    (0, TOK_SOCIAL, true),
    (2, TOK_SHARES, false),
    (1, TOK_MANUF, false),
    (2, TOK_SHIPPING, false), // 1758 start
    (2, TOK_SOCIAL, false),
    (0, TOK_SHIPPING, true),
    (1, TOK_SHARES, false),
    (0, TOK_MANUF, false), // 1813 start
    (1, TOK_MANUF, false),
    (0, TOK_SOCIAL, true),
    (0, TOK_SHIPPING, false),
    (2, TOK_MANUF, false), // 1710 start
];
pub const DIAL_START: [usize; 3] = [13, 5, 9]; // 1710, 1758, 1813

/// Per-region order ids from north to south ("northernmost open order"), read from the board.
pub const NORTH: [&[&str]; REGIONS] = [
    &["PUN-1"],
    &["DEL-A", "DEL-C", "DEL-B"],
    &["BEN-A", "BEN-B"],
    &["BOM-A", "BOM-B", "BOM-H"],
    &["MAR-A", "MAR-B", "MAR-C"],
    &["HYD-1"],
    &["MYS-A", "MYS-B"],
    &["MAD-H", "MAD-A"],
];

/// Elephant border marks printed in each region, by shape (0 circle, 1 triangle, 2 square):
/// the neighbour whose border carries the mark (DATA_AUDIT item 3).
pub const BORDER_SHAPE: [[u8; 3]; REGIONS] = [
    [BOMBAY, BOMBAY, DELHI],
    [MARATHA, BENGAL, PUNJAB],
    [MARATHA, DELHI, DELHI],
    [MARATHA, PUNJAB, HYDERABAD],
    [BOMBAY, BENGAL, DELHI],
    [MADRAS, MARATHA, BOMBAY],
    [BOMBAY, HYDERABAD, MADRAS],
    [HYDERABAD, MYSORE, MYSORE],
];

/// Neighbours of each region in clockwise order on the map (DATA_AUDIT item 6).
pub const CLOCKWISE: [&[u8]; REGIONS] = [
    &[DELHI, BOMBAY],
    &[BENGAL, MARATHA, BOMBAY, PUNJAB],
    &[MARATHA, DELHI],
    &[PUNJAB, DELHI, MARATHA, HYDERABAD, MYSORE],
    &[DELHI, BENGAL, HYDERABAD, BOMBAY],
    &[MARATHA, MADRAS, MYSORE, BOMBAY],
    &[BOMBAY, HYDERABAD, MADRAS],
    &[HYDERABAD, MYSORE],
];

#[derive(Deserialize, Clone, Debug)]
pub struct OrderDef {
    pub id: String,
    pub value: u32,
    pub home_port: bool,
    pub connections: Vec<String>,
    #[serde(skip)]
    pub region: u8,
    #[serde(skip)]
    pub conn: Vec<u8>,
}

#[derive(Deserialize, Clone, Debug)]
pub struct LootJ {
    pub value: u32,
}

#[derive(Deserialize, Clone, Debug)]
pub struct RegionDef {
    pub name: String,
    pub adjacent: Vec<String>,
    pub orders: Vec<OrderDef>,
    pub exports: u32,
    pub loot_token: LootJ,
    #[serde(skip)]
    pub adj: Vec<u8>,
    #[serde(skip)]
    pub first_order: usize,
}

#[derive(Deserialize, Clone, Debug)]
pub struct TileDef {
    pub region: String,
    pub event: String,
    #[serde(default)]
    pub modifier: Option<i32>,
    #[serde(default)]
    pub rebellion_modifier: Option<i32>,
    #[serde(default)]
    pub shape: Option<String>,
}

#[derive(Deserialize, Clone, Debug)]
pub struct AllyDef {
    pub name: String,
    pub strength: u32,
    pub cost: u32,
    pub army: String,
}

#[derive(Deserialize)]
struct TilesJ {
    tiles: Vec<TileDef>,
}
#[derive(Deserialize)]
struct TokensJ {
    local_alliances: Vec<AllyDef>,
}
#[derive(Deserialize)]
struct BoardJ {
    regions: Vec<RegionDef>,
    event_tiles: TilesJ,
    tokens: TokensJ,
}

/// One entry of bridge_cards.json (only the fields the engine uses).
#[derive(Deserialize, Clone, Debug, Default)]
pub struct BridgeCard {
    pub id: String,
    pub kind: String,
    pub name: String,
    #[serde(default)]
    pub card_no: Option<u32>,
    #[serde(default)]
    pub power: Option<i32>,
    #[serde(default)]
    pub vp: Option<i32>,
    #[serde(default)]
    pub retirement_discount: Option<u32>,
    #[serde(default)]
    pub windows: Option<u32>,
    #[serde(default)]
    pub enterprise_type: Option<String>,
    #[serde(default)]
    pub policy_type: Option<String>,
    #[serde(default)]
    pub law_vote: Option<i32>,
    #[serde(default)]
    pub extra_action: Option<String>,
    #[serde(default)]
    pub rank: Option<u32>,
    #[serde(default)]
    pub initial_dice_pool: Option<u32>,
}

#[derive(Deserialize, Clone, Debug)]
pub struct SetupCard {
    pub name: String,
    pub scenario: String,
    pub extra: bool,
    pub contents: Vec<serde_json::Value>,
}

#[derive(Deserialize, Clone, Debug)]
pub struct MiniCard {
    pub kind: String,
    pub name: String,
    #[serde(default)]
    pub scenario: Option<String>,
    #[serde(default)]
    pub extra: Option<bool>,
    #[serde(default)]
    pub contents: Vec<serde_json::Value>,
}

/// AI card fields as transcribed in bridge_cards.json.
#[derive(Deserialize)]
struct AiCardJ {
    ai_number: u8,
    climate_chart_title: String,
    climate_chart: Vec<ClimateRowJ>,
    back_arrow_between_1_2: String,
    back_arrow_between_2_3: String,
    /// The finger's direction read against this card's own back.
    direction: String,
    /// The black and white arrows' Presidencies read against this card's own back.
    pick_first_presidency: String,
    pick_second_presidency: String,
    back_presidency_order_top_to_bottom: Vec<String>,
    shaded_splay_position: String,
    region_priority: Vec<String>,
}

#[derive(Deserialize)]
struct ClimateRowJ {
    range: String,
    climate: String,
}

/// Crown climates in the handbook's column order.
pub const CLIMATES: [&str; 5] = ["bull", "stag", "lion", "bear", "peacock"];

/// A Crown AI card. Its arrows and finger point at the back of the top card of the facedown deck,
/// whose back reads (top to bottom) Presidency, arrow, Presidency, arrow, Presidency.
#[derive(Clone, Debug)]
pub struct AiCard {
    pub number: u8,
    /// Back arrows between Presidency bands 1-2 and 2-3: true is clockwise.
    pub back_clockwise: [bool; 2],
    /// Which back arrow the finger points at (0 or 1).
    pub finger: usize,
    pub climate_title: String,
    /// Climate chart rows: (lowest value, Deregulation-only row, CLIMATES index).
    pub climate_rows: Vec<(u32, bool, u8)>,
    /// Which back Presidency band (0-2) the black and the white arrow point at.
    pub black: usize,
    pub white: usize,
    /// This card's back, top to bottom: Presidency indexes.
    pub back: [u8; 3],
    /// The shaded card of a splay: 0 left, 1 middle, 2 right.
    pub splay: usize,
    /// Region priority, left to right: region indexes.
    pub regions: Vec<u8>,
}

pub struct Data {
    pub regions: Vec<RegionDef>,
    pub orders: Vec<OrderDef>,
    pub tiles: Vec<TileDef>,
    pub tile_region: Vec<u8>,
    pub allies: Vec<AllyDef>,
    /// London Season cards: blackmail 0..10, spouses 10..20, prestige enterprises 20..30.
    pub london: Vec<BridgeCard>,
    pub laws: Vec<BridgeCard>,
    pub failures: Vec<BridgeCard>,
    pub offices: Vec<BridgeCard>,
    pub setup: Vec<SetupCard>,
    /// Crown AI deck, card 1 first.
    pub ai_cards: Vec<AiCard>,
    /// order index sorted by region north-to-south: NORTH rank
    pub north_rank: Vec<u8>,
}

static DATA: OnceLock<Data> = OnceLock::new();

pub fn data() -> &'static Data {
    DATA.get_or_init(load)
}

fn load() -> Data {
    let board: BoardJ =
        serde_json::from_str(include_str!("../data/board.json")).expect("board.json");
    let bridge: Vec<BridgeCard> =
        serde_json::from_str(include_str!("../data/bridge_cards.json")).expect("bridge_cards.json");
    let mini: Vec<MiniCard> =
        serde_json::from_str(include_str!("../data/mini_cards.json")).expect("mini_cards.json");

    let mut regions = board.regions;
    let names: Vec<String> = regions.iter().map(|r| r.name.clone()).collect();
    let mut orders: Vec<OrderDef> = vec![];
    for (ri, r) in regions.iter_mut().enumerate() {
        r.adj = r
            .adjacent
            .iter()
            .map(|a| names.iter().position(|n| n == a).expect("adjacent region") as u8)
            .collect();
        r.first_order = orders.len();
        for o in &mut r.orders {
            o.region = ri as u8;
            orders.push(o.clone());
        }
    }
    let ids: Vec<String> = orders.iter().map(|o| o.id.clone()).collect();
    for o in &mut orders {
        o.conn = o
            .connections
            .iter()
            .map(|c| ids.iter().position(|i| i == c).expect("order connection") as u8)
            .collect();
    }
    let mut north_rank = vec![0u8; orders.len()];
    for list in NORTH.iter() {
        for (rank, id) in list.iter().enumerate() {
            north_rank[ids.iter().position(|i| i == id).expect("north id")] = rank as u8;
        }
    }
    let tiles = board.event_tiles.tiles;
    let tile_region = tiles
        .iter()
        .map(|t| {
            names
                .iter()
                .position(|n| *n == t.region)
                .expect("tile region") as u8
        })
        .collect();

    let mut london: Vec<BridgeCard> = bridge
        .iter()
        .filter(|c| matches!(c.kind.as_str(), "blackmail" | "spouse" | "prestige"))
        .cloned()
        .collect();
    london.sort_by_key(|c| c.card_no);
    let laws = bridge
        .iter()
        .filter(|c| matches!(c.kind.as_str(), "law" | "dilemma"))
        .cloned()
        .collect();
    let failures = bridge
        .iter()
        .filter(|c| c.kind == "failure")
        .cloned()
        .collect();
    let offices = bridge
        .iter()
        .filter(|c| c.kind == "office")
        .cloned()
        .collect();
    let setup = mini
        .iter()
        .filter(|c| c.kind == "setup")
        .map(|c| SetupCard {
            name: c.name.clone(),
            scenario: c.scenario.clone().unwrap_or_default(),
            extra: c.extra.unwrap_or(false),
            contents: c.contents.clone(),
        })
        .collect();
    let raw: Vec<serde_json::Value> =
        serde_json::from_str(include_str!("../data/bridge_cards.json")).expect("bridge_cards.json");
    let mut ai_cards: Vec<AiCard> = raw
        .into_iter()
        .filter(|c| c["subkind"] == "ai_card")
        .map(|c| ai_card(serde_json::from_value(c).expect("AI card"), &regions))
        .collect();
    ai_cards.sort_by_key(|c| c.number);
    Data {
        regions,
        orders,
        tiles,
        tile_region,
        allies: board.tokens.local_alliances,
        london,
        laws,
        failures,
        offices,
        setup,
        ai_cards,
        north_rank,
    }
}

fn ai_card(j: AiCardJ, regions: &[RegionDef]) -> AiCard {
    let presidency =
        |name: &str| PRES_NAMES.iter().position(|&p| p == name).expect("Presidency") as u8;
    let back = [0, 1, 2].map(|i| presidency(&j.back_presidency_order_top_to_bottom[i]));
    let band = |name: &str| back.iter().position(|&p| p == presidency(name)).expect("arrow band");
    let region = |name: &String| {
        regions.iter().position(|r| r.name.eq_ignore_ascii_case(name)).expect("AI region") as u8
    };
    let back_clockwise = [
        j.back_arrow_between_1_2 == "clockwise",
        j.back_arrow_between_2_3 == "clockwise",
    ];
    // The two back arrows always differ, so the transcribed direction names the finger's arrow.
    let finger = back_clockwise
        .iter()
        .position(|&cw| cw == (j.direction == "clockwise"))
        .expect("AI card finger");
    let climate_rows = j
        .climate_chart
        .iter()
        .map(|row| {
            // "£4 or £6", "0-1", "9+": a row starts at its first number
            let digits: String = row
                .range
                .chars()
                .skip_while(|c| !c.is_ascii_digit())
                .take_while(|c| c.is_ascii_digit())
                .collect();
            let climate = CLIMATES.iter().position(|&c| c == row.climate).expect("climate");
            (
                digits.parse().expect("climate row number"),
                row.range.contains("Deregulation"),
                climate as u8,
            )
        })
        .collect();
    AiCard {
        number: j.ai_number,
        back_clockwise,
        finger,
        climate_title: j.climate_chart_title,
        climate_rows,
        black: band(&j.pick_first_presidency),
        white: band(&j.pick_second_presidency),
        back,
        splay: ["left", "middle", "right"]
            .iter()
            .position(|&p| p == j.shaded_splay_position)
            .expect("splay"),
        regions: j.region_priority.iter().map(region).collect(),
    }
}

impl Data {
    pub fn law_ix(&self, id: &str) -> usize {
        self.laws
            .iter()
            .position(|l| l.id == id)
            .unwrap_or_else(|| panic!("law {id}"))
    }
    pub fn card_ix(&self, id: &str) -> usize {
        self.london
            .iter()
            .position(|l| l.id == id)
            .unwrap_or_else(|| panic!("card {id}"))
    }
    pub fn office_def(&self, name: &str) -> &BridgeCard {
        self.offices
            .iter()
            .find(|o| o.name == name)
            .unwrap_or_else(|| panic!("office {name}"))
    }
    /// Order indices of a region ordered north to south.
    pub fn orders_north(&self, region: u8) -> Vec<usize> {
        let r = &self.regions[region as usize];
        let mut v: Vec<usize> = (r.first_order..r.first_order + r.orders.len()).collect();
        v.sort_by_key(|&o| self.north_rank[o]);
        v
    }
    pub fn home_port(&self, region: u8) -> Option<usize> {
        let r = &self.regions[region as usize];
        (r.first_order..r.first_order + r.orders.len()).find(|&o| self.orders[o].home_port)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn data_shapes() {
        let d = data();
        assert_eq!(d.regions.len(), REGIONS);
        assert_eq!(d.orders.len(), ORDERS);
        assert_eq!(d.tiles.len(), 20);
        assert_eq!(d.london.len(), 30);
        assert_eq!(d.laws.len(), 25);
        assert_eq!(d.failures.len(), 6);
        assert_eq!(d.offices.len(), 17);
        assert_eq!(d.setup.len(), 54);
        assert_eq!(d.allies.len(), 7);
        for r in 0..REGIONS as u8 {
            assert_eq!(d.orders_north(r).len(), d.regions[r as usize].orders.len());
        }
    }

    #[test]
    fn adjacency_symmetric() {
        let d = data();
        for (a, r) in d.regions.iter().enumerate() {
            for &b in &r.adj {
                assert!(d.regions[b as usize].adj.contains(&(a as u8)));
            }
        }
        for (i, o) in d.orders.iter().enumerate() {
            for &c in &o.conn {
                assert!(d.orders[c as usize].conn.contains(&(i as u8)));
            }
        }
    }
}
