use crate::action::{Action, Cand, Decision, Ent, FamAct, Kind, Office, Piece, Unit};
use crate::crown::Offer;
use crate::data::*;
use serde::{Deserialize, Serialize};

pub const RULES_VERSION: u32 = 22;
pub const FAMILY: u32 = 18;
/// The Crown has the family members of two players.
pub const CROWN_FAMILY: u32 = 36;
pub const SHIPYARDS: usize = 22;
pub const WORKSHOPS: usize = 20;
pub const LUXURIES: usize = 16;
pub const LONDON_CARDS: usize = 30;
pub const SHIP_PIECES: u32 = 14;
pub const REGIMENTS: u8 = 20;
pub const TOWERS: u32 = 20;
/// In a view, a facedown display card is `OPAQUE + slot`.
pub const OPAQUE: u8 = 250;
/// An empty fixed slot in the London Season display (v15 keeps removed slots empty).
pub const DISPLAY_EMPTY: u8 = 255;

#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize)]
pub struct Illegal(pub &'static str);

impl std::fmt::Display for Illegal {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.0)
    }
}
impl std::error::Error for Illegal {}

pub type R = Result<(), Illegal>;

#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize)]
pub enum Scenario {
    #[serde(rename = "1710")]
    S1710,
    #[serde(rename = "1758")]
    S1758,
    #[serde(rename = "1813")]
    S1813,
    #[serde(rename = "long1710")]
    Long1710,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Config {
    /// Human players. With 2, the Crown takes a third seat.
    pub players: u8,
    pub scenario: Scenario,
    pub seed: u64,
    /// Crown difficulty (solo and 2-player games only).
    #[serde(default)]
    pub difficulty: Difficulty,
    /// v17: the Setup draft variant (3-6 players; for a solo game the rulebook draft instead of random deal).
    #[serde(default)]
    pub setup_draft: bool,
    /// Replay a pre-RULES_VERSION-10 save whose setup omitted starting ships.
    #[serde(skip)]
    pub legacy_setup: bool,
    /// Replay a pre-RULES_VERSION-11 save whose rules treated Military Affairs as a treasury.
    #[serde(skip)]
    pub legacy_treasury: bool,
    /// `RULES_VERSION` when the game started. Missing in games from before it was saved.
    #[serde(default)]
    pub version: Option<u32>,
    /// Old saves: Madras and China were skipped for actions before this log index.
    #[serde(default)]
    pub legacy_skip_before: Option<usize>,
    /// Replay older mergers that chose excess share returns after consolidation.
    #[serde(skip)]
    pub legacy_mergers: bool,
    /// Replay older share gifts that did not transfer a Company's share immaturity.
    #[serde(skip)]
    pub legacy_share_transfers: bool,
    /// Historical action prefix eligible for the pre-12 transfer and merger rules.
    #[serde(default)]
    pub legacy_rules_before: Option<usize>,
    /// Original timeline prefix, retained when an old action is rewound.
    #[serde(default)]
    pub legacy_rules_timeline_before: Option<usize>,
}

/// Crown difficulty (rulebook "Playing with One or Two", Difficulty).
#[derive(Clone, Copy, PartialEq, Eq, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Difficulty {
    Easy,
    #[default]
    Normal,
    Hard,
    Expert,
}

impl Default for Config {
    fn default() -> Self {
        Config {
            players: 4,
            scenario: Scenario::S1710,
            seed: 1,
            difficulty: Difficulty::Normal,
            setup_draft: false,
            legacy_setup: false,
            legacy_treasury: false,
            version: Some(RULES_VERSION),
            legacy_skip_before: None,
            legacy_mergers: false,
            legacy_share_transfers: false,
            legacy_rules_before: None,
            legacy_rules_timeline_before: None,
        }
    }
}

impl Config {
    pub(crate) fn skips_madras_and_china(&self, action_index: usize) -> bool {
        self.version.is_none()
            && self.legacy_skip_before.is_none_or(|before| action_index < before)
    }

    pub fn validate(&self) -> R {
        if !(1..=6).contains(&self.players) {
            return Err(Illegal("players must be 1..=6"));
        }
        if self.players == 1 && !self.version.is_some_and(|v| v >= 17) {
            return Err(Illegal("solo games need rules version 17"));
        }
        Ok(())
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Ending {
    Survived,
    Failed,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum CardLoc {
    Deck,
    Display,
    /// Owned and unplayed (blackmail stays facedown), or an owned spouse/prestige card.
    Hand(u8),
    /// A played blackmail card, faceup, still counting for power.
    Played(u8),
    Discard,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ShipLoc {
    Yard,
    Zone(u8),
    /// On the charter of the firm managed by this seat.
    Firm(u8),
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
pub struct Ship {
    pub loc: ShipLoc,
    pub fatigued: bool,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct Player {
    pub cash: u32,
    pub vp: i32,
    pub trophies: u32,
    /// Passed law tokens.
    pub laws: u32,
    /// Opportunity marker.
    pub marker: Option<FamAct>,
    /// Lady Glencora removed the marker from the game.
    pub no_marker: bool,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
pub struct OfficeS {
    pub in_play: bool,
    pub holder: Option<u8>,
    pub fatigue: u8,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
pub struct RegionS {
    pub tower: u8,
    pub dome: bool,
    /// Empire flag id 0..3 on the dome.
    pub flag: Option<u8>,
    /// Presidency that controls the region for the Company.
    pub ctrl: Option<u8>,
    pub unrest: u8,
    /// Loot token faceup in its region (not yet spent).
    pub loot_up: bool,
    /// A partly built Company ship (Governor).
    pub ship: bool,
}

#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize)]
pub struct OrderS {
    pub closed: bool,
    /// (writer owner, presidency)
    pub writer: Option<(u8, u8)>,
    /// 0 none, 1 filled by the Company (token), 2 filled by a firm
    pub filled: u8,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct Army {
    /// (owner, exhausted)
    pub officers: Vec<(u8, bool)>,
    pub regiments: u8,
    pub exhausted_regiments: u8,
    pub commander: Option<u8>,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
pub struct Elephant {
    pub tail: u8,
    /// None: in the middle of the tail region (a looming Rebellion).
    pub head: Option<u8>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Firm {
    pub shares: Vec<u8>,
    pub value: u8,
    pub london: u32,
    pub india: u32,
    pub ships: Vec<u8>,
    /// Total of the last dividends paid (None: cube not placed yet).
    pub dividend: Option<u32>,
    pub strategy: Option<Strat>,
    pub initiative: Option<i32>,
    pub has_traded: bool,
}

/// A choice the acting Commander must make during an attack on the Company (Events only).
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct DefQ {
    pub seat: u8,
    /// Region to resolve next (`order`), else a bitmask of the army's active allies to exhaust.
    pub order: bool,
    pub options: Vec<u32>,
    /// Crown Crisis: the Button holder selects ready pieces in this army.
    #[serde(default)]
    pub army: Option<u8>,
    #[serde(default)]
    pub pieces: Vec<Unit>,
    /// Pieces selected so far in this Crisis, while the tile's board snapshot is restored.
    #[serde(default)]
    pub selected: Vec<Unit>,
    /// Strength still to exhaust.
    #[serde(default)]
    pub need: u32,
    /// The attacked region, when allies are chosen.
    #[serde(default)]
    pub region: Option<u8>,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
pub struct PendingRoll {
    /// A Deploy check (else a President's Trade check) of this Presidency.
    pub deploy: bool,
    pub pres: u8,
    pub dice: u32,
    pub roll: crate::flow::Roll,
    /// A firm's strategy roll (by manager seat) instead of a President's Trade check.
    #[serde(default)]
    pub firm: Option<u8>,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
pub struct Strat {
    /// None is Hobnob.
    pub zone: Option<u8>,
    pub cash: u32,
    pub revealed: bool,
}

/// Setup-card draft. 2-player: each player draws 3, keeps 2 and gives 1 to the Crown, twice.
/// Solo: 4 rounds of drawing 3, keeping 1 and giving 2 to the Crown.
/// 3-6 player draft variant (v17): private hands, pick one and pass the rest clockwise (left).
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct Draft {
    /// Undrawn setup cards (indexes into `data().setup`), top card last.
    pub pool: Vec<usize>,
    /// The cards the deciding player drew, or (multi-player draft) their current hand.
    /// Hidden from the others in views.
    pub drawn: Vec<usize>,
    /// Cards kept/assigned so far, in the order they will be resolved: (seat, card).
    pub dealt: Vec<(u8, usize)>,
    /// v17 multi-player draft: each seat's private remaining hand (hidden from other seats).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub hands: Vec<Vec<usize>>,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Phase {
    /// 2-player setup-card draft.
    Setup,
    TurnStart,
    Vote,
    LondonAttrition,
    Retire,
    Prestige,
    Family,
    NewShares,
    Firms,
    FirmStrategy,
    Hiring,
    Operation,
    Bonuses,
    Revenue,
    Events,
    Parliament,
    Upkeep,
    FinalScoring,
    Over,
}

/// All scratch state for the phase in progress. Anything here is reset when the phase starts.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct Ctx {
    // generic cursors
    pub i: usize,
    pub j: usize,
    pub n: u32,
    pub k: u32,
    pub list: Vec<u32>,
    pub seat: u8,
    pub flag: bool,
    pub flag2: bool,
    /// Where to continue when a sub-flow (vote, consent) returns.
    pub ret: u8,
    pub a: Option<Action>,
    pub cand: Option<Cand>,
    pub office: Option<Office>,
    pub amounts: Vec<u32>,
    /// Deploy: officers that survived the loss checks so far.
    pub survivors: Vec<u8>,
    /// Order filling: (initiative, filler) still waiting; `amounts` holds the chosen order.
    pub queue: Vec<(i32, u32)>,
    pub units: Vec<Unit>,
    pub pieces: Vec<Piece>,
    pub cards: Vec<u8>,
    pub rejected: Vec<Cand>,
    pub pos: Vec<u32>,
    pub only: Option<Office>,
    pub pool: u32,
    pub prev_fail: bool,
    pub taxes: u32,
    pub used_other: u32,
    pub cur: u32,
    pub target: u8,
    pub acting: u8,
    /// What a seat already did this phase (firm consent proposals, the Crown's attempts) or
    /// this Presidency's operations (a Governor's once-per-turn favors).
    #[serde(default)]
    pub tried: Vec<(u8, Action)>,
    /// 2 players: the Crown Handbook favors on offer at this step.
    #[serde(default)]
    pub offer: Option<Offer>,
    /// Crown Commander: additional Local Alliances still to buy this turn.
    #[serde(default)]
    pub ally_queue: Vec<u8>,
    /// Chairman election: (voter, candidate) pairs declared in the support step.
    #[serde(default)]
    pub supporters: Vec<(u8, u8)>,
    /// Family action opportunity marker before the current FamilyPick choice.
    #[serde(default)]
    pub marker_prev: Option<FamAct>,
    #[serde(default)]
    pub marker_saved: bool,
    /// v17 solo Crown: chart family actions chosen this turn (0..=2).
    #[serde(default)]
    pub fam_chart_actions: u8,
    /// v18 Crown: the next box of the climate's family chart, which is read once left to right.
    #[serde(default)]
    pub fam_chart_pos: usize,
    /// v18 Crown: the extra-action law's action was already taken from the chart this turn.
    #[serde(default)]
    pub fam_extra_taken: bool,
    /// v17 solo Crown: the once-per-turn optional extra writer has been accepted.
    #[serde(default)]
    pub fam_writer_extra: bool,
    /// v18: number of emergency investments this firm received in the current Revenue step.
    #[serde(default)]
    pub firm_emergency_investments: u8,
    /// v18: the surviving firm already had its Revenue turn this phase (skip a second dividend).
    #[serde(default)]
    pub firm_turn_done: bool,
    /// v18 DebtConsent poll: seats that have consented Yes.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub debt_yes: Vec<u32>,
}

/// A firm dividend in progress: who must choose their forgoes, and the manager's consent.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct DividendS {
    pub manager: u8,
    pub holders: Vec<u8>,
    /// (seat, shares forgone) in the order the shareholders answered.
    pub forgo: Vec<(u8, u8)>,
    /// The manager's answer to a non-manager forgoing shares.
    pub consent: Option<bool>,
}

/// Stock Broker permission for one share purchase.
#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
pub struct StockBrokerS {
    pub requester: u8,
    pub holder: u8,
    /// None while the holder is being asked; Some(true) allows the £1 price for this purchase.
    pub granted: Option<bool>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct VoteS {
    /// Law index being voted on (laws table), or None for Deregulation.
    pub law: Option<u8>,
    pub support: i32,
    /// Votes cast against by each seat this vote.
    pub against: Vec<u32>,
    /// Voted for at least once.
    pub for_votes: Vec<bool>,
    /// Votes cast for by each seat this vote (shown only).
    #[serde(default)]
    pub for_cast: Vec<u32>,
    pub cast_in_round: bool,
    pub turn: usize,
    pub rounds: u32,
    /// Items rotated (used) this vote, with the seat that spent them.
    pub used: Vec<(u8, Ent)>,
    pub selected: Vec<(u8, Ent)>,
    /// Policy space index chosen.
    pub policy: Option<usize>,
    pub window_extra: bool,
    pub dilemma: bool,
    pub drawn: Vec<u8>,
    pub old_ideas: bool,
    pub impeach: Option<Office>,
    /// The policy consequence was already enacted once (Indian Famine).
    pub twice: bool,
    /// Guarantors whose "Vote with my enterprises" promise was used this vote.
    #[serde(default)]
    pub proxied: Vec<u8>,
    /// Any vote was cast yet (a "Vote with my enterprises" promise must be played before).
    #[serde(default)]
    pub cast_any: bool,
    /// Coalition votes waiting for consent: (caster, beneficiary, votes).
    #[serde(default)]
    pub coalition: Option<(u8, u8, u32)>,
    /// Seats a coalition partner voted for: against-only for the rest of the vote.
    #[serde(default)]
    pub committed: Vec<u8>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct State {
    pub version: u32,
    pub config: Config,
    /// Old saves: skip Madras and China until the configured log index.
    #[serde(skip)]
    pub(crate) legacy_skip: bool,
    #[serde(skip)]
    pub(crate) applied: usize,
    pub(crate) rng: u64,
    pub turn: u8,
    pub last_turn: u8,
    pub turns_played: u8,
    pub phase: Phase,
    pub decision: Decision,
    pub ending: Option<Ending>,
    pub failed_pending: bool,
    pub deregulated: bool,
    pub players: Vec<Player>,
    /// Seats in clockwise order around the table (0, 1, 2, … except with the Crown).
    pub ring: Vec<u8>,
    /// v18: Company-controlled regions' governorship formation order (earliest first).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub gov_order: Vec<u8>,
    /// The Crown's seat in a solo or 2-player game.
    pub crown: Option<u8>,
    /// Crown promise cubes held by each seat (12 in all).
    pub cubes: Vec<u8>,
    /// Player Button holder (2-player games).
    pub button: Option<u8>,
    /// Crown AI deck, top card last; `ai_face` is the faceup card.
    pub ai_deck: Vec<u8>,
    pub ai_face: Option<u8>,
    /// Crown climate, a CLIMATES index.
    pub climate: u8,
    /// 2-player setup-card draft in progress.
    pub draft: Option<Draft>,
    /// The Crown's tied options, one of which the Button holder picks (empty: any legal action,
    /// for the player who bought the Crown's decision).
    #[serde(default)]
    pub crown_tie: Vec<Action>,
    pub offices: [OfficeS; Office::COUNT],
    pub treasury: [u32; Office::COUNT],
    pub balance: i32,
    pub debt: u8,
    pub standing: u8,
    pub court: Vec<u8>,
    pub exchange: [Option<u8>; 5],
    pub immature: Vec<u8>,
    pub share_vp: i32,
    pub regions: [RegionS; REGIONS],
    pub cap: [Option<u8>; 3],
    pub orders: [OrderS; ORDERS],
    pub elephant: Elephant,
    pub armies: [Army; 3],
    /// 0 in its Army box (can be bought), 1 bought and active, 2 used this turn.
    pub ally_active: [u8; 7],
    pub writers: [Vec<u8>; 3],
    pub training: Vec<u8>,
    pub pensioners: Vec<u8>,
    pub prizes: [Vec<u8>; 5],
    pub prison: Vec<u8>,
    pub sy_owner: [Option<u8>; SHIPYARDS],
    pub ships: [Ship; SHIPYARDS],
    pub company_ships: [u8; ZONES],
    pub extra_ships: [u8; ZONES],
    pub ws_owner: [Option<u8>; WORKSHOPS],
    pub ws_invested: [bool; WORKSHOPS],
    pub lux_owner: [Option<u8>; LUXURIES],
    pub card_loc: [CardLoc; LONDON_CARDS],
    /// Views only: facedown blackmail cards each seat holds (the ids are hidden).
    #[serde(default)]
    pub bm_counts: Vec<u8>,
    pub london_deck: Vec<u8>,
    pub display: Vec<u8>,
    pub law_deck: Vec<u8>,
    pub law_discard: Vec<u8>,
    pub passed: Vec<u8>,
    pub power_pos: [usize; 4],
    pub dial: usize,
    pub pm: u8,
    pub opp_leader: Option<u8>,
    pub chair_marker_seat: Option<u8>,
    pub tile_stack: Vec<u8>,
    pub tile_discard: Vec<u8>,
    pub promises: Vec<[u8; 5]>,
    /// Promise cards traded to the Crown (Easy): (guarantor, kind). They stay with their
    /// guarantor, out of play.
    #[serde(default)]
    pub removed_promises: Vec<(u8, u8)>,
    /// Players who asked not to be offered more favors this phase (`SkipFavors`).
    #[serde(default)]
    pub favors_skipped: Vec<u8>,
    pub firms: Vec<Option<Firm>>,
    // per-turn flags
    pub traded: [bool; 3],
    pub governed: bool,
    pub regions_lost: u8,
    pub loans_this_turn: u8,
    pub extra_used: Vec<bool>,
    pub discount_left: Vec<u32>,
    pub special_used: Vec<bool>,
    pub boc_used: bool,
    /// Enterprises transferred by a Lady Newcome holder this turn: no votes.
    #[serde(default)]
    pub vote_locked: Vec<Ent>,
    /// A Trade or Deploy check waiting for a Connection card to be played (or not).
    #[serde(default)]
    pub pending_roll: Option<PendingRoll>,
    /// Final Scoring: only the firm special retirement is open.
    pub final_special_only: bool,
    /// Seats whose Governor was removed by a Region Loss this turn.
    pub lost_governors: Vec<u8>,
    pub failure_card: Option<u8>,
    /// Blackmail window scratch: seat cursor, card being targeted, card being cancelled.
    pub bm_cursor: u8,
    /// The window currently offered (v16 uses it to list legal plays).
    #[serde(default)]
    pub(crate) bm_win: Option<crate::blackmail::BmWindow>,
    pub bm_card: Option<u8>,
    pub bm_attempt: Option<(u8, u8, u32)>,
    pub bm_cancel: u8,
    pub bm_family_done: bool,
    /// Phases of this turn whose "any time" blackmail window was already offered.
    #[serde(default)]
    pub bm_seen: Vec<Phase>,
    /// v16: a firm dividend awaiting shareholder forgoes / manager consent.
    #[serde(default)]
    pub dividend: Option<DividendS>,
    /// v16: Stock Broker permission for the current share purchase.
    #[serde(default)]
    pub stock_broker: Option<StockBrokerS>,
    /// v16: seats whose Stock Broker permission was refused this turn.
    #[serde(default)]
    pub stock_broker_denied: Vec<u8>,
    /// Cash earned as an officeholder's bonus this turn: (office, seat, amount).
    #[serde(default)]
    pub bonus_log: Vec<(u8, u8, u32)>,
    /// Firm proposal waiting for consent: (action, proposer), seats still to ask, weight said yes.
    pub firm_prop: Option<(Action, u8)>,
    pub firm_ask: Vec<u8>,
    pub firm_yes: u32,
    /// v20: revealed Firms plans being played (firm_plans.rs).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) firm_round: Option<crate::firm_plans::FirmRound>,
    /// v20: planned steps that did not happen in the latest round.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub(crate) firm_failed: Vec<crate::firm_plans::FailedStep>,
    /// v20: the seat whose plan is tried out on this copy (`plan_firms`).
    #[serde(skip)]
    pub(crate) planning: Option<u8>,
    /// A merged firm (by manager seat) that still has more than ten shares.
    #[serde(default)]
    pub merge_excess: Option<u8>,
    /// Share owners whose returns are included in the pending binding merger proposal.
    #[serde(default)]
    pub merge_returns: Vec<u8>,
    /// Primary manager chosen by the players for an equal-value pending merger.
    #[serde(default)]
    pub merge_primary: Option<u8>,
    /// Out-of-pieces takes waiting for the owner to pick the prize box: (seat, box taken from so far).
    #[serde(default)]
    pub pending_take: Vec<(u8, u8)>,
    /// Events replay: the tile is re-run from a snapshot with the answers given so far.
    #[serde(default)]
    pub defence_ask: Option<DefQ>,
    #[serde(default)]
    pub defence_answers: Vec<u32>,
    #[serde(default)]
    pub defence_cursor: usize,
    pub winner: Option<u8>,
    /// Final scoring itemised: (seat, kind, VP). "play" is the total before final scoring; retirement is the remainder.
    #[serde(default)]
    pub score_log: Vec<(u8, String, i32)>,
    /// Power at the Power Award: (seat, source, how many, power). It counts facedown blackmail, so views show it only once the game is over.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub power_log: Vec<(u8, String, u32, i32)>,
    pub retired_cost: Vec<u32>,
    pub retired_count: Vec<u8>,
    pub letters_active: Vec<bool>,
    pub log: Vec<String>,
    /// Where the latest action's log lines start (its dice show in the view; older ones do not).
    #[serde(default)]
    pub log_mark: usize,
    pub ctx: Ctx,
    pub stack: Vec<(Phase, Ctx)>,
    pub vote: VoteS,
}

// ---------------------------------------------------------------- rng

impl State {
    pub(crate) fn rand(&mut self) -> u64 {
        // splitmix64
        self.rng = self.rng.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.rng;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^ (z >> 31)
    }

    pub(crate) fn below(&mut self, n: usize) -> usize {
        (self.rand() % n as u64) as usize
    }

    pub(crate) fn die(&mut self) -> u32 {
        self.below(6) as u32 + 1
    }

    pub(crate) fn shuffle<T>(&mut self, items: &mut [T]) {
        for i in (1..items.len()).rev() {
            let j = self.below(i + 1);
            items.swap(i, j);
        }
    }

    pub fn n(&self) -> u8 {
        self.players.len() as u8
    }

    /// Rules fixes from RULES_VERSION 13, kept off for replaying older saved games.
    pub(crate) fn rules_v13(&self) -> bool {
        self.config.version.is_some_and(|v| v >= 13)
    }

    /// Rules fixes from RULES_VERSION 14, kept off for replaying older saved games.
    pub(crate) fn rules_v14(&self) -> bool {
        self.config.version.is_some_and(|v| v >= 14)
    }

    /// Rules fixes from RULES_VERSION 15, kept off for replaying older saved games.
    pub(crate) fn rules_v15(&self) -> bool {
        self.config.version.is_some_and(|v| v >= 15)
    }

    /// Rules fixes from RULES_VERSION 16, kept off for replaying older saved games.
    pub(crate) fn rules_v16(&self) -> bool {
        self.config.version.is_some_and(|v| v >= 16)
    }

    /// Rules fixes and new modes from RULES_VERSION 17, kept off for replaying older saved games.
    pub(crate) fn rules_v17(&self) -> bool {
        self.config.version.is_some_and(|v| v >= 17)
    }

    /// Rules fixes from RULES_VERSION 18, kept off for replaying older saved games.
    pub(crate) fn rules_v18(&self) -> bool {
        self.config.version.is_some_and(|v| v >= 18)
    }

    /// Rules changes from RULES_VERSION 19, kept off for replaying older saved games.
    pub(crate) fn rules_v19(&self) -> bool {
        self.config.version.is_some_and(|v| v >= 19)
    }

    /// Rules changes from RULES_VERSION 20, kept off for replaying older saved games.
    pub(crate) fn rules_v20(&self) -> bool {
        self.config.version.is_some_and(|v| v >= 20)
    }

    /// Rules fixes from RULES_VERSION 21, kept off for replaying older saved games.
    pub(crate) fn rules_v21(&self) -> bool {
        self.config.version.is_some_and(|v| v >= 21)
    }

    /// Rules fixes from RULES_VERSION 22, kept off for replaying older saved games.
    pub(crate) fn rules_v22(&self) -> bool {
        self.config.version.is_some_and(|v| v >= 22)
    }

    /// Solo game: one human against the Crown (Crown seat 1).
    pub(crate) fn is_solo(&self) -> bool {
        self.config.players == 1 && self.rules_v17()
    }

    /// v17 Setup draft variant for 3-6 players (Crown absent).
    pub(crate) fn is_multi_draft(&self) -> bool {
        self.crown.is_none() && self.config.players >= 3 && self.config.setup_draft && self.rules_v17()
    }

    /// Cards still in the London Season display (fixed slots may contain `DISPLAY_EMPTY`).
    pub(crate) fn display_cards(&self) -> usize {
        self.display.iter().filter(|&&c| c != DISPLAY_EMPTY).count()
    }

    /// Seats clockwise starting at `from`.
    pub fn clockwise(&self, from: u8) -> Vec<u8> {
        (0..self.n()).map(|k| self.cw(from, k)).collect()
    }

    /// The seat `k` places clockwise of `from`.
    pub fn cw(&self, from: u8, k: u8) -> u8 {
        let n = self.n() as usize;
        self.ring[(self.ring_pos(from) + k as usize) % n]
    }

    /// How many places clockwise `to` sits from `from`.
    pub fn cw_gap(&self, from: u8, to: u8) -> u8 {
        let n = self.n() as usize;
        ((self.ring_pos(to) + n - self.ring_pos(from)) % n) as u8
    }

    fn ring_pos(&self, seat: u8) -> usize {
        self.ring.iter().position(|&s| s == seat).expect("seat on the ring")
    }

    pub fn holder(&self, o: Office) -> Option<u8> {
        self.offices[o.ix()].holder
    }

    pub fn in_play(&self, o: Office) -> bool {
        self.offices[o.ix()].in_play
    }

    pub fn chairman(&self) -> Option<u8> {
        self.holder(Office::Chairman)
    }

    /// Chairman marker: the Chairman, or the player who was Chairman.
    pub fn chair_seat(&self) -> u8 {
        self.chairman()
            .or(self.chair_marker_seat)
            .unwrap_or(self.pm)
    }

    pub fn law_on(&self, id: &str) -> bool {
        self.passed
            .iter()
            .any(|&l| data().laws[l as usize].id == id)
    }

    pub fn card_in_hand(&self, seat: u8, id: &str) -> bool {
        self.card_loc[data().card_ix(id)] == CardLoc::Hand(seat)
    }

    /// Family pieces on the board for a player.
    pub fn pieces_out(&self, s: u8) -> u32 {
        let mut n = 0u32;
        n += self.offices.iter().filter(|o| o.holder == Some(s)).count() as u32;
        n += self.court.iter().filter(|&&x| x == s).count() as u32;
        n += self.exchange.iter().filter(|x| **x == Some(s)).count() as u32;
        n += self.writers.iter().flatten().filter(|&&x| x == s).count() as u32;
        n += self
            .orders
            .iter()
            .filter(|o| matches!(o.writer, Some((w, _)) if w == s))
            .count() as u32;
        n += self.training.iter().filter(|&&x| x == s).count() as u32;
        n += self.pensioners.iter().filter(|&&x| x == s).count() as u32;
        n += self.prizes.iter().flatten().filter(|&&x| x == s).count() as u32;
        n += self.prison.iter().filter(|&&x| x == s).count() as u32;
        for a in &self.armies {
            n += a.officers.iter().filter(|o| o.0 == s).count() as u32;
            n += (a.commander == Some(s)) as u32;
        }
        for f in self.firms.iter().flatten() {
            n += f.shares.iter().filter(|&&x| x == s).count() as u32;
        }
        n
    }

    pub fn supply(&self, s: u8) -> u32 {
        self.family_size(s).saturating_sub(self.pieces_out(s))
    }

    pub fn family_size(&self, s: u8) -> u32 {
        if self.crown == Some(s) { CROWN_FAMILY } else { FAMILY }
    }

    /// Company shares of a player: Court pieces plus the Chairman slot.
    pub fn shares_of(&self, s: u8) -> u32 {
        self.court.iter().filter(|&&x| x == s).count() as u32 + (self.chairman() == Some(s)) as u32
    }

    pub fn total_shares(&self) -> u32 {
        self.court.len() as u32 + self.chairman().is_some() as u32
    }

    pub fn ents(&self, s: u8) -> Vec<Ent> {
        let mut v = vec![];
        for (i, o) in self.sy_owner.iter().enumerate() {
            if *o == Some(s) {
                v.push(Ent::Shipyard(i as u8));
            }
        }
        for (i, o) in self.ws_owner.iter().enumerate() {
            if *o == Some(s) {
                v.push(Ent::Workshop(i as u8));
            }
        }
        for (i, o) in self.lux_owner.iter().enumerate() {
            if *o == Some(s) {
                v.push(Ent::Luxury(i as u8));
            }
        }
        for c in 20..LONDON_CARDS {
            if self.card_loc[c] == CardLoc::Hand(s) {
                v.push(Ent::Prestige(c as u8));
            }
        }
        v
    }

    /// Power token an enterprise belongs to.
    pub fn ent_token(&self, e: Ent) -> usize {
        match e {
            Ent::Shipyard(_) => TOK_SHIPPING,
            Ent::Workshop(_) => TOK_MANUF,
            Ent::Luxury(_) => TOK_SOCIAL,
            Ent::Prestige(c) => match data().london[c as usize].enterprise_type.as_deref() {
                Some("shipping") => TOK_SHIPPING,
                Some("manufacturing") => TOK_MANUF,
                _ => TOK_SOCIAL,
            },
        }
    }

    pub fn power_of_token(&self, t: usize) -> i32 {
        POWER_AT[self.power_pos[t]]
    }

    pub fn ent_windows(&self, e: Ent) -> u32 {
        match e {
            Ent::Luxury(_) => 1,
            Ent::Prestige(c) => data().london[c as usize].windows.unwrap_or(0),
            _ => 0,
        }
    }

    pub fn windows_of(&self, s: u8) -> u32 {
        let mut w: u32 = self.ents(s).iter().map(|&e| self.ent_windows(e)).sum();
        for (i, p) in self.prizes.iter().enumerate() {
            w += p.iter().filter(|&&x| x == s).count() as u32 * PRIZES[i].2;
        }
        w
    }

    pub fn spouse_discount(&self, s: u8) -> u32 {
        (10..20)
            .filter(|&c| self.card_loc[c] == CardLoc::Hand(s))
            .map(|c| data().london[c].retirement_discount.unwrap_or(0))
            .sum()
    }

    /// A spouse card whose text applies to `s`. The Crown ignores spouse text (handbook
    /// "Prestige Cards"); it still gets their victory points and retirement discounts.
    pub fn has_spouse(&self, s: u8, id: &str) -> bool {
        self.crown != Some(s) && self.card_in_hand(s, id)
    }

    pub fn strength(&self, r: u8) -> u32 {
        let reg = &self.regions[r as usize];
        if reg.ctrl.is_some() {
            0
        } else {
            reg.tower as u32
        }
    }

    pub fn is_capital(&self, r: u8) -> bool {
        match self.regions[r as usize].flag {
            Some(f) => self.cap[f as usize] == Some(r),
            None => false,
        }
    }

    /// The capital that dominates this region, if it is dominated.
    pub fn sovereign_of(&self, r: u8) -> Option<u8> {
        let f = self.regions[r as usize].flag?;
        let c = self.cap[f as usize]?;
        (c != r).then_some(c)
    }

    pub fn empire_regions(&self, r: u8) -> Vec<u8> {
        match self.regions[r as usize].flag {
            Some(f) => (0..REGIONS as u8)
                .filter(|&x| self.regions[x as usize].flag == Some(f))
                .collect(),
            None => vec![r],
        }
    }

    pub fn empire_strength(&self, r: u8) -> u32 {
        self.empire_regions(r)
            .iter()
            .map(|&x| self.strength(x))
            .sum()
    }

    pub fn company_regions(&self) -> Vec<u8> {
        (0..REGIONS as u8)
            .filter(|&r| self.regions[r as usize].ctrl.is_some())
            .collect()
    }

    pub fn region_orders(&self, r: u8) -> std::ops::Range<usize> {
        let d = &data().regions[r as usize];
        d.first_order..d.first_order + d.orders.len()
    }

    pub fn order_open(&self, o: usize) -> bool {
        !self.orders[o].closed
    }

    pub fn ships_in_zone(&self, z: u8) -> u32 {
        let mut n = self.company_ships[z as usize] as u32 + self.extra_ships[z as usize] as u32;
        n += self
            .ships
            .iter()
            .filter(|s| s.loc == ShipLoc::Zone(z))
            .count() as u32;
        n
    }

    pub fn fitted_player_ships(&self, z: u8) -> u32 {
        self.ships
            .iter()
            .filter(|s| s.loc == ShipLoc::Zone(z))
            .count() as u32
    }

    pub fn total_ship_pieces(&self) -> u32 {
        self.company_ships.iter().map(|&x| x as u32).sum::<u32>()
            + self.extra_ships.iter().map(|&x| x as u32).sum::<u32>()
            + self.regions.iter().filter(|r| r.ship).count() as u32
    }

    pub fn expectations(&self) -> u32 {
        EXPECT[self.standing as usize]
    }

    pub fn standing_lined(&self) -> bool {
        STANDING_LINED[self.standing as usize]
    }

    pub fn debt_lined(&self) -> bool {
        DEBT_LINED[self.debt as usize]
    }

    pub fn weak_company(&self) -> bool {
        self.standing_lined() || self.debt_lined()
    }

    pub fn court_value(&self) -> i32 {
        self.share_vp
    }

    pub fn current_seat(&self) -> Option<u8> {
        self.decision.seat
    }

    pub fn is_over(&self) -> bool {
        self.phase == Phase::Over
    }

    pub fn towers_used(&self) -> u32 {
        self.regions.iter().map(|r| r.tower as u32).sum()
    }

    pub fn regiments_in_play(&self) -> u32 {
        self.armies
            .iter()
            .map(|a| a.regiments as u32 + a.exhausted_regiments as u32)
            .sum()
    }

    pub fn ally_def(&self, i: usize) -> &'static AllyDef {
        &data().allies[i]
    }

    pub fn ally_army(&self, i: usize) -> u8 {
        PRES_NAMES
            .iter()
            .position(|p| *p == data().allies[i].army)
            .unwrap() as u8
    }

    pub fn exports(&self) -> u32 {
        self.company_regions()
            .iter()
            .map(|&r| data().regions[r as usize].exports)
            .sum()
    }

    pub fn president_seat(&self, p: u8) -> Option<u8> {
        self.holder(Office::President(p))
    }

    /// Officers of the Army that count as pieces for a player (officers + commander).
    pub fn army_pieces(&self, a: usize, s: u8) -> u32 {
        self.armies[a].officers.iter().filter(|o| o.0 == s).count() as u32
            + (self.armies[a].commander == Some(s)) as u32
    }

    pub fn can_act_extra(&self) -> Option<FamAct> {
        // Only the most recently passed extra-action law counts.
        for &l in self.passed.iter().rev() {
            let d = &data().laws[l as usize];
            if let Some(t) = &d.extra_action {
                return Some(match t.as_str() {
                    s if s.starts_with("buy a workshop") => FamAct::Workshop,
                    s if s.starts_with("enlist an officer") => FamAct::Officer,
                    s if s.starts_with("seek a share") => FamAct::Share,
                    s if s.starts_with("buy a shipyard") => FamAct::Shipyard,
                    s if s.starts_with("buy a luxury") => FamAct::Luxury,
                    _ => FamAct::Writer,
                });
            }
        }
        None
    }

    pub fn decide(&mut self, seat: u8, kind: Kind) {
        self.decision = Decision {
            seat: Some(seat),
            kind,
            proxy: None,
        };
        self.crown_tie.clear();
    }

    /// The family the current decision is for: the decider, or the Crown it answers for.
    pub fn actor(&self) -> u8 {
        self.decision.proxy.or(self.decision.seat).expect("a decision")
    }
}
