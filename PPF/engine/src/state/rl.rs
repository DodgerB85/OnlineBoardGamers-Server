//! Search and training helpers: a fixed action numbering, a per-viewer
//! observation, determinization of hidden cards, a state hash and a batched
//! environment. Nothing here changes the rules; Django does not use it.

use super::*;
use crate::action::MapUnit;
use std::hash::{DefaultHasher, Hash, Hasher};

const C: usize = CARD_COUNT as usize;
const P: usize = PLAYERS_MAX;
const L: usize = LOCATIONS;
const N: usize = CONNECTIONS;
const RECYCLE_SOURCES: usize = L + 3 * C + 3 + L + N;
const MAP_UNITS: usize = P * L + 3 * L + 3 * N;

/// Slots per `Action` variant, in the enum's declaration order.
const SIZES: [usize; 33] = [
    16 * 16,         // BattleGroup {armies, tribes}
    P * C * 3,       // Capture
    C,               // Activate
    C,               // Capability
    C,               // Augment
    C * 2,           // Wazir {card, action}
    RECYCLE_SOURCES, // PlaceUnit
    MAP_UNITS,       // RemoveUnit
    P * C,           // Release
    3,               // Loyalty
    12,              // Purchase
    C * 2,           // Play
    C,               // Discard
    C * 8,           // Ability
    C,               // Card
    12,              // Market
    L,               // Location
    N,               // Connection
    3,               // Empire
    P,               // Player
    256,             // Amount
    8,               // Slot
    2,               // Side
    2,               // Band
    C * 3,           // Spy
    P * 3,           // RemoveSpy
    1 + P + N,       // Attack
    2,               // Step
    RECYCLE_SOURCES, // Recycle
    P,               // PurchasePlayer
    1,               // Yes
    1,               // No
    1,               // Done
];

const fn offsets() -> [usize; 34] {
    let mut out = [0; 34];
    let mut i = 0;
    while i < 33 {
        out[i + 1] = out[i] + SIZES[i];
        i += 1;
    }
    out
}
const OFFSETS: [usize; 34] = offsets();

/// Size of the fixed action space `action_index` maps into.
pub const ACTION_SPACE: usize = OFFSETS[33];

fn at(value: impl Into<usize>, size: usize) -> usize {
    let v = value.into();
    assert!(v < size, "action field {v} out of range {size}");
    v
}

fn recycle(s: RecycleSource) -> usize {
    match s {
        RecycleSource::Tribe(l) => at(l, L),
        RecycleSource::Spy { card, zone } => L + at(card, C) * 3 + zone as usize,
        RecycleSource::Gift(g) => L + 3 * C + at(g, 3),
        RecycleSource::Army(l) => L + 3 * C + 3 + at(l, L),
        RecycleSource::Road(c) => L + 3 * C + 3 + L + at(c, N),
    }
}

fn map_unit(u: MapUnit) -> usize {
    match u {
        MapUnit::Tribe { player, location } => at(player, P) * L + at(location, L),
        MapUnit::Army { empire, location } => P * L + empire as usize * L + at(location, L),
        MapUnit::Road { empire, connection } => {
            P * L + 3 * L + empire as usize * N + at(connection, N)
        }
    }
}

/// A fixed, injective number for every action, below `ACTION_SPACE`.
/// Panics on a field outside the range the rules can produce.
pub fn action_index(a: Action) -> usize {
    let (variant, local) = match a {
        Action::BattleGroup { armies, tribes } => (0, at(armies, 16) * 16 + at(tribes, 16)),
        Action::Capture { player, card, zone } => {
            (1, (at(player, P) * C + at(card, C)) * 3 + zone as usize)
        }
        Action::Activate(c) => (2, at(c, C)),
        Action::Capability(c) => (3, at(c, C)),
        Action::Augment(c) => (4, at(c, C)),
        Action::Wazir { card, action } => (5, at(card, C) * 2 + at(action, 2)),
        Action::PlaceUnit(s) => (6, recycle(s)),
        Action::RemoveUnit(u) => (7, map_unit(u)),
        Action::Release { owner, card } => (8, at(owner, P) * C + at(card, C)),
        Action::Loyalty(e) => (9, e as usize),
        Action::Purchase { row, col } => (10, at(row, 2) * 6 + at(col, 6)),
        Action::Play { card, side } => (11, at(card, C) * 2 + side as usize),
        Action::Discard { card } => (12, at(card, C)),
        Action::Ability { card, ability } => (13, at(card, C) * 8 + ability as usize),
        Action::Card(c) => (14, at(c, C)),
        Action::Market { row, col } => (15, at(row, 2) * 6 + at(col, 6)),
        Action::Location(l) => (16, at(l, L)),
        Action::Connection(c) => (17, at(c, N)),
        Action::Empire(e) => (18, e as usize),
        Action::Player(p) => (19, at(p, P)),
        Action::Amount(n) => (20, n as usize),
        Action::Slot(s) => (21, at(s, 8)),
        Action::Side(s) => (22, s as usize),
        Action::Band(b) => (23, b as usize),
        Action::Spy { card, zone } => (24, at(card, C) * 3 + zone as usize),
        Action::RemoveSpy { player, zone } => (25, at(player, P) * 3 + zone as usize),
        Action::Attack(t) => (
            26,
            match t {
                Target::Army => 0,
                Target::Tribe(p) => 1 + at(p, P),
                Target::Road(c) => 1 + P + at(c, N),
            },
        ),
        Action::Step(d) => (27, usize::from(d > 0)),
        Action::Recycle(s) => (28, recycle(s)),
        Action::PurchasePlayer(p) => (29, at(p, P)),
        Action::Yes => (30, 0),
        Action::No => (31, 0),
        Action::Done => (32, 0),
    };
    OFFSETS[variant] + local
}

const DECISION_KINDS: usize = DecisionKind::DiscountResponse as usize + 1;
pub const CARD_FEATURES: usize = 50;
pub const SEAT_FEATURES: usize = 36 + ATTRS;
/// Printed attributes of one card, see `card_attrs`.
const ATTRS: usize = 33;
/// Per location: ruler, each seat's ruling strength, viewer minus best rival;
/// per connection: rulers of its ends, armies at its ends; per mode: units and supremacy.
const MAP_FEATURES: usize = L * (2 * P + 1) + N * (P + 3) + 4 * 6;
const GLOBAL_FEATURES: usize =
    3 * L + 3 * N + 4 + 1 + 1 + 3 + DECISION_KINDS + 4 + 4 + 1 + 1 + L + 1 + 1 + 12 + 3 + 12 * ATTRS + ATTRS + PENDING_FEATURES + MAP_FEATURES;

/// Adds what is printed on card `id` to `out` (`ATTRS` long), so the net can
/// share what it learns between cards alike: rank, mode, location, Patriot
/// and Prize empire, action icons, card kind.
fn card_attrs(id: u8, out: &mut [f32]) {
    use crate::cards::{Slot, card, is_capability, is_headline, is_topple};
    if is_topple(id) {
        out[32] += 1.0;
        return;
    }
    let c = card(id);
    out[0] += c.rank as f32 / 3.0;
    out[1 + c.mode as usize] += 1.0;
    if (c.location as usize) < L {
        out[5 + c.location as usize] += 1.0;
    }
    if let Some(e) = c.patriot {
        out[11 + e as usize] += 1.0;
    }
    if let Some(e) = c.prize {
        out[14 + e as usize] += 1.0;
    }
    for &slot in c.slots {
        let i = match slot {
            Slot::Assassinate => 0,
            Slot::Travel => 1,
            Slot::CounterEspionage => 2,
            Slot::Bribe => 3,
            Slot::Commerce => 4,
            Slot::Gifts => 5,
            Slot::Tax => 6,
            Slot::Campaign => 7,
            Slot::Garrison => 8,
            Slot::Informants => 9,
            Slot::Leveraged => 10,
            Slot::Regime(_) => 11,
        };
        out[17 + i] += 1.0;
    }
    out[29] += f32::from(u8::from(is_headline(id)));
    out[30] += f32::from(u8::from(is_capability(id)));
    out[31] += f32::from(u8::from(id >= WAZIR_FIRST));
}

/// The open sub-step (`Pending`): which kind, its cards' printed attributes,
/// seat, locations, empire and counts; without it the steps of one action look alike.
const PENDING_KINDS: usize = 26;
const PENDING_FEATURES: usize = PENDING_KINDS + 2 * ATTRS + P + 2 * L + 3 + 2;

/// `(kind, cards, seat, locations, empire, counts)` of a pending sub-step.
/// ponytail: cards by printed attributes, not identity; add a per-card flag
/// if two alike cards on one tableau ever matter.
type PendingView = (usize, [Option<u8>; 2], Option<u8>, [Option<u8>; 2], Option<Empire>, [u8; 2]);

fn pending_view(p: &Pending) -> PendingView {
    use Pending as X;
    let n = None;
    match *p {
        X::None => (0, [n, n], n, [n, n], None, [0, 0]),
        X::Roads { card, remaining } => (1, [Some(card), n], n, [n, n], None, [remaining, 0]),
        X::Cleanup => (2, [n, n], n, [n, n], None, [0, 0]),
        X::Travel { card, steps, dest, moved, .. } => (3, [Some(card), Some(dest)], n, [n, n], None, [steps, u8::from(moved)]),
        X::Counter { card, left } => (4, [Some(card), n], n, [n, n], None, [left, 0]),
        X::Bribe { card, owner } => (5, [Some(card), n], Some(owner), [n, n], None, [0, 0]),
        X::Assassinate { card } => (6, [Some(card), n], n, [n, n], None, [0, 0]),
        X::Commerce { card, left } => (7, [Some(card), n], n, [n, n], None, [left, 0]),
        X::Tax { card, left, target } => {
            (8, [Some(card), n], (target < PLAYERS_MAX as u8).then_some(target), [n, n], None, [left, 0])
        }
        X::CampaignMove { card, location } => (9, [Some(card), n], n, [Some(location), n], None, [0, 0]),
        X::CampaignCount { card, location, dest } => (10, [Some(card), n], n, [Some(location), Some(dest)], None, [0, 0]),
        X::CampaignAttack { card, location, defender, left } => {
            (11, [Some(card), n], n, [Some(location), n], Some(defender), [left, 0])
        }
        X::Overthrow { card, location, defender, left, victim } => {
            (12, [Some(card), n], Some(victim), [Some(location), n], Some(defender), [left, 0])
        }
        X::Purge { index, card } => (13, [card, n], n, [n, n], None, [index, 0]),
        X::Ability { card, rank, .. } => (14, [Some(card), n], n, [n, n], None, [rank, 0]),
        X::PlayPlace { card, stage } => (15, [Some(card), n], n, [n, n], None, [stage, 0]),
        X::PlayRecycle { card, needed, count, .. } => (16, [Some(card), n], n, [n, n], None, [needed, count]),
        X::CoupRecycle { card, owner, needed, count } => (17, [Some(card), n], Some(owner), [n, n], None, [needed, count]),
        X::GiftRecycle { slot, needed } => (18, [n, n], n, [n, n], None, [needed, slot]),
        X::Honeymoon { index, card } => (19, [card, n], n, [n, n], None, [index, 0]),
        X::CampaignConsent { location } => (20, [n, n], n, [Some(location), n], None, [0, 0]),
        X::Consent { location, owner } => (21, [n, n], Some(owner), [Some(location), n], None, [0, 0]),
        X::HandSale { seller, price, card } => (22, [card, n], Some(seller), [n, n], None, [price, 0]),
        X::Gift { rank, recipient } => (23, [n, n], recipient, [n, n], None, [rank, 0]),
        X::CullDiscard { index, honeymoon } => (24, [n, n], n, [n, n], None, [index, u8::from(honeymoon)]),
        X::PlayCost { card, target, offered, .. } => (25, [Some(card), n], Some(target), [n, n], None, [offered, 0]),
    }
}

/// Length of `State::observe`'s output.
pub const OBSERVATION_SIZE: usize = C * CARD_FEATURES + P * SEAT_FEATURES + GLOBAL_FEATURES;

impl State {
    /// Hash of everything that affects play, including the RNG. Logs
    /// (`events`, score history) are left out.
    pub fn state_hash(&self) -> u64 {
        let mut h = DefaultHasher::new();
        self.hash(&mut h);
        h.finish()
    }

    /// Where a stalled game stands, for the MAX_STEPS messages.
    pub fn stall_report(&self) -> String {
        let topples: Vec<_> = (0..CARD_COUNT).filter(|&c| crate::cards::is_topple(c)).map(|c| (c, self.place[c as usize])).collect();
        format!(
            "deck {} topples_left {} topples {topples:?} market {:?} market_rupees {:?} rupees {:?} vp {:?} standings {:?}",
            self.deck.len(), self.topples_left, self.market, self.market_rupees, &self.rupees[..self.players as usize],
            &self.vp[..self.players as usize], (0..self.players).map(|p| self.result_key(p)).collect::<Vec<_>>()
        )
    }

    /// Final result per seat for training: 1 to the winner; with no single
    /// winner, 1 split over the seats tied on the standings key.
    pub fn outcome(&self) -> [f32; PLAYERS_MAX] {
        let mut v = [0.0; PLAYERS_MAX];
        if let Some(w) = self.winner {
            v[w as usize] = 1.0;
            return v;
        }
        let best = (0..self.players).map(|p| self.result_key(p)).max().unwrap();
        let top: Vec<u8> = (0..self.players).filter(|&p| self.result_key(p) == best).collect();
        for &p in &top {
            v[p as usize] = 1.0 / top.len() as f32;
        }
        v
    }

    /// Per seat, how many of the four regimes it would lead if a Topple came now:
    /// the winner, or with Nation Building the points leader after scoring.
    pub fn threats(&self) -> [u8; PLAYERS_MAX] {
        let mut n = [0; PLAYERS_MAX];
        if self.setup_done != self.players {
            return n; // loyalties are still secret
        }
        let mut next = self.clone();
        for mode in [Mode::Military, Mode::Intelligence, Mode::Political, Mode::Economic] {
            next.regime = mode;
            let empire = next.supremacy(mode);
            if empire.is_none() && self.topples_left > 1 {
                continue;
            }
            let leader = if self.nation_building {
                next.vp = self.vp;
                if let Some(e) = empire {
                    let gains = next.score_gains(e);
                    next.vp.iter_mut().zip(gains).for_each(|(v, g)| *v += g);
                }
                next.vp_winner()
            } else {
                empire.map_or_else(|| next.tie_winner(), |e| next.influence_winner(e))
            };
            if let Some(p) = leader {
                n[p as usize] += 1;
            }
        }
        n
    }

    /// Per seat, 0..1: its share of the regimes in `threats` against the best
    /// rival's (0.5 = level). Unlike the win share, it rises when the leader is
    /// blocked, even for a seat that is not winning. After the game: 1 for the winner, else 0.
    pub fn standing(&self) -> [f32; PLAYERS_MAX] {
        let share = if self.over { self.outcome() } else { self.threats().map(|n| f32::from(n) / 4.0) };
        std::array::from_fn(|p| {
            let rival = (0..self.players as usize).filter(|&q| q != p).map(|q| share[q]).fold(0.0, f32::max);
            (1.0 + share[p] - rival) / 2.0
        })
    }

    /// The position as `viewer` sees it, seats rotated so `viewer` is seat 0.
    /// Holds only what `view(Some(viewer))` reveals: other hands appear as
    /// counts, the deck as unseen cards. The open sub-step is in the globals
    /// (`pending_view`).
    pub fn observe(&self, viewer: u8, out: &mut [f32]) {
        assert_eq!(out.len(), OBSERVATION_SIZE);
        out.fill(0.0);
        let n = self.players as usize;
        let rel = |p: u8| (p as usize + n - viewer as usize) % n;
        let (cards, rest) = out.split_at_mut(C * CARD_FEATURES);
        let (seats, global) = rest.split_at_mut(P * SEAT_FEATURES);

        for id in 0..CARD_COUNT {
            let f = &mut cards[id as usize * CARD_FEATURES..][..CARD_FEATURES];
            match self.place[id as usize] {
                Place::Deck => f[0] = 1.0,
                Place::Hand(p) if p != viewer => f[0] = 1.0,
                Place::Discard => f[1] = 1.0,
                Place::Market(row, col) => {
                    f[2] = 1.0;
                    f[44] = (row + 1) as f32 / 2.0;
                    // Price is the column; 0 stays "not in market" (and "unknown" in pre-2026-12-16 data).
                    f[28] = (col + 1) as f32 / 6.0;
                    f[29] = self.market_rupees[row as usize][col as usize] as f32 / 5.0;
                }
                Place::Hand(_) => f[3] = 1.0,
                Place::Tableau(p) => f[4 + rel(p)] = 1.0,
                Place::Prize(p) => f[9 + rel(p)] = 1.0,
            }
            let s = &self.spies[id as usize];
            for p in 0..self.players {
                f[19 + rel(p)] = s.count_of(p) as f32;
                // The band decides which empire a spy gives influence in.
                f[32 + rel(p)] = s.patriot[p as usize] as f32;
                f[37 + rel(p)] = s.prize[p as usize] as f32;
                f[45 + rel(p)] = s.center[p as usize] as f32;
            }
            f[24] = f32::from(u8::from(self.used_cards[id as usize]));
            f[25] = f32::from(u8::from(self.blocked[id as usize]));
            f[26] = f32::from(u8::from(self.expansion.active[id as usize]));
            f[27] = self.augments_of(id).count() as f32;
        }
        for p in 0..self.players {
            for &id in &self.expansion.capabilities[p as usize] {
                cards[id as usize * CARD_FEATURES + 14 + rel(p)] = 1.0;
            }
        }
        // Wazirs: the host card counts its Wazirs; the Wazir card itself says hosted and used.
        // shortcut: which Wazir sits on which host is left out, add it if Wazir play looks weak.
        for w in 0..6 {
            let wazir = (WAZIR_FIRST as usize + w) * CARD_FEATURES;
            if let Some(host) = self.expansion.wazir_hosts[w] {
                cards[host as usize * CARD_FEATURES + 30] += 1.0;
                cards[wazir + 30] = 1.0;
            }
            cards[wazir + 31] = f32::from(u8::from(self.expansion.wazir_used[w]));
        }

        // Spies travel along all tableaus as one track: where each card sits in its tableau.
        for p in 0..self.players as usize {
            let t = &self.tableaus[p];
            for (i, &id) in t.iter().enumerate() {
                let f = &mut cards[id as usize * CARD_FEATURES..][..CARD_FEATURES];
                f[42] = (i + 1) as f32 / 10.0;
                f[43] = (t.len() - i) as f32 / 10.0;
            }
        }

        let influence = self.influences();
        for p in 0..self.players {
            let i = p as usize;
            let f = &mut seats[rel(p) * SEAT_FEATURES..][..SEAT_FEATURES];
            let loyalty_visible = self.setup_done == self.players || (p == viewer && p < self.setup_done);
            f[0] = 1.0;
            f[1] = self.rupees[i] as f32 / 20.0;
            f[2] = self.vp[i] as f32 / 20.0;
            if loyalty_visible {
                f[3 + self.loyalty[i] as usize] = 1.0;
                for e in 0..3 {
                    f[22 + e] = influence[i][e] as f32 / 10.0;
                }
            }
            f[6] = f32::from(u8::from(self.starting_loyalty[i]));
            for g in 0..3 {
                f[7 + g] = f32::from(u8::from(self.gifts[i][g]));
            }
            f[10] = self.hands[i].len() as f32 / 10.0;
            for l in 0..L {
                f[11 + l] = self.tribes[i][l] as f32;
            }
            f[17] = self.badal[i] as f32 / 5.0;
            f[18] = self.military_stars(p) as f32 / 10.0;
            f[19] = f32::from(u8::from(self.decision.player == p));
            f[20] = f32::from(u8::from(self.setup_done == self.players && self.current_player() == p));
            f[21] = self.loyalty_card_number(p) as f32 / 5.0;
            for e in 0..3 {
                f[25] += f32::from(u8::from(self.favor[e] == Some(p))) * (e + 1) as f32 / 3.0;
            }
            f[26] = self.expansion.capabilities[i].len() as f32 / 5.0;
            for &id in &self.tableaus[i] {
                card_attrs(id, &mut f[36..]);
            }
            for e in 0..3 {
                f[27 + e] = f32::from(u8::from(self.favor[e] == Some(p)));
            }
            if self.setup_done == self.players {
                // Turns until this seat plays, counted from 1 so 0 stays "unknown".
                let at = self.order[..n].iter().position(|&q| q == p).unwrap();
                f[30] = ((at + n - self.turn as usize) % n + 1) as f32 / 5.0;
            }
            for q in 0..self.players {
                f[31 + rel(q)] = self.expansion.prisoners[i][q as usize] as f32 / 5.0;
            }
        }

        let mut g = global.iter_mut();
        let mut put = |v: f32| *g.next().unwrap() = v;
        for e in 0..3 {
            for l in 0..L {
                put(self.armies[e][l] as f32 / 5.0);
            }
        }
        for e in 0..3 {
            for c in 0..N {
                put(self.roads[e][c] as f32 / 3.0);
            }
        }
        for m in 0..4 {
            put(f32::from(u8::from(self.regime as usize == m)));
        }
        put(self.topples_left as f32 / 4.0);
        put(self.deck.len() as f32 / 90.0);
        for e in 0..3 {
            put(f32::from(u8::from(self.last_supremacy.map(|x| x as usize) == Some(e))));
        }
        for k in 0..DECISION_KINDS {
            put(f32::from(u8::from(self.decision.kind as usize == k)));
        }
        for on in [self.nation_building, self.badal_enabled, self.wazirs_enabled, self.khyber_knives] {
            put(f32::from(u8::from(on)));
        }
        for players in 2..=5 {
            put(f32::from(u8::from(self.players == players)));
        }
        put(self.paid_actions as f32 / 2.0);
        put(self.badal_bank as f32 / 10.0);
        for l in 0..L {
            put(f32::from(u8::from(self.expansion.isolated[l])));
        }
        put(f32::from(u8::from(self.expansion.famine)));
        put(self.expansion.weather as f32);
        for row in 0..2 {
            for col in 0..6 {
                put(self.market_rupees[row][col] as f32 / 5.0);
            }
        }
        for e in 0..3 {
            put(self.expansion.force_pools[e] as f32 / 10.0);
        }
        // What is printed on the card in each market slot, then on the viewer's hand.
        let mut slots = [0.0; 13 * ATTRS];
        for row in 0..2 {
            for col in 0..6 {
                if let Some(id) = self.market[row][col] {
                    card_attrs(id, &mut slots[(row * 6 + col) * ATTRS..][..ATTRS]);
                }
            }
        }
        for &id in &self.hands[viewer as usize] {
            card_attrs(id, &mut slots[12 * ATTRS..]);
        }
        for v in slots {
            put(v);
        }
        let (kind, cards, seat, locs, empire, counts) = pending_view(&self.pending);
        let mut v = [0.0; PENDING_FEATURES];
        v[kind] = 1.0;
        for (i, c) in cards.iter().enumerate() {
            if let Some(c) = *c {
                card_attrs(c, &mut v[PENDING_KINDS + i * ATTRS..][..ATTRS]);
            }
        }
        let mut at = PENDING_KINDS + 2 * ATTRS;
        if let Some(q) = seat {
            v[at + rel(q)] = 1.0;
        }
        at += P;
        for (i, l) in locs.iter().enumerate() {
            if let Some(l) = *l {
                v[at + i * L + l as usize] = 1.0;
            }
        }
        at += 2 * L;
        if let Some(e) = empire {
            v[at + e as usize] = 1.0;
        }
        at += 3;
        v[at] = counts[0] as f32 / 5.0;
        v[at + 1] = counts[1] as f32 / 5.0;
        for x in v {
            put(x);
        }
        // Map facts the net found hard to derive (2026-12-21); zero until loyalties are public.
        let mut m = [0.0; MAP_FEATURES];
        if self.setup_done == self.players {
            let strength = |p: u8, l: usize| {
                self.tribes[p as usize][l] + self.armies[self.loyalty[p as usize] as usize][l]
            };
            let rulers: Vec<Option<u8>> = (0..L as u8).map(|l| self.ruler(l)).collect();
            let mut at = 0;
            for l in 0..L {
                if let Some(r) = rulers[l] {
                    m[at + rel(r)] = 1.0;
                }
                for p in 0..self.players {
                    m[at + P + rel(p)] = strength(p, l) as f32 / 5.0;
                }
                let rival = (0..self.players).filter(|&p| p != viewer).map(|p| strength(p, l)).max().unwrap_or(0);
                m[at + 2 * P] = (strength(viewer, l) as f32 - rival as f32) / 5.0;
                at += 2 * P + 1;
            }
            for &(a, b) in &CONNECTION_ENDS {
                for r in [rulers[a as usize], rulers[b as usize]].into_iter().flatten() {
                    m[at + rel(r)] += 0.5;
                }
                for e in 0..3 {
                    m[at + P + e] = (self.armies[e][a as usize] + self.armies[e][b as usize]) as f32 / 5.0;
                }
                at += P + 3;
            }
            for mode in [Mode::Military, Mode::Intelligence, Mode::Political, Mode::Economic] {
                let top = self.supremacy(mode);
                for (e, empire) in [Empire::Britain, Empire::Russia, Empire::Afghan].into_iter().enumerate() {
                    m[at + e] = self.empire_units(empire, mode) as f32 / 10.0;
                    m[at + 3 + e] = f32::from(u8::from(top == Some(empire)));
                }
                at += 6;
            }
        }
        for x in m {
            put(x);
        }
        assert!(g.next().is_none(), "GLOBAL_FEATURES is out of date");
    }

    /// Re-deal everything `viewer` cannot see, consistent with what they can:
    /// other hands keep their sizes, unseen cards (deck, other hands, cards
    /// left out at setup) are shuffled together, each remaining Topple moves
    /// anywhere in what is left of its setup stack, and the RNG is reseeded.
    /// For information-set search: sample, then search the sampled state.
    pub fn determinize(&mut self, viewer: u8, seed: u64) {
        self.rng = seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1;
        // A hand-sale card the seller has named, or a card whose play cost is
        // being negotiated, is public and stays in its owner's hand.
        let pinned = match self.pending {
            Pending::HandSale { seller, card: Some(c), .. } if seller != viewer => Some(c),
            Pending::PlayCost { card, .. } => Some(card),
            _ => None,
        };
        let pool_end = if self.khyber_knives { WAZIR_FIRST } else { EXPANSION_FIRST };
        let mut unseen: Vec<u8> = (0..GAME_CARDS)
            .chain(EXPANSION_FIRST..pool_end)
            .filter(|&id| Some(id) != pinned)
            .filter(|&id| match self.place[id as usize] {
                Place::Deck => true,
                Place::Hand(p) => p != viewer,
                _ => false,
            })
            .collect();
        self.shuffle(&mut unseen);
        for &id in &unseen {
            self.place[id as usize] = Place::Deck;
        }
        let mut next = unseen.into_iter();
        for slot in self.deck.iter_mut().filter(|id| !is_topple(**id)) {
            *slot = next.next().unwrap();
        }
        for p in (0..self.players).filter(|&p| p != viewer) {
            for slot in self.hands[p as usize].iter_mut().filter(|id| Some(**id) != pinned) {
                *slot = next.next().unwrap();
                self.place[*slot as usize] = Place::Hand(p);
            }
        }

        let used = (if self.khyber_knives { 50 } else { 40 }) + 8 * self.players as usize;
        let mut start = 0;
        for i in 0..TOPPLE_CARDS as usize {
            let size = used / 6 + usize::from(i < used % 6) + 1;
            let topple = GAME_CARDS + i as u8;
            if let Some(pos) = self.deck.iter().position(|&id| id == topple) {
                let end = (start + size).min(self.deck.len());
                self.deck.remove(pos);
                let to = start + self.below(end - start);
                self.deck.insert(to, topple);
            }
            start += size;
        }
    }
}

impl Hash for State {
    fn hash<H: Hasher>(&self, h: &mut H) {
        // Exhaustive: a new field fails to compile until it is listed here.
        let State {
            players, rng, deck, discard, market, market_rupees, hands, tableaus, prizes, place,
            spies, loyalty, starting_loyalty, loyalty_card, seat_number, setup_done, rupees,
            gifts, tribes, armies, roads, regime, turn, order, paid_actions, standard_discards,
            used_cards, blocked, campaign_boosted, campaign_acting, topples_left,
            nation_building, khyber_knives, wazirs_enabled, vp, expansion, badal_enabled, badal,
            badal_bank, badal_taken_this_turn, sale_refused, badal_queue, leveraged_queue,
            leveraged_favor_queue, payment_queue, interrupt_resume, badal_give, last_supremacy,
            campaign_rank, campaign_intel, campaign_consent_asked, over, winner, end_reason,
            winning_empire, decision, pending, favor,
            events: _, open_hands: _, ai_rules: _,
        } = self;
        (players, rng, deck, discard, market, market_rupees, hands, tableaus).hash(h);
        (prizes, place, spies, loyalty, starting_loyalty, loyalty_card, seat_number).hash(h);
        (setup_done, rupees, gifts, tribes, armies, roads, regime, turn, order).hash(h);
        (paid_actions, standard_discards, used_cards, blocked, campaign_boosted).hash(h);
        (campaign_acting, topples_left, nation_building, khyber_knives, wazirs_enabled).hash(h);
        (vp, expansion, badal_enabled, badal, badal_bank, badal_taken_this_turn, sale_refused).hash(h);
        (badal_queue, leveraged_queue, leveraged_favor_queue, payment_queue).hash(h);
        (interrupt_resume, badal_give, last_supremacy, campaign_rank, campaign_intel).hash(h);
        (campaign_consent_asked, over, winner, end_reason, winning_empire).hash(h);
        (decision, pending, favor).hash(h);
    }
}

/// A game longer than this is a loop or a stall, not a game: about 3x the
/// median game (random play 466 steps, self-play search 513; the longest of
/// 2000 random games was 1288).
pub const MAX_STEPS: usize = 1500;

/// Many games stepped together, split across threads. Finished games restart
/// with the next seed, so every slot always holds a live game.
pub struct VecEnv {
    pub games: Vec<State>,
    /// Each game's config (with its seed) and `[seat, action]` log, the
    /// shape Django replays, so a failing game can be reproduced.
    configs: Vec<Config>,
    logs: Vec<Vec<(u8, Action)>>,
    config: Config,
    next_seed: u64,
    threads: usize,
}

/// What `VecEnv::step` reports per game.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct StepResult {
    /// The game ended on this step and was replaced by a new one.
    pub done: bool,
    /// Winning seat of the finished game, if any.
    pub winner: Option<u8>,
}

impl VecEnv {
    /// `threads == 0` uses every core.
    pub fn new(count: usize, config: Config, threads: usize) -> Result<Self, Illegal> {
        config.validate()?;
        let configs: Vec<Config> =
            (0..count as u64).map(|i| Config { seed: config.seed + i, ..config }).collect();
        let games = configs.iter().map(|&c| State::new_ai(c)).collect::<Result<_, _>>()?;
        let threads = if threads == 0 {
            std::thread::available_parallelism().map_or(1, |n| n.get())
        } else {
            threads
        };
        Ok(VecEnv {
            games,
            configs,
            logs: vec![Vec::new(); count],
            config,
            next_seed: config.seed + count as u64,
            threads,
        })
    }

    fn chunk(&self) -> usize {
        self.games.len().div_ceil(self.threads).max(1)
    }

    /// Fills `obs` (`games × OBSERVATION_SIZE`) for each game's deciding seat,
    /// `mask` (`games × ACTION_SPACE`) with 1 at legal actions, and returns the seats.
    pub fn observe(&self, obs: &mut [f32], mask: &mut [u8]) -> Vec<u8> {
        let chunk = self.chunk();
        std::thread::scope(|scope| {
            for ((games, obs), mask) in self
                .games
                .chunks(chunk)
                .zip(obs.chunks_mut(chunk * OBSERVATION_SIZE))
                .zip(mask.chunks_mut(chunk * ACTION_SPACE))
            {
                scope.spawn(move || {
                    mask.fill(0);
                    for (i, s) in games.iter().enumerate() {
                        s.observe(s.decision.player, &mut obs[i * OBSERVATION_SIZE..][..OBSERVATION_SIZE]);
                        for a in s.legal_actions() {
                            mask[i * ACTION_SPACE + action_index(a)] = 1;
                        }
                    }
                });
            }
        });
        self.games.iter().map(|s| s.decision.player).collect()
    }

    /// Applies one action index per game. Errors, changing nothing, if any
    /// index is not legal in its game. Errors after applying if a game reaches
    /// a position with no legal action before its end, or passes `MAX_STEPS`:
    /// both are engine bugs, and the message holds the game to replay.
    pub fn step(&mut self, actions: &[usize]) -> Result<Vec<StepResult>, String> {
        if actions.len() != self.games.len() {
            return Err(format!("{} actions for {} games", actions.len(), self.games.len()));
        }
        let chosen: Vec<Action> = self
            .games
            .iter()
            .zip(actions)
            .enumerate()
            .map(|(i, (s, &k))| {
                s.legal_actions()
                    .into_iter()
                    .find(|&a| action_index(a) == k)
                    .ok_or(format!("game {i}: action {k} is not legal"))
            })
            .collect::<Result<_, _>>()?;
        let chunk = self.chunk();
        let mut results = vec![StepResult { done: false, winner: None }; self.games.len()];
        let mut failed: Vec<Option<&'static str>> = vec![None; self.games.len()];
        std::thread::scope(|scope| {
            for ((((games, logs), chosen), results), failed) in self
                .games
                .chunks_mut(chunk)
                .zip(self.logs.chunks_mut(chunk))
                .zip(chosen.chunks(chunk))
                .zip(results.chunks_mut(chunk))
                .zip(failed.chunks_mut(chunk))
            {
                scope.spawn(move || {
                    for ((((s, log), &a), r), f) in
                        games.iter_mut().zip(logs).zip(chosen).zip(results).zip(failed)
                    {
                        log.push((s.decision.player, a));
                        s.apply_legal(a);
                        *r = StepResult { done: s.over, winner: s.winner };
                        if !s.over && s.legal_actions().is_empty() {
                            *f = Some("no legal action before the end");
                        } else if log.len() > MAX_STEPS {
                            *f = Some("over MAX_STEPS steps");
                        }
                    }
                });
            }
        });
        if let Some((i, why)) = failed.iter().enumerate().find_map(|(i, f)| f.map(|w| (i, w))) {
            return Err(format!(
                "game {i}: {why} at {:?}; replay config {} log {}",
                self.games[i].decision,
                serde_json::to_string(&self.configs[i]).unwrap(),
                serde_json::to_string(&self.logs[i]).unwrap(),
            ));
        }
        for (i, r) in results.iter().enumerate() {
            if r.done {
                self.configs[i] = Config { seed: self.next_seed, ..self.config };
                self.games[i] = State::new_ai(self.configs[i]).unwrap();
                self.logs[i].clear();
                self.next_seed += 1;
            }
        }
        Ok(results)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn configs() -> impl Iterator<Item = Config> {
        (0..64u64).map(|g| Config {
            players: 2 + (g % 4) as u8,
            seed: 7000 + g,
            nation_building: g / 4 & 1 != 0,
            badal: g / 4 & 2 != 0,
            wazirs: g / 4 & 4 != 0,
            khyber_knives: g / 4 & 8 != 0,
            open_hands: false,
        })
    }

    fn xorshift(x: &mut u64) -> usize {
        *x ^= *x << 13;
        *x ^= *x >> 7;
        *x ^= *x << 17;
        *x as usize
    }

    /// Every card sits in exactly the container its `place` names.
    fn assert_places_agree(s: &State) {
        let mut seen = [0u8; C];
        for &id in &s.deck {
            assert_eq!(s.place[id as usize], Place::Deck);
            seen[id as usize] += 1;
        }
        for p in 0..s.players {
            for &id in &s.hands[p as usize] {
                assert_eq!(s.place[id as usize], Place::Hand(p));
                seen[id as usize] += 1;
            }
            for &id in s.tableaus[p as usize].iter().chain(&s.prizes[p as usize]) {
                seen[id as usize] += 1;
            }
        }
        for &id in s.discard.iter().chain(s.market.iter().flatten().flatten()) {
            seen[id as usize] += 1;
        }
        assert!(seen.iter().all(|&n| n <= 1), "a card is dealt twice");
    }

    #[test]
    fn action_index_is_injective_in_range_and_unique_per_position() {
        let mut first: std::collections::HashMap<usize, Action> = Default::default();
        for config in configs() {
            let mut s = State::new(config).unwrap();
            let mut x = config.seed;
            while !s.over {
                let legal = s.legal_actions();
                let mut idx: Vec<usize> = legal.iter().map(|&a| action_index(a)).collect();
                for (&k, &a) in idx.iter().zip(&legal) {
                    assert!(k < ACTION_SPACE);
                    assert_eq!(*first.entry(k).or_insert(a), a, "two actions share {k}");
                }
                idx.sort_unstable();
                idx.dedup();
                assert_eq!(idx.len(), legal.len());
                s.apply_legal(legal[xorshift(&mut x) % legal.len()]);
            }
        }
    }

    #[test]
    fn threats_name_the_winner_of_a_topple_and_standing_rises_when_the_leader_is_blocked() {
        let modes = [Mode::Military, Mode::Intelligence, Mode::Political, Mode::Economic];
        let (mut led, mut blocked) = (0, 0);
        for config in configs().take(32) {
            let mut s = State::new(config).unwrap();
            let mut x = config.seed;
            while !s.over {
                let before = (s.threats(), s.standing());
                let legal = s.legal_actions();
                s.apply_legal(legal[xorshift(&mut x) % legal.len()]);
                if s.over || s.setup_done != s.players {
                    continue;
                }
                let mut want = [0; PLAYERS_MAX];
                for mode in modes {
                    let o = s.topple_outcome(mode);
                    // A scoring that does not end the game names no player: covered by the bound below.
                    if let Some(p) = o["player"].as_u64().or(o["tieBreak"].as_u64()) {
                        want[p as usize] += 1;
                    }
                }
                let now = s.threats();
                if s.nation_building {
                    assert!(now.iter().zip(want).all(|(n, w)| *n >= w), "{now:?} {want:?}");
                } else {
                    assert_eq!(now, want);
                }
                led += u32::from(now != [0; PLAYERS_MAX]);
                // Only one seat had threats and it lost some: every other seat stands better.
                for l in 0..s.players as usize {
                    if before.0[l] > now[l] && (0..PLAYERS_MAX).all(|p| p == l || before.0[p] == 0 && now[p] == 0) {
                        let after = s.standing();
                        assert!((0..s.players as usize).all(|p| p == l || after[p] > before.1[p]));
                        blocked += 1;
                    }
                }
            }
        }
        assert!(led > 100 && blocked > 10, "too few cases: {led} {blocked}");
    }

    #[test]
    fn map_features_name_each_rulers_seat_relative_to_the_viewer() {
        let mut obs = vec![0f32; OBSERVATION_SIZE];
        let mut checked = 0;
        for config in configs().take(16) {
            let mut s = State::new(config).unwrap();
            let mut x = config.seed;
            while !s.over {
                let legal = s.legal_actions();
                s.apply_legal(legal[xorshift(&mut x) % legal.len()]);
                if s.over || s.setup_done != s.players {
                    continue;
                }
                let viewer = s.decision.player;
                s.observe(viewer, &mut obs);
                let map = &obs[OBSERVATION_SIZE - MAP_FEATURES..];
                for l in 0..L {
                    let slots = &map[l * (2 * P + 1)..][..P];
                    match s.ruler(l as u8) {
                        Some(r) => {
                            let rel = (r as usize + s.players as usize - viewer as usize) % s.players as usize;
                            assert_eq!(slots[rel], 1.0);
                            checked += 1;
                        }
                        None => assert!(slots.iter().all(|&v| v == 0.0)),
                    }
                }
            }
        }
        assert!(checked > 100, "too few ruled regions seen: {checked}");
    }

    #[test]
    fn determinize_hides_only_what_the_viewer_cannot_see_and_games_still_finish() {
        let mut obs = [vec![0f32; OBSERVATION_SIZE], vec![0f32; OBSERVATION_SIZE]];
        for config in configs() {
            let mut s = State::new(config).unwrap();
            let mut x = config.seed;
            let mut step = 0;
            while !s.over {
                let legal = s.legal_actions();
                s.apply_legal(legal[xorshift(&mut x) % legal.len()]);
                step += 1;
                if !s.over {
                    // Every step: a sampled world stays consistent through its next action.
                    let mut a = s.clone();
                    a.determinize(s.decision.player, x);
                    let legal = a.legal_actions();
                    a.apply_legal(legal[x as usize % legal.len()]);
                    assert_places_agree(&a);
                }
                if step % 37 != 0 || s.over {
                    continue;
                }
                let viewer = s.decision.player;
                let hand = s.hands[viewer as usize].clone();
                let mut a = s.clone();
                let mut b = s.clone();
                a.determinize(viewer, x);
                b.determinize(viewer, x ^ 0xABCD);
                a.observe(viewer, &mut obs[0]);
                b.observe(viewer, &mut obs[1]);
                assert_eq!(obs[0], obs[1], "observation leaks hidden cards");
                assert_eq!(a.legal_actions(), s.legal_actions());
                assert_eq!(a.hands[viewer as usize], hand);
                for p in 0..s.players as usize {
                    assert_eq!(a.hands[p].len(), s.hands[p].len());
                }
                assert_eq!(a.deck.len(), s.deck.len());
                assert_places_agree(&a);
                // The sampled world plays on to the end under the same rules.
                let mut y = x;
                while !a.over {
                    let legal = a.legal_actions();
                    a.apply_legal(legal[xorshift(&mut y) % legal.len()]);
                }
            }
        }
    }

    #[test]
    fn state_hash_tracks_play_not_logs() {
        let mut s = State::new(Config { players: 3, seed: 5, ..Config::default() }).unwrap();
        let h = s.state_hash();
        assert_eq!(s.clone().state_hash(), h);
        s.events.push("log only".into());
        assert_eq!(s.state_hash(), h);
        let a = s.legal_actions()[0];
        s.apply_legal(a);
        assert_ne!(s.state_hash(), h);
    }

    #[test]
    fn vec_env_steps_every_game_and_restarts_finished_ones() {
        let config = Config { players: 4, seed: 1, badal: true, wazirs: true, ..Config::default() };
        let mut env = VecEnv::new(6, config, 3).unwrap();
        let mut obs = vec![0f32; 6 * OBSERVATION_SIZE];
        let mut mask = vec![0u8; 6 * ACTION_SPACE];
        let (mut finished, mut x) = (0, 99u64);
        for _ in 0..3000 {
            env.observe(&mut obs, &mut mask);
            let picks: Vec<usize> = mask
                .chunks(ACTION_SPACE)
                .map(|m| {
                    let legal: Vec<usize> = (0..ACTION_SPACE).filter(|&k| m[k] == 1).collect();
                    legal[xorshift(&mut x) % legal.len()]
                })
                .collect();
            finished += env.step(&picks).unwrap().iter().filter(|r| r.done).count();
        }
        assert!(finished > 0);
        assert!(env.step(&[usize::MAX; 6]).is_err());
    }
}




