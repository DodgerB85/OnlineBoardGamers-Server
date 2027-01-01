//! Phase VII: Events in India, including the Commander's defence choices.

use crate::action::{Action, Kind, Office, Unit};
use crate::blackmail::BmWindow;
use crate::data::*;
use crate::state::*;

/// Storm die faces: (zone 0 W / 1 S / 2 E, -1 none, -2 all three; events).
const FACES: [(i8, u32); 6] = [(-2, 1), (2, 2), (0, 2), (1, 3), (-1, 4), (-1, 4)];
/// Art file of each face in assets/pieces/storm-die (events + storm zone letter).
const FACE_ART: [&str; 6] = ["1", "2e", "2w", "3s", "4", "4"];
const TOWER_SUPPLY: u32 = 20;

type Cas = [bool; REGIONS];

/// One attack on a Company region.
#[derive(Clone, Copy)]
pub(crate) struct Atk {
    pub region: u8,
    pub strength: i32,
    /// Attacking sovereign region (Invasion Crisis), whose flag the lost region takes.
    pub attacker: Option<u8>,
    /// Tower level left after loss (None: one level).
    pub tower: Option<u8>,
}

impl State {
    pub(crate) fn ph_events(&mut self) -> bool {
        if self.bm_gate(BmWindow::Envoy) {
            return true;
        }
        if !self.ctx.flag {
            self.ctx.flag = true;
            self.defence_answers.clear();
            let face = self.storm_die(true);
            let zones: Vec<u8> = match face.0 {
                -2 => vec![0, 1, 2],
                -1 => vec![],
                z => vec![z as u8],
            };
            self.storms(&zones);
            self.ctx.n = face.1;
        }
        loop {
            if let Some(q) = &self.defence_ask {
                let seat = q.seat;
                self.decide(seat, Kind::DefenceChoice);
                return true;
            }
            if (self.ctx.i as u32) >= self.ctx.n {
                break;
            }
            // an attack on the Company may need a Commander's choice: run the tile on a snapshot
            // and, if one is needed, restore it and replay the tile once the answer is in
            let backup = Box::new(self.clone());
            self.ctx.i += 1;
            self.defence_cursor = 0;
            if self.tile_stack.is_empty() {
                self.reshuffle_discards();
            }
            let Some(t) = self.tile_stack.pop() else {
                break;
            };
            let region = self.tile_stack.last().map(|&next| data().tile_region[next as usize]);
            self.event_tile(t);
            self.note_event(t, region, &backup);
            if let Some(q) = self.defence_ask.take() {
                *self = *backup;
                self.defence_ask = Some(q);
            } else {
                self.defence_answers.clear();
            }
        }
        if self.failed_pending {
            self.end_game(true);
            return false;
        }
        self.go(Phase::Parliament)
    }

    // ------------------------------------------------------------ storms

    /// Roll the storm die and record its face as a public note (views and history show it).
    /// `events`: the Events phase roll, whose face also sets how many tiles are drawn.
    fn storm_die(&mut self, events: bool) -> (i8, u32) {
        let i = self.below(6);
        let mut note = serde_json::json!({"note": "storm", "face": FACE_ART[i], "zone": FACES[i].0});
        if events {
            note["events"] = FACES[i].1.into();
        }
        self.note(note);
        FACES[i]
    }

    /// What an event tile changed on the board and in the families' cash.
    fn note_event(&mut self, tile: u8, region: Option<u8>, before: &State) {
        let orders = |closed: bool| -> Vec<usize> {
            (0..ORDERS).filter(|&o| self.orders[o].closed == closed && before.orders[o].closed != closed).collect()
        };
        let regions = |changed: &dyn Fn(&RegionS, &RegionS) -> bool| -> Vec<usize> {
            (0..REGIONS).filter(|&r| changed(&before.regions[r], &self.regions[r])).collect()
        };
        let event = data().tiles[tile as usize].event.as_str();
        let line = serde_json::json!({
            "note": "event", "event": event,
            // the tile below names the region only for these two events
            "region": region.filter(|_| ["turmoil", "windfall", "leader"].contains(&event)),
            "closed": orders(true), "opened": orders(false),
            "lost": regions(&|a, b| a.ctrl.is_some() && b.ctrl.is_none()),
            "towers": regions(&|a, b| b.tower > a.tower),
        });
        self.note(line);
        self.note_cash("event", &before.cash_now());
    }

    fn storms(&mut self, zones: &[u8]) {
        let (mut tired, mut sunk) = (vec![], vec![]);
        for &z in zones {
            for i in 0..SHIPYARDS {
                let ship_zone = match self.ships[i].loc {
                    ShipLoc::Zone(2) | ShipLoc::Zone(3) => Some(2),
                    ShipLoc::Zone(x) => Some(x),
                    // Firms: the ship sits in the zone of the firm's strategy; Hobnob is safe.
                    ShipLoc::Firm(s) => self
                        .firms
                        .get(s as usize)
                        .and_then(|f| f.as_ref())
                        .and_then(|f| f.strategy)
                        .and_then(|st| st.zone),
                    ShipLoc::Yard => None,
                };
                if ship_zone != Some(z) {
                    continue;
                }
                match self.die() {
                    1 | 2 => {}
                    3 | 4 if !self.ships[i].fatigued => {
                        self.ships[i].fatigued = true;
                        tired.push(i);
                    }
                    _ => {
                        self.sink(i);
                        sunk.push(i);
                    }
                }
            }
        }
        if !zones.is_empty() {
            self.note(serde_json::json!({"note": "ships", "tired": tired, "sunk": sunk}));
        }
    }

    pub(crate) fn sink(&mut self, i: usize) {
        if let ShipLoc::Firm(s) = self.ships[i].loc {
            if let Some(Some(f)) = self.firms.get_mut(s as usize) {
                f.ships.retain(|&x| x as usize != i);
            }
        }
        self.ships[i].loc = ShipLoc::Yard;
        self.ships[i].fatigued = false;
    }

    // ------------------------------------------------------------ orders

    fn close_order(&mut self, o: usize) {
        let s = &mut self.orders[o];
        s.closed = true;
        s.writer = None;
        // a filled token is flipped to its closed side
        s.filled = 0;
    }

    /// Rulebook "Cascade" and Turmoil: close the northernmost open order, or cascade.
    fn close_north(&mut self, r: u8, cas: &mut Cas) {
        if let Some(o) = data()
            .orders_north(r)
            .into_iter()
            .find(|&o| !self.orders[o].closed)
        {
            self.close_order(o);
        } else {
            self.cascade(r, cas);
        }
    }

    fn cascade(&mut self, r: u8, cas: &mut Cas) {
        if cas[r as usize] {
            return;
        }
        cas[r as usize] = true;
        for o in self.region_orders(r) {
            for &c in &data().orders[o].conn {
                let c = c as usize;
                let r2 = data().orders[c].region;
                if r2 == r {
                    continue;
                }
                if self.orders[c].closed {
                    self.close_north(r2, cas);
                } else {
                    self.close_order(c);
                }
            }
        }
    }

    /// Close every open order in the region; cascade if all were already closed.
    fn close_all(&mut self, r: u8, cas: &mut Cas) {
        let open: Vec<usize> = self
            .region_orders(r)
            .filter(|&o| !self.orders[o].closed)
            .collect();
        if open.is_empty() {
            self.cascade(r, cas);
        }
        for o in open {
            self.close_order(o);
        }
    }

    // ------------------------------------------------------------ stack

    fn reshuffle_discards(&mut self) {
        let mut d = std::mem::take(&mut self.tile_discard);
        self.shuffle(&mut d);
        self.tile_stack = d;
    }

    /// Region on the back of the top tile (the new top after a flip).
    fn top_region(&mut self) -> Option<u8> {
        if self.tile_stack.is_empty() {
            self.reshuffle_discards();
        }
        self.tile_stack
            .last()
            .map(|&t| data().tile_region[t as usize])
    }

    fn towers_out(&self) -> u32 {
        self.regions.iter().map(|r| r.tower as u32).sum()
    }

    fn add_tower(&mut self, r: u8) {
        if self.towers_out() < TOWER_SUPPLY {
            self.regions[r as usize].tower += 1;
        }
    }

    fn sub_tower(&mut self, r: u8) {
        let t = &mut self.regions[r as usize].tower;
        *t = t.saturating_sub(1);
    }

    // ------------------------------------------------------------ elephant

    /// Rulebook "Elephant's March". `shape`: 0 circle, 1 triangle, 2 square.
    pub(crate) fn march(&mut self, region: Option<u8>, shape: Option<u8>) {
        let Some(r) = region.or_else(|| self.top_region()) else {
            return;
        };
        if self.regions[r as usize].ctrl.is_some() {
            self.elephant = Elephant {
                tail: r,
                head: None,
            };
        } else if let Some(c) = self.sovereign_of(r) {
            self.elephant = Elephant {
                tail: r,
                head: Some(c),
            };
        } else {
            let adj = CLOCKWISE[r as usize];
            let start = shape
                .and_then(|sh| {
                    let n = BORDER_SHAPE[r as usize][sh as usize];
                    adj.iter().position(|&a| a == n)
                })
                .unwrap_or(0);
            // already-dominated neighbours are skipped, going on clockwise
            let head = (0..adj.len())
                .map(|k| adj[(start + k) % adj.len()])
                .find(|&n| {
                    self.regions[n as usize]
                        .flag
                        .is_none_or(|f| self.regions[r as usize].flag != Some(f))
                });
            self.elephant = match head {
                Some(head) => Elephant {
                    tail: r,
                    head: Some(head),
                },
                // Fully-formed empire: the Elephant sits on the redirect-shape border,
                // across it a dominated region pointing at the capital (a looming Rebellion).
                None => Elephant {
                    tail: BORDER_SHAPE[r as usize][shape.unwrap_or(0) as usize],
                    head: Some(r),
                },
            };
        }
    }

    fn unrest_str(&self, r: u8) -> i32 {
        self.regions[r as usize].unrest as i32
            * if self.law_on("sepoy_recruitment") {
                2
            } else {
                1
            }
    }

    fn tile_shape(t: u8) -> Option<u8> {
        data().tiles[t as usize].shape.as_deref().map(|s| match s {
            "circle" => 0,
            "triangle" => 1,
            _ => 2,
        })
    }

    // ------------------------------------------------------------ flags

    fn free_flag(&self) -> Option<u8> {
        // each colour has one starred flag, so any free colour may form an empire (DATA_AUDIT item 7)
        (0..3u8).find(|&f| {
            self.cap[f as usize].is_none() && self.regions.iter().all(|r| r.flag != Some(f))
        })
    }

    /// Take the flag off a region's dome (a capital's removal returns the whole empire's flags).
    pub(crate) fn strip_flag(&mut self, r: u8) {
        let Some(f) = self.regions[r as usize].flag else {
            return;
        };
        if self.is_capital(r) {
            for x in self.regions.iter_mut().filter(|x| x.flag == Some(f)) {
                x.flag = None;
            }
            self.cap[f as usize] = None;
        } else {
            self.regions[r as usize].flag = None;
            self.empire_decline(f);
        }
    }

    /// The attacker's flag, founding a new empire if it has none.
    fn attacker_flag(&mut self, a: u8) -> Option<u8> {
        if let Some(f) = self.regions[a as usize].flag {
            return Some(f);
        }
        let f = self.free_flag()?;
        self.regions[a as usize].flag = Some(f);
        self.cap[f as usize] = Some(a);
        Some(f)
    }

    /// Successful Invasion of a non-Company region.
    fn invade(&mut self, a: u8, d: u8) {
        self.strip_flag(d);
        if let Some(f) = self.attacker_flag(a) {
            self.regions[d as usize].flag = Some(f);
        }
    }

    // ------------------------------------------------------------ tiles

    pub(crate) fn event_tile(&mut self, t: u8) {
        let tile = &data().tiles[t as usize];
        let shape = Self::tile_shape(t);
        let mut cas: Cas = [false; REGIONS];
        let mut shuffled = false;
        match tile.event.as_str() {
            "turmoil" => {
                if let Some(r) = self.top_region() {
                    self.close_north(r, &mut cas);
                }
            }
            "windfall" => {
                if let Some(r) = self.top_region() {
                    let mut regs = vec![r];
                    regs.extend(data().regions[r as usize].adj.iter().copied());
                    for x in regs {
                        for o in self.region_orders(x) {
                            if let Some((w, _)) = self.orders[o].writer {
                                self.gain(w, 1);
                            }
                        }
                    }
                }
            }
            "shuffle" => {
                // with an empty draw stack the March comes last (rulebook, Shuffle)
                let was_empty = self.tile_stack.is_empty();
                if !was_empty {
                    self.march(None, shape);
                }
                self.tile_stack.push(t);
                let mut st = std::mem::take(&mut self.tile_stack);
                self.shuffle(&mut st);
                let mut d = std::mem::take(&mut self.tile_discard);
                self.shuffle(&mut d);
                st.extend(d);
                self.tile_stack = st;
                shuffled = true;
                if was_empty {
                    self.march(None, shape);
                }
            }
            "leader" => {
                if let Some(r) = self.top_region() {
                    let md = tile.rebellion_modifier.unwrap_or(0);
                    let reg = self.regions[r as usize];
                    if reg.ctrl.is_none() && self.sovereign_of(r).is_none() {
                        self.add_tower(r);
                    } else if reg.ctrl.is_some() {
                        let fully_within = self.elephant.tail == r && self.elephant.head.is_none();
                        let lost = self.attack_company(
                            Atk {
                                region: r,
                                strength: md + self.unrest_str(r),
                                attacker: None,
                                tower: None,
                            },
                            &mut cas,
                        );
                        if lost && fully_within {
                            self.march(None, shape);
                        }
                    } else {
                        let c = self.sovereign_of(r).unwrap();
                        self.rebellion(r, c, md, &mut cas);
                    }
                }
            }
            "peace" => {
                let e = self.elephant;
                match e.head {
                    Some(h) => {
                        for o in self.region_orders(e.tail) {
                            for &c in &data().orders[o].conn {
                                if data().orders[c as usize].region == h {
                                    self.orders[o].closed = false;
                                    self.orders[c as usize].closed = false;
                                }
                            }
                        }
                        for r in [e.tail, h] {
                            if self.regions[r as usize].ctrl.is_none() {
                                self.add_tower(r);
                            }
                        }
                    }
                    None => {
                        for o in self.region_orders(e.tail) {
                            self.orders[o].closed = false;
                        }
                        self.regions[e.tail as usize].unrest = 0;
                    }
                }
                self.march(None, shape);
            }
            "crisis" => self.crisis(tile.modifier.unwrap_or(0), shape, &mut cas),
            "foreign_invasion" => self.foreign_invasion(shape, &mut cas),
            _ => {}
        }
        if !shuffled {
            self.tile_discard.push(t);
        }
        self.march_if_freed(shape);
    }

    /// A secondary Rebellion may free the region the Elephant stood in: it marches on.
    fn march_if_freed(&mut self, shape: Option<u8>) {
        let e = self.elephant;
        let freed = e.head.is_none() && self.regions[e.tail as usize].ctrl.is_none();
        if freed && self.rules_v21() {
            self.march(None, shape);
        }
    }

    /// Rulebook "Crisis": the Elephant's tail attacks the region it faces.
    pub(crate) fn crisis(&mut self, md: i32, shape: Option<u8>, cas: &mut Cas) {
        let e = self.elephant;
        let t = e.tail as usize;
        let mut ambition = None;
        match e.head {
            None => {
                if self.regions[t].ctrl.is_some() {
                    let s = md + self.unrest_str(e.tail);
                    self.attack_company(
                        Atk {
                            region: e.tail,
                            strength: s,
                            attacker: None,
                            tower: None,
                        },
                        cas,
                    );
                }
            }
            Some(h) => {
                // a dominated region never invades, it can only rebel against its capital
                // (designer ruling summarised in the RulesPal FAQ, https://rulespal.com/john-company/faq)
                if let Some(c) = self.sovereign_of(e.tail) {
                    self.rebellion(e.tail, c, md, cas);
                } else if self.regions[h as usize].ctrl.is_some() {
                    let s = self.empire_strength(e.tail) as i32 + md + self.unrest_str(h);
                    let lost = self.attack_company(
                        Atk {
                            region: h,
                            strength: s,
                            attacker: Some(e.tail),
                            tower: None,
                        },
                        cas,
                    );
                    if lost {
                        ambition = Some(e.tail);
                    } else {
                        self.sub_tower(e.tail);
                    }
                } else if self.empire_strength(e.tail) as i32 + md > self.empire_strength(h) as i32
                {
                    self.invade(e.tail, h);
                    ambition = Some(e.tail);
                } else {
                    self.sub_tower(e.tail);
                }
            }
        }
        self.march(ambition, shape);
    }

    /// Rebellion of a dominated region against its sovereign capital. Returns success.
    fn rebellion(&mut self, a: u8, c: u8, md: i32, cas: &mut Cas) -> bool {
        if self.strength(a) as i32 + md > self.strength(c) as i32 {
            let f = self.regions[a as usize].flag.take();
            if let Some(f) = f {
                self.empire_decline(f);
            }
            self.close_all(a, cas);
            true
        } else {
            self.sub_tower(c);
            false
        }
    }

    /// Home regions of the zones a fresh storm die roll shows (None: no storm face).
    pub(crate) fn storm_regions(&mut self) -> Option<Vec<u8>> {
        match self.storm_die(false).0 {
            -1 => None,
            -2 => Some(vec![BOMBAY, MADRAS, BENGAL]),
            z => Some(vec![[BOMBAY, MADRAS, BENGAL][z as usize]]),
        }
    }

    pub(crate) fn turmoil(&mut self, r: u8) {
        self.close_north(r, &mut [false; REGIONS]);
    }

    fn foreign_invasion(&mut self, shape: Option<u8>, cas: &mut Cas) {
        // a fresh storm die roll picks the regions; no storm: the top tile's region
        let targets = match self.storm_regions() {
            Some(t) => t,
            None => self.top_region().into_iter().collect(),
        };
        self.foreign_in(targets, shape, cas);
    }

    pub(crate) fn foreign_in(&mut self, targets: Vec<u8>, shape: Option<u8>, cas: &mut Cas) {
        for r in targets {
            let roll = self.die();
            let fully_within = self.elephant.tail == r && self.elephant.head.is_none();
            let hit = if self.regions[r as usize].ctrl.is_some() {
                let s = roll as i32 + self.unrest_str(r);
                self.attack_company(
                    Atk {
                        region: r,
                        strength: s,
                        attacker: None,
                        tower: Some((roll / 2) as u8),
                    },
                    cas,
                )
            } else if roll > self.empire_strength(r) {
                self.close_all(r, cas);
                self.strip_flag(r);
                self.regions[r as usize].tower = (roll / 2) as u8;
                true
            } else {
                false
            };
            if hit && fully_within {
                self.march(None, shape);
            }
        }
        self.march_if_freed(shape);
    }

    // ------------------------------------------------------------ attacks on the Company

    /// Primary attack, then a Rebellion in every other region with unrest, Bombay's
    /// Army first. Returns whether the primary region was lost.
    pub(crate) fn attack_company(&mut self, atk: Atk, cas: &mut Cas) -> bool {
        let lost = self.company_defence(atk, cas);
        for p in 0..3u8 {
            // each Commander resolves the Rebellions in the Presidency's regions in any order
            let mut todo: Vec<u8> = (0..REGIONS as u8)
                .filter(|&r| {
                    let reg = self.regions[r as usize];
                    r != atk.region && reg.ctrl == Some(p) && reg.unrest > 0
                })
                .collect();
            while !todo.is_empty() && self.defence_ask.is_none() {
                let r = match todo[..] {
                    [r] => r,
                    _ if self.phase != Phase::Events => todo[0],
                    _ => match self.pick(p, true, todo.iter().map(|&r| r as u32).collect()) {
                        Some(r) => r as u8,
                        None => return lost,
                    },
                };
                todo.retain(|&x| x != r);
                let a = Atk {
                    region: r,
                    strength: self.unrest_str(r),
                    attacker: None,
                    tower: None,
                };
                self.company_defence(a, cas);
            }
        }
        lost
    }

    /// The Commander exhausts pieces equal to the strength or as many as possible.
    /// In Events the Commander picks which allies when more than one set would do (units are
    /// interchangeable); when the attack cannot be met everything is exhausted.
    fn company_defence(&mut self, atk: Atk, cas: &mut Cas) -> bool {
        if self.defence_ask.is_some() {
            return false; // an aborted run, thrown away by `ph_events`
        }
        let r = atk.region;
        let Some(p) = self.regions[r as usize].ctrl else {
            return false;
        };
        let pi = p as usize;
        let mut need = atk.strength.max(0) as u32;
        let have = self.active_defence(p);
        let met = have as i32 >= atk.strength;
        if met && self.rules_v19() && self.crown.is_some()
            && self.armies[pi].commander == self.crown && self.phase == Phase::Events
        {
            let mut selected = vec![];
            while need > 0 {
                let mut pieces = self.ready_units(p);
                pieces.dedup();
                let piece = if pieces.len() == 1 {
                    pieces[0]
                } else {
                    let options = (0..pieces.len() as u32).collect();
                    match self.pick(p, false, options) {
                        Some(i) => pieces[i as usize],
                        None => {
                            let q = self.defence_ask.as_mut().unwrap();
                            q.seat = self.button.unwrap();
                            q.army = Some(p);
                            q.pieces = pieces;
                            q.selected = selected;
                            q.need = need;
                            return false;
                        }
                    }
                };
                match piece {
                    Unit::Officer(owner) => {
                        self.armies[pi].officers.iter_mut()
                            .find(|o| o.0 == owner && !o.1).unwrap().1 = true;
                    }
                    Unit::Regiment => {
                        self.armies[pi].regiments -= 1;
                        self.armies[pi].exhausted_regiments += 1;
                    }
                    Unit::Ally(i) => self.ally_active[i as usize] = 2,
                }
                selected.push(piece);
                need = need.saturating_sub(piece.value());
            }
            self.regions[r as usize].unrest = 0;
            let commander = self.armies[pi].commander.unwrap();
            self.players[commander as usize].trophies += 1;
            return false;
        }
        let masks = self.defence_masks(p, need);
        let chosen = if masks.len() > 1 && self.phase == Phase::Events {
            let Some(mask) = self.pick(p, false, masks) else {
                let q = self.defence_ask.as_mut().unwrap();
                q.region = Some(r);
                q.need = need;
                return false;
            };
            Some(mask)
        } else {
            // older games spent the units first, and then an ally on top when one was needed
            masks.first().copied().filter(|_| self.rules_v21())
        };
        if let Some(mask) = chosen {
            for (k, i) in self.active_allies(p).into_iter().enumerate() {
                if mask >> k & 1 == 1 {
                    self.ally_active[i] = 2;
                    need = need.saturating_sub(data().allies[i].strength);
                }
            }
        }
        let a = &mut self.armies[pi];
        let take = a.regiments.min(need.min(255) as u8);
        a.regiments -= take;
        a.exhausted_regiments += take;
        need -= take as u32;
        for o in a.officers.iter_mut().filter(|o| !o.1) {
            if need == 0 {
                break;
            }
            o.1 = true;
            need -= 1;
        }
        if chosen.is_none() {
            for i in self.active_allies(p) {
                if need > 0 {
                    self.ally_active[i] = 2;
                    need = need.saturating_sub(data().allies[i].strength);
                }
            }
        }
        if met {
            self.regions[r as usize].unrest = 0;
            if let Some(c) = self.armies[pi].commander {
                self.players[c as usize].trophies += 1;
            }
            return false;
        }
        self.region_loss(atk, cas);
        true
    }

    fn active_allies(&self, p: u8) -> Vec<usize> {
        (0..7)
            .filter(|&i| self.ally_army(i) == p && self.ally_active[i] == 1)
            .collect()
    }

    /// Ally sets (bitmask over `active_allies`) that, with the active units, cover the need.
    fn defence_masks(&self, p: u8, need: u32) -> Vec<u32> {
        let allies = self.active_allies(p);
        let a = &self.armies[p as usize];
        let units = a.regiments as u32 + a.officers.iter().filter(|o| !o.1).count() as u32;
        let sum = |m: u32| -> u32 {
            (0..allies.len())
                .filter(|k| m >> k & 1 == 1)
                .map(|k| data().allies[allies[k]].strength)
                .sum()
        };
        (0..1u32 << allies.len())
            .filter(|&m| units + sum(m) >= need)
            // no ally in the set is superfluous (the others alone would not reach the strength)
            .filter(|&m| (0..allies.len()).all(|k| m >> k & 1 == 0 || sum(m & !(1 << k)) < need))
            .collect()
    }

    /// The player acting as the Commander of an Army: the Commander, else Military Affairs, else the Chairman.
    pub(crate) fn acting_commander(&self, p: u8) -> u8 {
        self.armies[p as usize]
            .commander
            .or(self.holder(Office::Military))
            .or(self.chairman())
            .unwrap_or(self.pm)
    }

    /// An answer given for this choice, or None after asking (the tile is then replayed).
    fn pick(&mut self, army: u8, order: bool, options: Vec<u32>) -> Option<u32> {
        if let Some(&a) = self.defence_answers.get(self.defence_cursor) {
            self.defence_cursor += 1;
            return Some(a);
        }
        self.defence_ask = Some(DefQ {
            seat: self.acting_commander(army),
            order,
            options,
            army: None,
            pieces: vec![],
            selected: vec![],
            need: 0,
            region: None,
        });
        None
    }

    pub(crate) fn legal_defence_choice(&self) -> Vec<Action> {
        let q = self.defence_ask.as_ref().unwrap();
        if !q.pieces.is_empty() {
            return q.pieces.iter().copied().map(Action::Exhaust).collect();
        }
        q.options.iter().map(|&o| Action::Amount(o)).collect()
    }

    pub(crate) fn do_defence_choice(&mut self, a: Action) {
        match a {
            Action::Amount(x) => self.defence_answers.push(x),
            Action::Exhaust(piece) => {
                let q = self.defence_ask.as_ref().unwrap();
                let index = q.pieces.iter().position(|&p| p == piece).unwrap();
                self.defence_answers.push(index as u32);
            }
            _ => unreachable!(),
        }
        self.defence_ask = None;
    }

    fn active_defence(&self, p: u8) -> u32 {
        let a = &self.armies[p as usize];
        let off = a.officers.iter().filter(|o| !o.1).count() as u32;
        let ally: u32 = (0..7)
            .filter(|&i| self.ally_army(i) == p && self.ally_active[i] == 1)
            .map(|i| data().allies[i].strength)
            .sum();
        off + a.regiments as u32 + ally
    }

    /// Rulebook "Region Loss".
    fn region_loss(&mut self, atk: Atk, cas: &mut Cas) {
        let r = atk.region;
        let p = self.regions[r as usize].ctrl.unwrap();
        self.regions_lost += 1;
        // 1. tarnish the Commander's name
        if let Some(c) = self.armies[p as usize].commander.take() {
            self.trophies_lose_half(c);
        }
        // 2. officer rout
        let n = self.armies[p as usize].officers.len();
        let rolls: Vec<u32> = (0..n).map(|_| self.die()).collect();
        let mut k = 0;
        self.armies[p as usize].officers.retain(|_| {
            k += 1;
            rolls[k - 1] != 6
        });
        // 3. governor elimination (the office returns to the unused stack)
        let g = Office::Governor(r);
        if let Some(h) = self.holder(g) {
            self.lost_governors.push(h);
        }
        self.dismiss(g);
        self.offices[g.ix()].in_play = false;
        // 4. restore local authority
        let flag = atk.attacker.and_then(|a| self.attacker_flag(a));
        let reg = &mut self.regions[r as usize];
        reg.ship = false;
        reg.unrest = 0;
        reg.ctrl = None;
        self.gov_order.retain(|&x| x != r);
        reg.dome = true;
        reg.tower = atk.tower.unwrap_or(1);
        reg.flag = flag;
        reg.loot_up = false;
        // Rebellion and Foreign Invasion close orders by default, an Invasion Crisis
        // by this step: every loss closes the region's orders.
        self.close_all(r, cas);
        // 5. company humiliation
        self.set_standing(-(self.regions_lost as i32));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn game() -> State {
        let mut s = State::new(Config {
            players: 4,
            scenario: Scenario::S1710,
            seed: 1,
            ..Config::default()
        })
        .unwrap();
        for r in s.regions.iter_mut() {
            r.flag = None;
            r.ctrl = None;
            r.unrest = 0;
        }
        s.cap = [None; 3];
        s
    }

    /// Rulebook "Region Loss Example": Crisis +3, Maratha attacks Company Bengal.
    #[test]
    fn region_loss_example() {
        let mut s = game();
        s.regions[MARATHA as usize].tower = 2;
        s.regions[MARATHA as usize].dome = true;
        let b = &mut s.regions[BENGAL as usize];
        b.ctrl = Some(2);
        b.tower = 0;
        b.unrest = 3;
        let jagat = data()
            .allies
            .iter()
            .position(|a| a.name == "Jagat Seths")
            .unwrap();
        s.ally_active[jagat] = 1;
        // 2 officers, 2 regiments and the Jagat Seths (2): strength 6 against 8
        s.armies[2] = Army {
            officers: vec![(0, false), (1, false)],
            regiments: 2,
            exhausted_regiments: 0,
            commander: Some(0),
        };
        s.players[0].trophies = 3;
        s.standing = 4;
        s.elephant = Elephant {
            tail: MARATHA,
            head: Some(BENGAL),
        };
        s.crisis(3, None, &mut [false; REGIONS]);
        let b = s.regions[BENGAL as usize];
        assert!(b.ctrl.is_none() && b.dome && b.tower == 1 && b.unrest == 0);
        assert!(!b.loot_up);
        // new empire with Maratha as capital
        let f = b.flag.expect("flag");
        assert_eq!(s.cap[f as usize], Some(MARATHA));
        assert_eq!(s.regions[MARATHA as usize].flag, Some(f));
        // 3 trophies lose 2; the Commander returns to its supply
        assert_eq!(s.players[0].trophies, 1);
        assert_eq!(s.armies[2].commander, None);
        assert!(s.armies[2].officers.len() <= 2);
        // the first region lost lowers Standing by one
        assert_eq!(s.standing, 3);
        assert!(s.region_orders(BENGAL).all(|o| s.orders[o].closed));
    }

    /// Rulebook "Mysore Invades": strength 3 against Hyderabad's 2 (Hyderabad + Madras).
    #[test]
    fn mysore_invades() {
        let mut s = game();
        for (r, t) in [(HYDERABAD, 1), (MADRAS, 1), (MYSORE, 2)] {
            s.regions[r as usize].tower = t;
            s.regions[r as usize].dome = true;
        }
        s.regions[HYDERABAD as usize].flag = Some(0);
        s.regions[MADRAS as usize].flag = Some(0);
        s.cap[0] = Some(HYDERABAD);
        s.elephant = Elephant {
            tail: MYSORE,
            head: Some(HYDERABAD),
        };
        s.crisis(1, Some(2), &mut [false; REGIONS]);
        // a new empire with Mysore as capital that holds Hyderabad
        let f = s.regions[MYSORE as usize].flag.expect("new empire");
        assert_eq!(s.cap[f as usize], Some(MYSORE));
        assert_eq!(s.regions[HYDERABAD as usize].flag, Some(f));
        // Hyderabad was a capital: Madras loses its flag
        assert_eq!(s.regions[MADRAS as usize].flag, None);
        // Imperial Ambitions: the Elephant marches to Mysore
        assert_eq!(s.elephant.tail, MYSORE);
    }

    /// Rulebook "Dividing Loot": 15 pounds, three officers, two regiments.
    /// Pink 2+2+2, Yellow 1+1+1, Blue 1+1, bank 2+2.
    #[test]
    fn dividing_loot() {
        let mut s = game();
        let before: Vec<u32> = s.players.iter().map(|p| p.cash).collect();
        s.divide_loot(0, 15, &[0, 1, 2], 2);
        let got: Vec<u32> = (0..3).map(|i| s.players[i].cash - before[i]).collect();
        assert_eq!(got, vec![6, 3, 2]);
    }
}
