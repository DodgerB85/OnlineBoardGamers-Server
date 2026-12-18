// Static game data ported from TGZ/vueTGZ/src/js/TGZreference.js.
// God ids: 0..11 base, 12..23 Schism, 24..30 extra custom gods.
// God 99 (WATERTOLL) is a legacy extra not selectable from any create-page option.

pub const OOB_SQ: i8 = -1;
pub const EMPTY_SQ: i8 = 0;
pub const WATER_SQ: i8 = 1;
pub const START_SQ: i8 = 2;
pub const WOOD_SQ: i8 = 3;
pub const CLAY_SQ: i8 = 4;
pub const IVORY_SQ: i8 = 5;
pub const DIAMOND_SQ: i8 = 6;
pub const WOOD_CARVER_SQ: i8 = 13;
pub const POTTER_SQ: i8 = 14;
pub const IVORY_CARVER_SQ: i8 = 15;
pub const DIAMOND_CUTTER_SQ: i8 = 16;
pub const BLACKSMITH_SQ: i8 = 17;
pub const SCULPTOR_SQ: i8 = 23;
pub const VESSEL_MAKER_SQ: i8 = 24;
pub const THRONE_MAKER_SQ: i8 = 25;

pub const PRI_CRAFTSMAN_SQS: [i8; 5] = [WOOD_CARVER_SQ, POTTER_SQ, IVORY_CARVER_SQ, DIAMOND_CUTTER_SQ, BLACKSMITH_SQ];
pub const CRAFTSMEN_SQS: [i8; 8] = [
    WOOD_CARVER_SQ, POTTER_SQ, IVORY_CARVER_SQ, DIAMOND_CUTTER_SQ,
    SCULPTOR_SQ, VESSEL_MAKER_SQ, THRONE_MAKER_SQ, BLACKSMITH_SQ,
];
pub const RESOURCE_SQS: [i8; 4] = [WOOD_SQ, CLAY_SQ, IVORY_SQ, DIAMOND_SQ];
pub const VALID_SIMBI_SQS: [i8; 12] = [
    WOOD_CARVER_SQ, POTTER_SQ, IVORY_CARVER_SQ, DIAMOND_CUTTER_SQ,
    SCULPTOR_SQ, VESSEL_MAKER_SQ, THRONE_MAKER_SQ, BLACKSMITH_SQ,
    WOOD_SQ, CLAY_SQ, IVORY_SQ, DIAMOND_SQ,
];

pub const PHASE_FIRST_MON: i8 = 0;
pub const PHASE_BID: i8 = 1;
pub const PHASE_BUILD: i8 = 2;
pub const PHASE_GAME_OVER: i8 = 5;

pub const WOOD_CARVER_TILE: i8 = 0;
pub const POTTER_TILE: i8 = 1;
pub const IVORY_CARVER_TILE: i8 = 2;
pub const DIAMOND_CUTTER_TILE: i8 = 3;
pub const SCULPTOR_TILE: i8 = 4;
pub const VESSEL_MAKER_TILE: i8 = 5;
pub const THRONE_MAKER_TILE: i8 = 6;
pub const WOOD_TILE: i8 = 7;
pub const CLAY_TILE: i8 = 8;
pub const IVORY_TILE: i8 = 9;
pub const DIAMOND_TILE: i8 = 10;
pub const WATER_TILE: i8 = 11;
pub const BLACKSMITH_TILE: i8 = 12;

pub const RES_TILE_TO_SQ: [i8; 13] = [
    WOOD_CARVER_SQ, POTTER_SQ, IVORY_CARVER_SQ, DIAMOND_CUTTER_SQ,
    SCULPTOR_SQ, VESSEL_MAKER_SQ, THRONE_MAKER_SQ,
    WOOD_SQ, CLAY_SQ, IVORY_SQ, DIAMOND_SQ, WATER_SQ, BLACKSMITH_SQ,
];

pub const CRAFTSMEN_SCORE: [i16; 13] = [1, 1, 1, 3, 2, 2, 2, 0, 0, 0, 0, 0, 1];
pub const MONUMENT_SCORE: [i16; 6] = [0, 1, 3, 7, 13, 21];

pub const ROTATABLE_TILES: [i8; 4] = [WATER_TILE, WOOD_CARVER_TILE, POTTER_TILE, THRONE_MAKER_TILE];
pub const FOUR_SIZE_TILES: [i8; 5] = [
    IVORY_CARVER_TILE, DIAMOND_CUTTER_TILE, SCULPTOR_TILE, VESSEL_MAKER_TILE, BLACKSMITH_TILE,
];
pub const CRAFTSMEN_TILES: [i8; 8] = [
    WOOD_CARVER_TILE, POTTER_TILE, IVORY_CARVER_TILE, DIAMOND_CUTTER_TILE,
    SCULPTOR_TILE, VESSEL_MAKER_TILE, THRONE_MAKER_TILE, BLACKSMITH_TILE,
];
pub const PRI_CRAFTSMEN: [i8; 5] = [
    WOOD_CARVER_TILE, POTTER_TILE, IVORY_CARVER_TILE, DIAMOND_CUTTER_TILE, BLACKSMITH_TILE,
];
pub const SEC_CRAFTSMEN: [i8; 3] = [SCULPTOR_TILE, VESSEL_MAKER_TILE, THRONE_MAKER_TILE];

pub const NO_GOD: i16 = -1;
pub const SHADIPINYI: i16 = 0;
pub const ELEGUA: i16 = 1;
pub const DZIVA: i16 = 2;
pub const ESHU: i16 = 3;
pub const GU: i16 = 4;
pub const OBATALA: i16 = 5;
pub const ATETE: i16 = 6;
pub const TSUI_GOAB: i16 = 7;
pub const ANANSI: i16 = 8;
pub const QAMATA: i16 = 9;
pub const ENGAI: i16 = 10;
pub const XANGO: i16 = 11;
pub const AGWU_NSI: i16 = 12;
pub const AJA: i16 = 13;
pub const AJE_SHALUGA: i16 = 14;
pub const ALAJIRE: i16 = 15;
pub const ANYANWU: i16 = 16;
pub const EKWENSU: i16 = 17;
pub const OGUN: i16 = 18;
pub const OVIA: i16 = 19;
pub const OYA: i16 = 20;
pub const SIMBI: i16 = 21;
pub const TIURAKH: i16 = 22;
pub const YEMOJA: i16 = 23;
pub const ALA: i16 = 24;
pub const AJAKA: i16 = 25;
pub const AJE_SHALUGA_OLD: i16 = 26;
pub const IGWEKALA: i16 = 27;
pub const NYAMI_NYAMI: i16 = 28;
pub const OLOKUN: i16 = 29;
pub const ORISHA_AJE: i16 = 30;
pub const WATERTOLL: i16 = 99;

pub const ALL_GODS: [i16; 12] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
pub const SCHISM_GODS: [i16; 12] = [12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23];
pub const EVERYTHING_GODS: [i16; 31] = [
    0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11,
    12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23,
    24, 25, 26, 27, 28, 29, 30,
];
pub const GODS_WITH_COWS: [i16; 4] = [QAMATA, EKWENSU, OVIA, AJA];
pub const WATERTOLL_COW_TOLL: i32 = 2;

pub const GODS_VR: [i16; 31] = [
    4, 4, 2, 4, 4, 7, 5, 3, 7, 2, 5, -2,
    5, 3, 4, 2, 6, 0, 3, 4, 6, 2, 7, 4,
    -4, 4, 4, 2, 4, 2, 6,
];

pub const HERD: i8 = 0;
pub const NOMADS: i8 = 1;
pub const RAIN_CEREMONY: i8 = 2;
pub const SHAMAN: i8 = 3;
pub const BUILDER: i8 = 4;
pub const ALL_SPECIALISTS: [i8; 5] = [0, 1, 2, 3, 4];
pub const SPEC_VR: [i16; 5] = [6, 1, 1, 3, 2];
pub const SPEC_COST: [i32; 5] = [2, 2, 3, 2, 2];

pub const WOOD_CARVER_TECH_A: i8 = 0;
pub const WOOD_CARVER_TECH_B: i8 = 1;
pub const POTTER_TECH_A: i8 = 2;
pub const POTTER_TECH_B: i8 = 3;
pub const IVORY_CARVER_TECH_A: i8 = 4;
pub const IVORY_CARVER_TECH_B: i8 = 5;
pub const DIAMOND_CUTTER_TECH_A: i8 = 6;
pub const DIAMOND_CUTTER_TECH_B: i8 = 7;
pub const SCULPTOR_TECH_A: i8 = 8;
pub const SCULPTOR_TECH_B: i8 = 9;
pub const VESSEL_MAKER_TECH_A: i8 = 10;
pub const VESSEL_MAKER_TECH_B: i8 = 11;
pub const THRONE_MAKER_TECH_A: i8 = 12;
pub const THRONE_MAKER_TECH_B: i8 = 13;
pub const BLACKSMITH_TECH: i8 = 14;
pub const ALL_TECHS: [i8; 15] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14];
pub const TECH_VR: [i16; 15] = [3, 4, 3, 4, 2, 3, 1, 2, 3, 4, 3, 4, 3, 4, 0];
pub const COW_COST_TO_BUILD_CMAN: [i32; 13] = [2, 2, 2, 10, 4, 4, 4, 0, 0, 0, 0, 0, 2];

// Action markers stored in actions_taken (same ids as TGZreference).
pub const ACT_BUILD_MON: i8 = 19;
pub const ACT_BUILD_RES: i8 = 2;
pub const ACT_BUILD_CRAFTSMEN: i8 = 20;
pub const ACT_BUILD_PRI_CRAFTSMAN: i8 = 3;
pub const ACT_BUILD_SEC_CRAFTSMAN: i8 = 4;
pub const ACT_SET_PRICES: i8 = 5;
pub const ACT_RAISE_MON: i8 = 6;
pub const ACT_CHOOSE_GOD: i8 = 7;
pub const ACT_CHOOSE_SPEC: i8 = 8;
pub const ACT_USE_SPEC: i8 = 9;
pub const ACT_BUILD_WATER: i8 = 10;
pub const ACT_USE_HERD: i8 = 11;
pub const ACT_END_BUILD: i8 = 12;

pub fn res_tile_to_sq(tile: i8) -> i8 {
    match tile {
        WOOD_TILE => WOOD_SQ,
        CLAY_TILE => CLAY_SQ,
        IVORY_TILE => IVORY_SQ,
        DIAMOND_TILE => DIAMOND_SQ,
        _ => -1,
    }
}

pub fn res_sq_to_tile(sq: i8) -> i8 {
    match sq {
        WOOD_SQ => WOOD_TILE,
        CLAY_SQ => CLAY_TILE,
        IVORY_SQ => IVORY_TILE,
        DIAMOND_SQ => DIAMOND_TILE,
        _ => -1,
    }
}

pub fn primary_craftsman_sq_from_sec(sec_tile: i8) -> i8 {
    match sec_tile {
        SCULPTOR_TILE => WOOD_CARVER_SQ,
        VESSEL_MAKER_TILE => POTTER_SQ,
        THRONE_MAKER_TILE => IVORY_CARVER_SQ,
        _ => -1,
    }
}

pub fn primary_resource_sqs(craftsman: i8) -> Vec<i8> {
    match craftsman {
        WOOD_CARVER_TILE => vec![WOOD_SQ],
        POTTER_TILE => vec![CLAY_SQ],
        IVORY_CARVER_TILE => vec![IVORY_SQ],
        DIAMOND_CUTTER_TILE => vec![DIAMOND_SQ],
        SCULPTOR_TILE => vec![WOOD_SQ],
        VESSEL_MAKER_TILE => vec![CLAY_SQ],
        THRONE_MAKER_TILE => vec![WOOD_SQ],
        BLACKSMITH_TILE => vec![WOOD_SQ, CLAY_SQ, IVORY_SQ],
        _ => vec![],
    }
}

pub fn craftsman_tile_from_sq(sq: i8) -> i8 {
    match sq {
        WOOD_CARVER_SQ => WOOD_CARVER_TILE,
        POTTER_SQ => POTTER_TILE,
        IVORY_CARVER_SQ => IVORY_CARVER_TILE,
        DIAMOND_CUTTER_SQ => DIAMOND_CUTTER_TILE,
        SCULPTOR_SQ => SCULPTOR_TILE,
        VESSEL_MAKER_SQ => VESSEL_MAKER_TILE,
        THRONE_MAKER_SQ => THRONE_MAKER_TILE,
        BLACKSMITH_SQ => BLACKSMITH_TILE,
        _ => -1,
    }
}

pub fn relevant_craftsmen_sqs_from_resource(resource_sq: i8) -> Vec<i8> {
    match resource_sq {
        WOOD_SQ => vec![WOOD_CARVER_SQ, SCULPTOR_SQ, THRONE_MAKER_SQ, BLACKSMITH_SQ],
        CLAY_SQ => vec![POTTER_SQ, VESSEL_MAKER_SQ, BLACKSMITH_SQ],
        IVORY_SQ => vec![IVORY_CARVER_SQ, BLACKSMITH_SQ],
        DIAMOND_SQ => vec![DIAMOND_CUTTER_SQ],
        _ => vec![],
    }
}

pub fn is_four_size(tile: i8) -> bool {
    FOUR_SIZE_TILES.contains(&tile)
}
pub fn is_rotatable_tile(tile: i8) -> bool {
    ROTATABLE_TILES.contains(&tile)
}
pub fn is_sec_craftsman(tile: i8) -> bool {
    SEC_CRAFTSMEN.contains(&tile)
}

pub const MAP_TILES: [[i8; 36]; 20] = [
    [0, 0, 2, 0, 0, 2, 0, 0, 0, 0, 0, 0, 2, 0, 0, 3, 0, 0, 0, 0, 4, 0, 0, 2, 0, 0, 0, 0, 0, 0, 2, 0, 0, 2, 0, 0],
    [0, 0, 1, 1, 0, 0, 0, 3, 1, 1, 4, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 3, 0, 0, 0, 0, 0, 0, 0],
    [6, 0, 0, 1, 1, 1, 0, 0, 0, 1, 1, 1, 4, 0, 0, 0, 5, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    [1, 1, 0, 0, 0, 0, 1, 1, 5, 0, 0, 0, 0, 0, 4, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 6, 0, 0, 1, 1, 0, 0, 0, 0, 1, 1],
    [1, 1, 1, 1, 0, 0, 1, 1, 1, 1, 0, 0, 0, 0, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 6, 0, 0, 0, 0, 4, 0, 0, 0, 0, 0, 0],
    [0, 1, 1, 1, 1, 1, 0, 5, 0, 0, 0, 0, 0, 0, 0, 3, 0, 0, 0, 0, 0, 3, 0, 0, 1, 1, 0, 0, 0, 0, 1, 1, 0, 0, 0, 0],
    [0, 0, 0, 0, 0, 1, 0, 4, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 1, 1, 6, 3, 1, 0, 1, 1, 0, 0, 1],
    [0, 0, 1, 0, 0, 0, 0, 0, 1, 4, 5, 0, 0, 0, 1, 4, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 1, 1, 1, 0, 0, 1, 1, 1, 1],
    [0, 1, 0, 0, 0, 0, 0, 1, 0, 5, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 5, 0, 0, 0, 0, 1, 1, 1, 0, 0, 0, 1, 1, 1, 0, 3],
    [0, 0, 0, 0, 0, 0, 0, 4, 0, 0, 3, 0, 1, 1, 0, 0, 0, 0, 1, 1, 0, 0, 0, 0, 1, 1, 1, 1, 0, 0, 0, 1, 1, 1, 0, 4],
    [1, 1, 1, 1, 0, 3, 1, 1, 1, 1, 0, 0, 1, 1, 1, 1, 0, 0, 0, 0, 5, 6, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    [0, 0, 2, 0, 0, 2, 0, 0, 0, 0, 0, 0, 2, 0, -1, -1, 0, 0, 0, 0, -1, -1, 0, 2, 0, 0, 0, 0, 0, 0, 2, 0, 0, 2, 0, 0],
    [1, 1, 1, 1, 1, 3, 1, 0, 0, 0, 0, 1, 1, 0, 0, 0, 0, 1, 1, 0, 0, 0, 0, 1, 1, 0, 0, 0, 0, 1, 4, 1, 1, 1, 1, 1],
    [0, 0, 0, 0, 0, 6, 0, 0, 1, 0, 0, 0, 0, 1, 1, 1, 0, 0, 0, 0, 1, 1, 1, 0, 0, 0, 0, 1, 0, 0, 5, 4, 0, 0, 0, 0],
    [6, 0, 0, 0, 0, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 4, 0, 0, 0, 0, 5],
    [1, 1, 1, 1, 0, 0, 1, 1, 1, 1, 0, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 3, 3, 0, 0, 0, 0],
    [0, 1, 1, 1, 1, -1, -1, 1, 1, 1, 1, -1, -1, 3, 0, 0, 0, -1, -1, 4, 0, 0, 0, -1, -1, 0, 0, 0, 0, -1, -1, 0, 0, 0, 0, 3],
    [1, 0, 0, 0, -1, -1, 1, 0, 0, 0, 3, -1, 1, 0, 0, 0, 5, -1, 1, 0, 0, 0, 4, -1, 1, 0, 0, 0, -1, -1, 1, 0, 0, 0, 0, 0],
    [-1, 1, 1, 1, 1, 0, -1, 1, 1, 1, 1, -1, -1, 3, 0, 0, 0, -1, -1, 4, 0, 0, 0, -1, -1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 3, -1],
    [1, 0, 0, 0, 0, -1, 1, 0, 0, 0, 3, -1, 1, 0, 0, 0, 5, -1, 1, 0, 0, 0, 4, -1, 1, 0, 0, -1, -1, -1, 1, 0, 0, 0, 0, 0],
];
