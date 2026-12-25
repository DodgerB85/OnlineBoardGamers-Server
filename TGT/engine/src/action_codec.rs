//! Factorised action encoding for the TGT neural policy.
//!
//! Every action maps to one slot in each of nine small tables. A policy head can
//! score an action as the sum of one learned logit per table without needing a
//! flat output for every possible square/tile/amount combination.
use serde_json::Value;

pub const ACTION_KINDS: [&str; 31] = [
    "begin_place_craftsmen",
    "bid",
    "bid_aja",
    "build_monument",
    "cancel_place_craftsmen",
    "cancel_raise",
    "choose_anyanwu_monument",
    "choose_god",
    "choose_offering_craftsman",
    "choose_offering_resource",
    "choose_shaman_resource",
    "choose_spec",
    "confirm_placements",
    "confirm_prices",
    "end_turn",
    "finish_anyanwu",
    "finish_build_monument",
    "finish_raise",
    "first_monument",
    "ignore_aje_shaluga",
    "place_craftsman",
    "place_resource",
    "place_water",
    "raise_monument",
    "set_price",
    "skip_secondary_resource",
    "use_builder",
    "use_herd",
    "use_nomads",
    "use_rain",
    "use_shaman",
];

pub const KIND_BEGIN_PLACE_CRAFTSMEN: u16 = 0;
pub const KIND_BID: u16 = 1;
pub const KIND_BID_AJA: u16 = 2;
pub const KIND_BUILD_MONUMENT: u16 = 3;
pub const KIND_CANCEL_PLACE_CRAFTSMEN: u16 = 4;
pub const KIND_CANCEL_RAISE: u16 = 5;
pub const KIND_CHOOSE_ANYANWU_MONUMENT: u16 = 6;
pub const KIND_CHOOSE_GOD: u16 = 7;
pub const KIND_CHOOSE_OFFERING_CRAFTSMAN: u16 = 8;
pub const KIND_CHOOSE_OFFERING_RESOURCE: u16 = 9;
pub const KIND_CHOOSE_SHAMAN_RESOURCE: u16 = 10;
pub const KIND_CHOOSE_SPEC: u16 = 11;
pub const KIND_CONFIRM_PLACEMENTS: u16 = 12;
pub const KIND_CONFIRM_PRICES: u16 = 13;
pub const KIND_END_TURN: u16 = 14;
pub const KIND_FINISH_ANYANWU: u16 = 15;
pub const KIND_FINISH_BUILD_MONUMENT: u16 = 16;
pub const KIND_FINISH_RAISE: u16 = 17;
pub const KIND_FIRST_MONUMENT: u16 = 18;
pub const KIND_IGNORE_AJE_SHALUGA: u16 = 19;
pub const KIND_PLACE_CRAFTSMAN: u16 = 20;
pub const KIND_PLACE_RESOURCE: u16 = 21;
pub const KIND_PLACE_WATER: u16 = 22;
pub const KIND_RAISE_MONUMENT: u16 = 23;
pub const KIND_SET_PRICE: u16 = 24;
pub const KIND_SKIP_SECONDARY_RESOURCE: u16 = 25;
pub const KIND_USE_BUILDER: u16 = 26;
pub const KIND_USE_HERD: u16 = 27;
pub const KIND_USE_NOMADS: u16 = 28;
pub const KIND_USE_RAIN: u16 = 29;
pub const KIND_USE_SHAMAN: u16 = 30;

pub const N_ACTION_KINDS: usize = ACTION_KINDS.len();
pub const N_TILE_SLOTS: usize = 14; // tiles 0..12, 13 = none
pub const N_ROTATION_SLOTS: usize = 3; // 0, 1, 2 = none
pub const N_SQUARE_SLOTS: usize = 325; // 18x18 max board, 324 = none
pub const N_GOD_SLOTS: usize = 32; // gods 0..30, 31 = none
pub const N_SPEC_SLOTS: usize = 6; // specialists 0..4, 5 = none
pub const N_RESOURCE_SLOTS: usize = 14; // tile ids 0..12, 13 = none
pub const N_AMOUNT_SLOTS: usize = 256; // exact amount 0..254, 255 = none
pub const N_EXTRA_SLOTS: usize = 16; // ekwensu use 0..14, 15 = none

pub const TILE_NONE: u16 = 13;
pub const ROTATION_NONE: u16 = 2;
pub const SQUARE_NONE: u16 = 324;
pub const GOD_NONE: u16 = 31;
pub const SPEC_NONE: u16 = 5;
pub const RESOURCE_NONE: u16 = 13;
pub const AMOUNT_NONE: u16 = 255;
pub const EXTRA_NONE: u16 = 15;

pub const KIND_OFFSET: usize = 0;
pub const TILE_OFFSET: usize = KIND_OFFSET + N_ACTION_KINDS;
pub const ROTATION_OFFSET: usize = TILE_OFFSET + N_TILE_SLOTS;
pub const SQUARE_OFFSET: usize = ROTATION_OFFSET + N_ROTATION_SLOTS;
pub const GOD_OFFSET: usize = SQUARE_OFFSET + N_SQUARE_SLOTS;
pub const SPEC_OFFSET: usize = GOD_OFFSET + N_GOD_SLOTS;
pub const RESOURCE_OFFSET: usize = SPEC_OFFSET + N_SPEC_SLOTS;
pub const AMOUNT_OFFSET: usize = RESOURCE_OFFSET + N_RESOURCE_SLOTS;
pub const EXTRA_OFFSET: usize = AMOUNT_OFFSET + N_AMOUNT_SLOTS;
pub const LEGACY_POLICY_PARAM_COUNT: usize = EXTRA_OFFSET + N_EXTRA_SLOTS;
pub const N_PRICE_TILE_SLOTS: usize = 14; // pricing uses its own tile slots
pub const N_PRICE_AMOUNT_SLOTS: usize = 4; // prices 1..3 => 0..2, 3 = none
pub const PRICE_TILE_OFFSET: usize = LEGACY_POLICY_PARAM_COUNT;
pub const PRICE_AMOUNT_OFFSET: usize = PRICE_TILE_OFFSET + N_PRICE_TILE_SLOTS;
pub const POLICY_PARAM_COUNT: usize = PRICE_AMOUNT_OFFSET + N_PRICE_AMOUNT_SLOTS;

// TGTN v4 policy-head interaction tables: (kind, field) pairs plus
// (tile, rotation), all indexed by slot values from ActionSlots.
pub const INTERACTION_KIND_TILE: usize = 0;
pub const INTERACTION_KIND_ROTATION: usize = INTERACTION_KIND_TILE + N_ACTION_KINDS * N_TILE_SLOTS;
pub const INTERACTION_KIND_SQUARE: usize = INTERACTION_KIND_ROTATION + N_ACTION_KINDS * N_ROTATION_SLOTS;
pub const INTERACTION_KIND_GOD: usize = INTERACTION_KIND_SQUARE + N_ACTION_KINDS * N_SQUARE_SLOTS;
pub const INTERACTION_KIND_SPEC: usize = INTERACTION_KIND_GOD + N_ACTION_KINDS * N_GOD_SLOTS;
pub const INTERACTION_KIND_RESOURCE: usize = INTERACTION_KIND_SPEC + N_ACTION_KINDS * N_SPEC_SLOTS;
pub const INTERACTION_KIND_AMOUNT: usize = INTERACTION_KIND_RESOURCE + N_ACTION_KINDS * N_RESOURCE_SLOTS;
pub const INTERACTION_KIND_EXTRA: usize = INTERACTION_KIND_AMOUNT + N_ACTION_KINDS * N_AMOUNT_SLOTS;
pub const INTERACTION_TILE_ROTATION: usize = INTERACTION_KIND_EXTRA + N_ACTION_KINDS * N_EXTRA_SLOTS;
pub const POLICY_INTERACTION_PARAMS: usize =
    INTERACTION_TILE_ROTATION + N_TILE_SLOTS * N_ROTATION_SLOTS;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash)]
pub struct ActionSlots {
    pub kind: u16,
    pub tile: u16,
    pub rotation: u16,
    pub square: u16,
    pub god: u16,
    pub spec: u16,
    pub resource: u16,
    pub amount: u16,
    pub extra: u16,
}

impl ActionSlots {
    pub fn empty() -> Self {
        ActionSlots {
            kind: 0,
            tile: TILE_NONE,
            rotation: ROTATION_NONE,
            square: SQUARE_NONE,
            god: GOD_NONE,
            spec: SPEC_NONE,
            resource: RESOURCE_NONE,
            amount: AMOUNT_NONE,
            extra: EXTRA_NONE,
        }
    }

    pub fn kind_name(&self) -> &'static str {
        ACTION_KINDS[self.kind as usize]
    }

    /// Nine interaction-table indices: eight (kind, field) pairs plus
    /// (tile, rotation). Pricing actions use their dedicated branch instead.
    pub fn interaction_indices(&self) -> [usize; 9] {
        let kind = (self.kind as usize).min(N_ACTION_KINDS - 1);
        let tile = (self.tile as usize).min(N_TILE_SLOTS - 1);
        let rotation = (self.rotation as usize).min(N_ROTATION_SLOTS - 1);
        let square = (self.square as usize).min(N_SQUARE_SLOTS - 1);
        let god = (self.god as usize).min(N_GOD_SLOTS - 1);
        let spec = (self.spec as usize).min(N_SPEC_SLOTS - 1);
        let resource = (self.resource as usize).min(N_RESOURCE_SLOTS - 1);
        let amount = (self.amount as usize).min(N_AMOUNT_SLOTS - 1);
        let extra = (self.extra as usize).min(N_EXTRA_SLOTS - 1);
        [
            INTERACTION_KIND_TILE + kind * N_TILE_SLOTS + tile,
            INTERACTION_KIND_ROTATION + kind * N_ROTATION_SLOTS + rotation,
            INTERACTION_KIND_SQUARE + kind * N_SQUARE_SLOTS + square,
            INTERACTION_KIND_GOD + kind * N_GOD_SLOTS + god,
            INTERACTION_KIND_SPEC + kind * N_SPEC_SLOTS + spec,
            INTERACTION_KIND_RESOURCE + kind * N_RESOURCE_SLOTS + resource,
            INTERACTION_KIND_AMOUNT + kind * N_AMOUNT_SLOTS + amount,
            INTERACTION_KIND_EXTRA + kind * N_EXTRA_SLOTS + extra,
            INTERACTION_TILE_ROTATION + tile * N_ROTATION_SLOTS + rotation,
        ]
    }

    /// The nine flat indices into the policy parameter table.
    pub fn flat_indices(&self) -> [usize; 9] {
        let (tile_index, amount_index) = if self.kind == KIND_SET_PRICE {
            let price_index = match self.amount {
                1 => 0,
                2 => 1,
                3 => 2,
                _ => N_PRICE_AMOUNT_SLOTS - 1,
            };
            (
                PRICE_TILE_OFFSET + (self.tile as usize).min(N_PRICE_TILE_SLOTS - 1),
                PRICE_AMOUNT_OFFSET + price_index,
            )
        } else {
            (
                TILE_OFFSET + self.tile as usize,
                AMOUNT_OFFSET + self.amount as usize,
            )
        };
        [
            KIND_OFFSET + self.kind as usize,
            tile_index,
            ROTATION_OFFSET + self.rotation as usize,
            SQUARE_OFFSET + self.square as usize,
            GOD_OFFSET + self.god as usize,
            SPEC_OFFSET + self.spec as usize,
            RESOURCE_OFFSET + self.resource as usize,
            amount_index,
            EXTRA_OFFSET + self.extra as usize,
        ]
    }

    /// Rebuild the JSON action shape used at API/test boundaries.
    pub fn to_value(&self) -> Value {
        let name = self.kind_name();
        match name {
            "first_monument" | "build_monument" | "raise_monument" | "choose_anyanwu_monument"
            | "choose_offering_resource" | "place_resource" => {
                serde_json::json!({"type": name, "square": self.square as i64})
            }
            "bid" | "bid_aja" | "use_herd" => {
                serde_json::json!({"type": name, "amount": self.amount as i64})
            }
            "choose_god" => serde_json::json!({"type": name, "god": self.god as i64}),
            "choose_spec" => serde_json::json!({"type": name, "spec": self.spec as i64}),
            "choose_offering_craftsman" => serde_json::json!({
                "type": name,
                "primary_sq": self.square as i64,
                "ekwensu_use": self.extra as i64,
            }),
            "choose_shaman_resource" => {
                serde_json::json!({"type": name, "resource": self.resource as i64})
            }
            "place_craftsman" => serde_json::json!({
                "type": name,
                "tile": self.tile as i64,
                "square": self.square as i64,
                "rotation": self.rotation as i64,
            }),
            "place_water" => serde_json::json!({
                "type": name,
                "square": self.square as i64,
                "rotation": self.rotation as i64,
            }),
            "set_price" => serde_json::json!({
                "type": name,
                "tile": self.tile as i64,
                "price": self.amount as i64,
            }),
            _ => serde_json::json!({"type": name}),
        }
    }

    /// True when this slots value is a cancel action, which search prunes.
    pub fn is_cancel(&self) -> bool {
        matches!(
            self.kind,
            KIND_CANCEL_RAISE | KIND_CANCEL_PLACE_CRAFTSMEN
        )
    }
}

pub fn kind_index(name: &str) -> Option<u16> {
    ACTION_KINDS.iter().position(|k| *k == name).map(|i| i as u16)
}

fn required(action: &Value, field: &str, kind: &str) -> Result<i64, String> {
    action
        .get(field)
        .and_then(|v| v.as_i64())
        .ok_or_else(|| format!("{kind} action missing integer '{field}'"))
}

fn ranged(action: &Value, field: &str, kind: &str, max: i64) -> Result<u16, String> {
    let value = required(action, field, kind)?;
    if !(0..=max).contains(&value) {
        return Err(format!("{kind} field '{field}' out of range: {value}"));
    }
    Ok(value as u16)
}

/// Encode a legal engine action into its factorised policy slots.
pub fn encode_action_slots(action: &Value) -> Result<ActionSlots, String> {
    let kind_name = action
        .get("type")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "action missing string 'type'".to_string())?;
    let kind = kind_index(kind_name).ok_or_else(|| format!("unknown action type: {kind_name}"))?;
    let mut slots = ActionSlots::empty();
    slots.kind = kind;
    match kind_name {
        "first_monument" | "build_monument" | "raise_monument" | "choose_anyanwu_monument"
        | "choose_offering_resource" | "place_resource" => {
            slots.square = ranged(action, "square", kind_name, (N_SQUARE_SLOTS - 2) as i64)?;
        }
        "bid" | "bid_aja" | "use_herd" => {
            slots.amount = ranged(action, "amount", kind_name, (N_AMOUNT_SLOTS - 2) as i64)?;
        }
        "choose_god" => {
            slots.god = ranged(action, "god", kind_name, (N_GOD_SLOTS - 2) as i64)?;
        }
        "choose_spec" => {
            slots.spec = ranged(action, "spec", kind_name, (N_SPEC_SLOTS - 2) as i64)?;
        }
        "choose_offering_craftsman" => {
            slots.square = ranged(action, "primary_sq", kind_name, (N_SQUARE_SLOTS - 2) as i64)?;
            slots.extra = ranged(action, "ekwensu_use", kind_name, (N_EXTRA_SLOTS - 2) as i64)?;
        }
        "choose_shaman_resource" => {
            slots.resource = ranged(action, "resource", kind_name, (N_RESOURCE_SLOTS - 2) as i64)?;
        }
        "place_craftsman" => {
            slots.tile = ranged(action, "tile", kind_name, (N_TILE_SLOTS - 2) as i64)?;
            slots.square = ranged(action, "square", kind_name, (N_SQUARE_SLOTS - 2) as i64)?;
            let rotation = ranged(action, "rotation", kind_name, 1)?;
            slots.rotation = rotation;
        }
        "place_water" => {
            slots.square = ranged(action, "square", kind_name, (N_SQUARE_SLOTS - 2) as i64)?;
            let rotation = ranged(action, "rotation", kind_name, 1)?;
            slots.rotation = rotation;
        }
        "set_price" => {
            slots.tile = ranged(action, "tile", kind_name, (N_TILE_SLOTS - 2) as i64)?;
            slots.amount = ranged(action, "price", kind_name, (N_AMOUNT_SLOTS - 2) as i64)?;
        }
        "begin_place_craftsmen"
        | "cancel_place_craftsmen"
        | "cancel_raise"
        | "confirm_placements"
        | "confirm_prices"
        | "end_turn"
        | "finish_anyanwu"
        | "finish_build_monument"
        | "finish_raise"
        | "ignore_aje_shaluga"
        | "skip_secondary_resource"
        | "use_builder"
        | "use_nomads"
        | "use_rain"
        | "use_shaman" => {}
        _ => return Err(format!("unsupported action type: {kind_name}")),
    }
    Ok(slots)
}
