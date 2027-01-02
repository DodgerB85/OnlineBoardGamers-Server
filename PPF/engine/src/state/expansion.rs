use super::*;
use crate::action::MapUnit;
use serde_json::{Value, json};

#[derive(Clone, Copy, Debug, Default, Hash)]
pub(super) enum ExpansionPending {
    #[default]
    None,
    Headline(u8),
    Purchase(u8),
    Augment(u8),
    Activation(u8),
    BattleGroup {
        location: u8,
    },
    JoinGroup {
        location: u8,
    },
    Casualty {
        location: u8,
    },
    PlayContinuation {
        card: u8,
        stage: u8,
        remaining: u8,
    },
    SelfOverthrow {
        location: u8,
    },
    WazirHost {
        wazir: u8,
        action: u8,
    },
    WazirBoost {
        wazir: u8,
        action: u8,
        host: u8,
    },
    Consolidate {
        location: u8,
        left: u8,
    },
    ConsolidateCount {
        location: u8,
        rank: u8,
    },
    Removal {
        empire: Option<Empire>,
        location: Option<u8>,
        left: u8,
    },
    Confidence {
        index: u8,
        left: u8,
    },
    PersianArmies {
        left: u8,
    },
    Overhead {
        index: u8,
    },
    Capability {
        asset: u8,
        stage: u8,
        source: u8,
    },
    Collect {
        left: u8,
        destroy: bool,
    },
    Release {
        owner: u8,
    },
    Reaction {
        asset: u8,
        owner: u8,
    },
    Placement {
        source: RecycleSource,
        left: u8,
    },
    SafeHouse {
        victim: u8,
        spy_card: u8,
        zone: SpyZone,
    },
}

#[derive(Clone)]
pub(super) struct Expansion {
    pub force_pools: [u8; 3],
    pub force_limits: [u8; 3],
    pub capabilities: [Vec<u8>; PLAYERS_MAX],
    pub active: [bool; CARD_COUNT as usize],
    /// (host, augment) pairs in attach order; one Vec keeps `State` small to clone.
    pub augments: Vec<(u8, u8)>,
    pub prisoners: [[u8; PLAYERS_MAX]; PLAYERS_MAX],
    pub famine: bool,
    pub isolated: [bool; LOCATIONS],
    pub weather: u8,
    pub pots: Vec<(u8, u16)>,
    pub wazir_hosts: [Option<u8>; 6],
    pub wazir_used: [bool; 6],
    pub pending: ExpansionPending,
    resume: Vec<(Decision, Pending, ExpansionPending)>,
    activation_offered: [bool; CARD_COUNT as usize],
    pub loyalty_changed: [bool; PLAYERS_MAX],
    pub campaign_removals: [u8; PLAYERS_MAX],
    pub cruelty_discards: u8,
    pub cleanup_row: Option<usize>,
    pub cleanup_resolving: bool,
    pub release_offered: [bool; PLAYERS_MAX],
    pub commerce_earned: bool,
    pub campaign_group: [u8; 2],
    pub deferred_action: Option<Action>,
    pub reaction_checked: bool,
    pub scores: Vec<Value>,
}

impl std::hash::Hash for Expansion {
    fn hash<H: std::hash::Hasher>(&self, h: &mut H) {
        // Exhaustive: a new field fails to compile until it is listed here.
        let Expansion {
            force_pools,
            force_limits,
            capabilities,
            active,
            augments,
            prisoners,
            famine,
            isolated,
            weather,
            pots,
            wazir_hosts,
            wazir_used,
            pending,
            resume,
            activation_offered,
            loyalty_changed,
            campaign_removals,
            cruelty_discards,
            cleanup_row,
            cleanup_resolving,
            release_offered,
            commerce_earned,
            campaign_group,
            deferred_action,
            reaction_checked,
            scores: _,
        } = self;
        (
            force_pools,
            force_limits,
            capabilities,
            active,
            augments,
            prisoners,
            famine,
        )
            .hash(h);
        (
            isolated,
            weather,
            pots,
            wazir_hosts,
            wazir_used,
            pending,
            resume,
        )
            .hash(h);
        (
            activation_offered,
            loyalty_changed,
            campaign_removals,
            cruelty_discards,
        )
            .hash(h);
        (
            cleanup_row,
            cleanup_resolving,
            release_offered,
            commerce_earned,
        )
            .hash(h);
        (campaign_group, deferred_action, reaction_checked).hash(h);
    }
}

impl Expansion {
    pub fn new(full: bool) -> Self {
        Self {
            force_pools: if full { [10, 8, 6] } else { [10; 3] },
            force_limits: if full { [14, 12, 12] } else { [10; 3] },
            capabilities: std::array::from_fn(|_| Vec::new()),
            active: [false; CARD_COUNT as usize],
            augments: Vec::new(),
            prisoners: [[0; PLAYERS_MAX]; PLAYERS_MAX],
            famine: false,
            isolated: [false; LOCATIONS],
            weather: 0,
            pots: Vec::new(),
            wazir_hosts: [None; 6],
            wazir_used: [false; 6],
            pending: ExpansionPending::None,
            resume: Vec::new(),
            activation_offered: [false; CARD_COUNT as usize],
            loyalty_changed: [false; PLAYERS_MAX],
            campaign_removals: [0; PLAYERS_MAX],
            cruelty_discards: 0,
            cleanup_row: None,
            cleanup_resolving: false,
            release_offered: [false; PLAYERS_MAX],
            commerce_earned: false,
            campaign_group: [0; 2],
            deferred_action: None,
            reaction_checked: false,
            scores: Vec::new(),
        }
    }
}

impl State {
    pub(super) fn effective_rank(&self, id: u8) -> u8 {
        (card(id).rank + self.augments_of(id).count() as u8).min(3)
    }

    pub(super) fn has_capability(&self, player: u8, asset: u8) -> bool {
        let id = expansion_id(asset);
        self.expansion.capabilities[player as usize].contains(&id)
            && self.expansion.active[id as usize]
    }

    pub(super) fn discard_augments(&mut self, id: u8) {
        let mut all = std::mem::take(&mut self.expansion.augments);
        all.retain(|&(host, augment)| {
            if host != id {
                return true;
            }
            self.place[augment as usize] = Place::Discard;
            self.discard.push(augment);
            false
        });
        self.expansion.augments = all;
    }

    pub(super) fn augments_of(&self, host: u8) -> impl Iterator<Item = u8> + '_ {
        self.expansion
            .augments
            .iter()
            .filter(move |a| a.0 == host)
            .map(|a| a.1)
    }

    pub(super) fn ruler(&self, location: u8) -> Option<u8> {
        (0..self.players).find(|&p| self.most_units(p, location))
    }

    fn qualifies(&self, player: u8, asset: u8) -> bool {
        let mut stars = [0u8; 4];
        for &id in &self.tableaus[player as usize] {
            stars[card(id).mode as usize] += self.effective_rank(id);
        }
        let [m, i, p, e] = [
            Mode::Military,
            Mode::Intelligence,
            Mode::Political,
            Mode::Economic,
        ]
        .map(|mode| stars[mode as usize]);
        match asset {
            23 => i >= 2 && m >= 1,
            24 | 26 | 45 => e >= 3,
            47 => e >= 4,
            25 => p >= 2 && m >= 2,
            27 => i >= 2 && e >= 1,
            28 => i >= 1 && e >= 2,
            29 => (0..LOCATIONS as u8).any(|l| self.ruler(l) == Some(player)),
            30 | 40 | 48 => m >= 3,
            31 => self.expansion.loyalty_changed[player as usize],
            32 => self.expansion.campaign_removals[player as usize] >= 4,
            33 => p >= 2 && e >= 2,
            35 => self.can_pay_rightmost(player, 2),
            36 => self.starting_loyalty[player as usize],
            37 | 54 => m > 0 && i > 0 && p > 0 && e > 0,
            38 | 39 => i >= 3,
            42 => i >= 4,
            41 => e >= 2 && i >= 2,
            44 => {
                let mut locations = [false; LOCATIONS];
                for &id in &self.tableaus[player as usize] {
                    locations[card(id).location as usize] = true;
                }
                locations.iter().filter(|&&b| b).count() >= 4
            }
            46 | 51 => p >= 3,
            52 => p >= 2 && e >= 1,
            _ => false,
        }
    }

    pub(super) fn score_gains(&self, empire: Empire) -> [u16; PLAYERS_MAX] {
        let sole = (0..self.players)
            .filter(|&p| self.loyalty[p as usize] == empire)
            .count()
            == 1;
        let mut gains = [0; PLAYERS_MAX];
        for p in 0..self.players {
            gains[p as usize] = self.influence(p, empire) as u16
                + if sole && self.loyalty[p as usize] == empire {
                    2
                } else {
                    0
                };
        }
        gains
    }

    pub(super) fn result_key(&self, p: u8) -> (u16, u8, u8) {
        let points = if self.nation_building {
            self.vp[p as usize]
        } else {
            self.winning_empire
                .map(|e| self.influence(p, e) as u16)
                .unwrap_or(0)
        };
        (points, self.military_stars(p), self.rupees[p as usize])
    }

    pub(super) fn vp_winner(&self) -> Option<u8> {
        let mut order: Vec<_> = (0..self.players).collect();
        order.sort_by_key(|&p| std::cmp::Reverse(self.result_key(p)));
        let winner = order[0];
        if order
            .get(1)
            .is_some_and(|&p| self.result_key(p) == self.result_key(winner))
        {
            None
        } else {
            Some(winner)
        }
    }

    pub(super) fn standings(&self) -> Vec<Value> {
        let mut order: Vec<_> = (0..self.players).collect();
        order.sort_by_key(|&p| std::cmp::Reverse(self.result_key(p)));
        let mut place = 1;
        let mut previous = None;
        order
            .into_iter()
            .enumerate()
            .map(|(index, seat)| {
                let key = self.result_key(seat);
                if previous != Some(key) {
                    place = index + 1;
                }
                previous = Some(key);
                json!({"seat":seat,"place":place,"points":key.0,"military":key.1,"rupees":key.2})
            })
            .collect()
    }

    pub(super) fn cube_capacity(&self, player: u8) -> u8 {
        10u8.saturating_sub(
            self.expansion
                .prisoners
                .iter()
                .map(|captor| captor[player as usize])
                .sum(),
        )
    }

    pub(super) fn can_play_units(&self, player: u8, id: u8) -> bool {
        let c = card(id);
        let capacity = self.cube_capacity(player);
        let empire = c.patriot.unwrap_or(self.loyalty[player as usize]);
        let pool = self.expansion.force_pools[empire as usize];
        if matches!(c.mode, Mode::Political | Mode::Intelligence) && capacity == 0 {
            return false;
        }
        if c.slots.contains(&Slot::Informants) && capacity == 0 {
            return false;
        }
        if c.slots.contains(&Slot::Garrison) && pool == 0 {
            return false;
        }
        !matches!(c.mode, Mode::Military | Mode::Economic) || pool > 0
    }

    fn augment_targets(&self, player: u8) -> Vec<u8> {
        self.tableaus[player as usize]
            .iter()
            .copied()
            .filter(|&id| {
                self.effective_rank(id) < 3
                    && match card(id).mode {
                        Mode::Political | Mode::Intelligence => self.cube_capacity(player) > 0,
                        Mode::Military | Mode::Economic => {
                            self.expansion.force_pools[self.loyalty[player as usize] as usize] > 0
                        }
                    }
            })
            .collect()
    }

    pub(super) fn start_scarce_play(&mut self, id: u8, stage: u8, count: u8) -> bool {
        if stage != 2 {
            return false;
        }
        let p = self.current_player();
        let c = card(id);
        let capacity = if matches!(c.mode, Mode::Political | Mode::Intelligence) {
            self.cube_capacity(p)
        } else {
            self.expansion.force_pools[self.loyalty[p as usize] as usize]
        };
        if capacity >= count {
            return false;
        }
        assert!(capacity > 0);
        if c.mode == Mode::Economic {
            self.expansion.pending = ExpansionPending::PlayContinuation {
                card: id,
                stage: 3,
                remaining: count,
            };
        } else {
            let source = match c.mode {
                Mode::Military => RecycleSource::Army(c.location),
                Mode::Political => RecycleSource::Tribe(c.location),
                Mode::Intelligence => RecycleSource::Spy {
                    card: id,
                    zone: SpyZone::Center,
                },
                Mode::Economic => unreachable!(),
            };
            self.expansion.resume.push((
                Decision {
                    player: p,
                    kind: DecisionKind::Consolidate,
                },
                self.pending,
                ExpansionPending::PlayContinuation {
                    card: id,
                    stage: 3,
                    remaining: 0,
                },
            ));
            self.expansion.pending = ExpansionPending::Placement {
                source,
                left: count,
            };
        }
        self.set_decision(p, DecisionKind::Consolidate);
        true
    }

    pub(super) fn campaign_armies(&self, player: u8, location: u8) -> u8 {
        self.armies[self.loyalty[player as usize] as usize][location as usize]
            + if self.has_capability(player, 51) {
                self.tribes[player as usize][location as usize]
            } else {
                0
            }
    }

    pub(super) fn battle_groups(&self, location: u8, moving: bool) -> Vec<Action> {
        let p = self.current_player();
        let max_armies = if moving {
            self.expansion.campaign_group[0]
        } else {
            self.armies[self.loyalty[p as usize] as usize][location as usize]
        };
        let max_tribes = if moving {
            self.expansion.campaign_group[1]
        } else {
            self.tribes[p as usize][location as usize]
        };
        let mut out = Vec::new();
        for armies in 0..=max_armies {
            for tribes in 0..=max_tribes {
                if armies + tribes > 0 {
                    out.push(Action::BattleGroup { armies, tribes });
                }
            }
        }
        out
    }

    pub(super) fn spend_campaign_casualty(&mut self, location: u8) {
        let p = self.current_player();
        if self.has_capability(p, 51) {
            if self.expansion.campaign_group[0] > 0 && self.expansion.campaign_group[1] > 0 {
                self.suspend_expansion(
                    ExpansionPending::Casualty { location },
                    p,
                    DecisionKind::CapabilityAction,
                );
            } else if self.expansion.campaign_group[1] > 0 {
                self.tribes[p as usize][location as usize] -= 1;
                self.expansion.campaign_group[1] -= 1;
                self.expansion.campaign_removals[p as usize] += 1;
                self.check_self_overthrow(location);
            } else {
                self.armies[self.loyalty[p as usize] as usize][location as usize] -= 1;
                self.expansion.campaign_group[0] -= 1;
                self.expansion.campaign_removals[p as usize] += 1;
            }
        } else {
            self.armies[self.loyalty[p as usize] as usize][location as usize] -= 1;
            self.expansion.campaign_removals[p as usize] += 1;
        }
    }

    fn check_self_overthrow(&mut self, location: u8) {
        let p = self.current_player();
        if self.tribes[p as usize][location as usize] == 0
            && self.tableaus[p as usize]
                .iter()
                .any(|&id| card(id).mode == Mode::Political && card(id).location == location)
        {
            self.suspend_expansion(
                ExpansionPending::SelfOverthrow { location },
                p,
                DecisionKind::CapabilityAction,
            );
        }
    }

    pub(super) fn travel_destinations(&self, id: u8) -> Vec<u8> {
        let track = self.track_cards();
        let Some(at) = track.iter().position(|&x| x == id) else {
            return Vec::new();
        };
        if track.len() < 2 {
            return Vec::new();
        }
        let p = self.current_player();
        let adjacent = |from: u8| -> Vec<u8> {
            let pos = track.iter().position(|&x| x == from).unwrap();
            let mut result = vec![
                track[(pos + track.len() - 1) % track.len()],
                track[(pos + 1) % track.len()],
            ];
            if self.has_capability(p, 44) {
                result.extend(
                    track
                        .iter()
                        .copied()
                        .filter(|&x| x != from && card(x).location == card(from).location),
                );
            }
            result.sort_unstable();
            result.dedup();
            result
        };
        let mut result = adjacent(track[at]);
        if self.has_capability(p, 41) {
            for via in result.clone() {
                result.extend(adjacent(via));
            }
        }
        result.retain(|&x| x != id);
        result.sort_unstable();
        result.dedup();
        result
    }

    pub(super) fn expansion_turn_actions(&self) -> Vec<Action> {
        let p = self.current_player();
        let mut out = Vec::new();
        for &id in &self.expansion.capabilities[p as usize] {
            let asset = expansion_asset(id).unwrap();
            if !self.expansion.active[id as usize] && self.qualifies(p, asset) {
                out.push(Action::Activate(id));
            }
            if self.paid_actions < 2
                && self.has_capability(p, asset)
                && self.capability_usable(p, asset)
            {
                out.push(Action::Capability(id));
            }
        }
        if self.has_capability(p, 48) && self.paid_actions >= 2 {
            out.extend(
                self.hands[p as usize]
                    .iter()
                    .map(|&card| Action::Discard { card }),
            );
        }
        if self.wazirs_enabled {
            for w in 0..6 {
                let id = WAZIR_FIRST + w as u8;
                if self.ruler(card(id).location) != Some(p)
                    || self.expansion.wazir_used[w]
                    || (self.expansion.famine && card(id).location == 5)
                {
                    continue;
                }
                if !self.tableaus[p as usize]
                    .iter()
                    .any(|&host| !self.used_cards[host as usize])
                {
                    continue;
                }
                if (self.paid_actions < 2 || self.regime == Mode::Political)
                    && self.can_pay_rightmost(p, 2)
                    && self.tableaus[p as usize]
                        .iter()
                        .any(|&host| self.consolidate_host(p, host))
                {
                    out.push(Action::Wazir {
                        card: id,
                        action: 0,
                    });
                }
                let mode = if w == 0 || w == 3 {
                    wazir_mode(w)
                } else {
                    Mode::Political
                };
                if (self.paid_actions < 2 || mode == self.regime)
                    && match w {
                        0 => {
                            self.expansion.weather == 0
                                && self.ability_available(p, id, Ability::Campaign)
                        }
                        3 => self.ability_available(p, id, Ability::Travel),
                        _ => self.can_pay_rightmost(p, 6),
                    }
                {
                    out.push(Action::Wazir {
                        card: id,
                        action: 1,
                    });
                }
            }
        }
        for owner in 0..self.players {
            if self.expansion.prisoners[p as usize][owner as usize] > 0 {
                for &id in &self.tableaus[p as usize] {
                    out.push(Action::Release { owner, card: id });
                }
            }
        }
        out
    }

    fn capability_usable(&self, p: u8, asset: u8) -> bool {
        match asset {
            25 => {
                self.tribes[p as usize].iter().any(|&n| n > 0)
                    && self.expansion.force_pools[self.loyalty[p as usize] as usize] > 0
            }
            26 => self.can_pay_rightmost(p, 2) && self.cube_capacity(p) > 0,
            27 => self.tableaus[p as usize]
                .iter()
                .any(|&id| self.can_pay_rightmost(p, self.effective_rank(id) * 2)),
            28 => {
                !self.tableaus[p as usize].is_empty()
                    && self.can_pay_rightmost(p, 2)
                    && self.cube_capacity(p) > 0
            }
            29 => self.tableaus[p as usize].iter().any(|&id| {
                (0..self.players).any(|q| q != p && self.spies[id as usize].count_of(q) > 0)
            }),
            30 => !self.tableaus_with_spy(p).is_empty() && self.any_money(),
            _ => false,
        }
    }

    pub(super) fn apply_expansion_turn(&mut self, action: Action) -> bool {
        match action {
            Action::Activate(id) => {
                self.activate(id, self.current_player());
                true
            }
            Action::Capability(id) => {
                self.paid_actions += 1;
                self.expansion.pending = ExpansionPending::Capability {
                    asset: expansion_asset(id).unwrap(),
                    stage: 0,
                    source: 0,
                };
                self.set_decision(self.current_player(), DecisionKind::CapabilityAction);
                true
            }
            Action::Wazir { card, action } => {
                self.expansion.pending = ExpansionPending::WazirHost {
                    wazir: card,
                    action,
                };
                self.set_decision(self.current_player(), DecisionKind::WazirHost);
                true
            }
            Action::Release { owner, card } => {
                let p = self.decision.player;
                self.expansion.prisoners[p as usize][owner as usize] -= 1;
                self.place_spy(owner, card, SpyZone::Center);
                true
            }
            _ => false,
        }
    }

    pub(super) fn apply_optional_expansion(&mut self, action: Action) -> bool {
        if self.expansion.reaction_checked || self.expansion.deferred_action.is_some() {
            return false;
        }
        let asset = match self.decision.kind {
            DecisionKind::TravelStart
            | DecisionKind::CounterTarget
            | DecisionKind::BribeSide
            | DecisionKind::AssassinSpy
                if action != Action::Done =>
            {
                39
            }
            DecisionKind::CampaignCount => 38,
            DecisionKind::CampaignMove if action == Action::Done => 38,
            _ => return false,
        };
        let actor = self.current_player();
        for p in 0..self.players {
            if p == actor || !self.has_capability(p, asset) {
                continue;
            }
            if (asset == 38 && !self.can_pay_rightmost(p, 2))
                || (asset == 39 && self.spy_sources(p).is_empty())
            {
                continue;
            }
            self.expansion.deferred_action = Some(action);
            self.suspend_expansion(
                ExpansionPending::Reaction { asset, owner: p },
                p,
                DecisionKind::Reaction,
            );
            return true;
        }
        self.expansion.reaction_checked = true;
        false
    }

    fn apply_reaction(&mut self, asset: u8, owner: u8, action: Action) {
        let accepted = action != Action::No;
        if accepted {
            if asset == 38 {
                assert!(self.pay_rightmost(owner, 2));
            }
            if asset == 39
                && let Action::Spy { card, zone } = action
            {
                self.remove_spy(owner, card, zone);
            }
            if asset == 23 || asset == 40 {
                let actor = self.current_player();
                if self.rupees[actor as usize] > 0 {
                    self.rupees[actor as usize] -= 1;
                    self.gain(owner, 1);
                }
                self.resume_expansion();
                return;
            }
        }
        let deferred = self.expansion.deferred_action.take();
        self.resume_expansion();
        self.expansion.reaction_checked = true;
        if accepted {
            self.pending = Pending::None;
            self.set_decision(self.current_player(), DecisionKind::Turn);
            self.events.push(format!("action cancelled {}", asset));
        } else if let Some(action) = deferred {
            self.apply_unchecked(action);
        }
    }

    pub(super) fn opening_claim(&mut self) {
        let p = self.current_player();
        if self.has_capability(p, 46) && self.rupees[p as usize] == 0 && self.any_money() {
            self.suspend_expansion(
                ExpansionPending::Collect {
                    left: 2,
                    destroy: false,
                },
                p,
                DecisionKind::CapabilityAction,
            );
        }
    }

    pub(super) fn finish_commerce_reaction(&mut self, location: u8) {
        if !self.expansion.commerce_earned {
            return;
        }
        let asset = if location == 1 || location == 2 {
            23
        } else if location == 3 || location == 5 {
            40
        } else {
            return;
        };
        let actor = self.current_player();
        if let Some(p) = (0..self.players).find(|&p| p != actor && self.has_capability(p, asset)) {
            self.suspend_expansion(
                ExpansionPending::Reaction { asset, owner: p },
                p,
                DecisionKind::Reaction,
            );
        }
    }

    fn activate(&mut self, id: u8, owner: u8) {
        if expansion_asset(id) == Some(35) {
            assert!(self.pay_rightmost(owner, 2));
        }
        self.expansion.active[id as usize] = true;
        self.expansion.activation_offered[id as usize] = true;
        self.events
            .push(format!("capability activated {} {}", owner, id));
    }

    /// Owner ruling: a Consolidate host needs rank 1+, or Badal to boost it
    /// there, since J4.1 caps the units at the host's rank.
    fn consolidate_host(&self, p: u8, host: u8) -> bool {
        !self.used_cards[host as usize]
            && (self.effective_rank(host) > 0 || (self.badal_enabled && self.badal[p as usize] > 0))
    }

    /// Owner ruling: an activation is not offered mid-action when taking it
    /// (Koh-i-Noor's payment) would leave the action in progress unaffordable.
    fn activation_leaves_a_choice(&self, id: u8, owner: u8) -> bool {
        let mut after = self.clone();
        after.activate(id, owner);
        // A Wazir action is chosen with its price in hand but paid for later.
        let owed = match self.expansion.pending {
            ExpansionPending::WazirHost { wazir, action }
            | ExpansionPending::WazirBoost { wazir, action, .. } => {
                match (action, wazir - WAZIR_FIRST) {
                    (0, _) => 2,
                    (_, 0 | 3) => 0,
                    _ => 6,
                }
            }
            _ => 0,
        };
        // A hand-sale buyer has offered a price paid on the seller's acceptance.
        let buyer_can_pay = match self.pending {
            Pending::HandSale { price, .. } => {
                after.rupees[self.current_player() as usize] >= price
            }
            _ => true,
        };
        // Battle groups change how a campaign counts its force and casualties;
        // a campaign that began without them finishes without them.
        let campaign = matches!(
            self.pending,
            Pending::CampaignMove { .. }
                | Pending::CampaignCount { .. }
                | Pending::CampaignAttack { .. }
                | Pending::Overthrow { .. }
                | Pending::CampaignConsent { .. }
        );
        if expansion_asset(id) == Some(51) && campaign {
            return false;
        }
        // An ability waiting on its Badal boost must still have a target after paying.
        let ability_still_usable = match self.pending {
            Pending::Ability { card, ability, .. } => {
                after.ability_available(self.current_player(), card, ability)
            }
            _ => true,
        };
        !after.legal_actions().is_empty()
            && after.can_pay_rightmost(self.decision.player, owed)
            && buyer_can_pay
            && ability_still_usable
    }

    fn suspend_expansion(&mut self, pending: ExpansionPending, actor: u8, kind: DecisionKind) {
        self.expansion
            .resume
            .push((self.decision, self.pending, self.expansion.pending));
        self.expansion.pending = pending;
        self.set_decision(actor, kind);
    }

    fn resume_expansion(&mut self) {
        self.expansion.pending = ExpansionPending::None;
        if let Some((decision, pending, expansion)) = self.expansion.resume.pop() {
            self.decision = decision;
            self.pending = pending;
            self.expansion.pending = expansion;
        } else {
            self.pending = Pending::None;
            self.set_decision(self.current_player(), DecisionKind::Turn);
        }
        if let ExpansionPending::PlayContinuation {
            card,
            stage,
            remaining: 0,
        } = self.expansion.pending
        {
            self.expansion.pending = ExpansionPending::None;
            self.advance_play(card, stage);
            return;
        }
        if !self.expansion.cleanup_resolving
            && self.payment_queue.is_empty()
            && self.interrupt_resume.is_none()
            && self.leveraged_queue.is_empty()
            && self.expansion.cleanup_row.is_some()
            && self.expansion.resume.is_empty()
            && matches!(self.expansion.pending, ExpansionPending::None)
        {
            self.continue_end_turn();
        }
    }

    pub(super) fn reset_activation_windows(&mut self) {
        for p in 0..self.players {
            for &id in &self.expansion.capabilities[p as usize] {
                if !self.expansion.active[id as usize] {
                    self.expansion.activation_offered[id as usize] = false;
                }
            }
        }
    }

    pub(super) fn check_prisoner_release(&mut self) {
        if self.over
            || self.setup_done < self.players
            || matches!(
                self.expansion.pending,
                ExpansionPending::Release { .. }
                    | ExpansionPending::Activation(_)
                    | ExpansionPending::Reaction { .. }
            )
        {
            return;
        }
        for p in 0..self.players {
            if self.expansion.release_offered[p as usize] || self.tableaus[p as usize].is_empty() {
                continue;
            }
            if let Some(owner) =
                (0..self.players).find(|&q| self.expansion.prisoners[p as usize][q as usize] > 0)
            {
                self.expansion.release_offered[p as usize] = true;
                self.suspend_expansion(
                    ExpansionPending::Release { owner },
                    p,
                    DecisionKind::CapabilityAction,
                );
                return;
            }
        }
    }

    pub(super) fn check_capability_activation(&mut self) {
        if self.over
            || self.setup_done < self.players
            || matches!(
                self.decision.kind,
                DecisionKind::Reaction
                    | DecisionKind::ExpansionPurchase
                    | DecisionKind::AugmentTarget
                    | DecisionKind::Headline
            )
            || matches!(self.expansion.pending, ExpansionPending::Activation(_))
        {
            return;
        }
        for p in 0..self.players {
            for k in 0..self.expansion.capabilities[p as usize].len() {
                let id = self.expansion.capabilities[p as usize][k];
                if self.expansion.active[id as usize] {
                    continue;
                }
                let qualifies = self.qualifies(p, expansion_asset(id).unwrap());
                if !qualifies {
                    self.expansion.activation_offered[id as usize] = false;
                }
                if qualifies && !self.expansion.activation_offered[id as usize] {
                    if !self.activation_leaves_a_choice(id, p) {
                        continue; // offered again once the action in progress is over
                    }
                    self.expansion.activation_offered[id as usize] = true;
                    self.suspend_expansion(
                        ExpansionPending::Activation(id),
                        p,
                        DecisionKind::CapabilityAction,
                    );
                    return;
                }
            }
        }
    }

    pub(super) fn purchase_expansion(&mut self, id: u8) -> bool {
        if is_headline(id) {
            self.headline_removed();
            self.discard.push(id);
            self.expansion.pending = ExpansionPending::Headline(id);
            self.set_decision(self.current_player(), DecisionKind::Headline);
            true
        } else if is_capability(id) {
            self.expansion.pending = ExpansionPending::Purchase(id);
            self.set_decision(self.current_player(), DecisionKind::ExpansionPurchase);
            true
        } else {
            false
        }
    }

    pub(super) fn expansion_actions(&self) -> Vec<Action> {
        let p = self.decision.player;
        let mut out = Vec::new();
        match self.expansion.pending {
            ExpansionPending::Headline(_) => vec![Action::Yes, Action::No],
            ExpansionPending::Purchase(_)=>{let mut out=vec![Action::Yes];if !self.augment_targets(p).is_empty(){out.push(Action::No);}out},
            ExpansionPending::Augment(_)=>self.augment_targets(p).into_iter().map(Action::Augment).collect(),
            ExpansionPending::Activation(_) => vec![Action::Yes, Action::No],
            ExpansionPending::BattleGroup { location } => self.battle_groups(location, false),
            ExpansionPending::JoinGroup { location } => self.battle_groups(location,false).into_iter().filter(|a|matches!(a,Action::BattleGroup{armies,tribes} if *armies>=self.expansion.campaign_group[0]&&*tribes>=self.expansion.campaign_group[1])).collect(),
            ExpansionPending::ConsolidateCount{rank,..}=>(1..=rank).filter(|&n|self.can_pay_rightmost(p,n*2)).map(Action::Amount).collect(),
            ExpansionPending::Casualty { location } => {
                let mut out = Vec::new();
                if self.expansion.campaign_group[0] > 0 {
                    out.push(Action::Recycle(RecycleSource::Army(location)));
                }
                if self.expansion.campaign_group[1] > 0 {
                    out.push(Action::Recycle(RecycleSource::Tribe(location)));
                }
                out
            }
            ExpansionPending::PlayContinuation{card:id,..}=>connections_at(card(id).location).map(Action::Connection).collect(),
            ExpansionPending::SelfOverthrow { location } => self.tableaus[p as usize].iter().copied().filter(|&id|card(id).mode==Mode::Political&&card(id).location==location).map(Action::Card).collect(),
            // A rank-0 Consolidate host must be boosted to place anything.
            ExpansionPending::WazirBoost { host, action, .. } => (u8::from(action == 0 && self.effective_rank(host) == 0)..=(3 - self.effective_rank(host))
                .min(self.badal[p as usize]))
                .map(Action::Amount)
                .collect(),
            ExpansionPending::WazirHost { action, .. } => self.tableaus[p as usize]
                .iter()
                .filter(|&&id| !self.used_cards[id as usize])
                .filter(|&&id| action != 0 || self.consolidate_host(p, id))
                .copied()
                .map(Action::Card)
                .collect(),
            ExpansionPending::Consolidate { location,left } => {if left>0{self.placement_actions(p,Some(location))}else{vec![Action::Done]}},
            ExpansionPending::Removal {
                empire,
                location,
                left,
            } => {
                if left > 0 {
                    out.extend(
                        self.map_units()
                            .into_iter()
                            .filter(|&unit| match unit {
                                MapUnit::Army {
                                    empire: e,
                                    location: l,
                                } => {
                                    empire.is_none_or(|x| x == e) && location.is_none_or(|x| x == l)
                                }
                                MapUnit::Road {
                                    empire: e,
                                    connection,
                                } => {
                                    empire.is_none_or(|x| x == e)
                                        && location.is_none_or(|x| {
                                            connections_at(x).any(|c| c == connection)
                                        })
                                }
                                MapUnit::Tribe { location: l, .. } => {
                                    empire.is_none() && location.is_none_or(|x| x == l)
                                }
                            })
                            .map(Action::RemoveUnit),
                    );
                }
                if out.is_empty() {
                    out.push(Action::Done);
                }
                out
            }
            ExpansionPending::Confidence { left, .. } => {
                if left > 0 {
                    out.extend(
                        self.hands[p as usize]
                            .iter()
                            .map(|&card| Action::Discard { card }),
                    );
                } else {
                    out.push(Action::Done);
                }
                out
            }
            ExpansionPending::PersianArmies { left } => {
                if left > 0 && self.expansion.force_pools[self.loyalty[p as usize] as usize] > 0 {
                    out.push(Action::Yes);
                }
                out.push(Action::No);
                out
            }
            ExpansionPending::Overhead { .. } => {
                for &id in &self.expansion.capabilities[p as usize] {
                    out.push(Action::Card(id));
                }
                if self.can_pay_rightmost(p, self.expansion.capabilities[p as usize].len() as u8) {
                    out.push(Action::Yes);
                }
                out
            }
            ExpansionPending::Capability {
                asset,
                stage,
                source,
            } => self.capability_actions(p, asset, stage, source),
            ExpansionPending::Collect { left, .. } => {
                if left > 0 {
                    out.extend(self.money_sources());
                }
                if out.is_empty() {
                    out.push(Action::Done);
                }
                out
            }
            ExpansionPending::Reaction { asset, owner } => {
                out.push(Action::No);
                match asset {
                    38 => {
                        if self.can_pay_rightmost(owner, 2) {
                            out.push(Action::Yes);
                        }
                    }
                    39 => out.extend(self.spy_sources(owner)),
                    _ => out.push(Action::Yes),
                };
                out
            }
            ExpansionPending::Placement { source, left } => {
                if left == 0 {
                    out.push(Action::Done);
                } else {
                    let free = if matches!(source, RecycleSource::Army(_) | RecycleSource::Road(_))
                    {
                        self.free_cylinders(p)
                    } else {
                        self.free_cubes(p)
                    };
                    if free > 0 {
                        out.push(Action::Yes);
                    } else {
                        out.extend(
                            if matches!(source, RecycleSource::Army(_) | RecycleSource::Road(_)) {
                                self.cylinder_sources(p)
                            } else {
                                self.recycle_sources(p)
                            }
                            .into_iter()
                            .map(Action::Recycle),
                        );
                    }
                }
                out
            }
            ExpansionPending::SafeHouse { .. } => self.tableaus[p as usize]
                .iter()
                .copied()
                .map(Action::Card)
                .collect(),
            ExpansionPending::Release { owner } => {
                let mut out: Vec<_> = self.tableaus[p as usize]
                    .iter()
                    .map(|&card| Action::Release { owner, card })
                    .collect();
                out.push(Action::No);
                out
            }
            ExpansionPending::None => vec![Action::Done],
        }
    }

    fn placement_actions(&self, player: u8, location: Option<u8>) -> Vec<Action> {
        let mut out = Vec::new();
        for loc in 0..LOCATIONS as u8 {
            if location.is_none_or(|l| l == loc) {
                if self.cube_capacity(player) > 0 {
                    out.push(Action::PlaceUnit(RecycleSource::Tribe(loc)));
                }
                if self.expansion.force_pools[self.loyalty[player as usize] as usize] > 0 {
                    out.push(Action::PlaceUnit(RecycleSource::Army(loc)));
                }
            }
        }
        if self.expansion.force_pools[self.loyalty[player as usize] as usize] > 0 {
            for c in 0..CONNECTIONS as u8 {
                if location.is_none_or(|l| connections_at(l).any(|x| x == c)) {
                    out.push(Action::PlaceUnit(RecycleSource::Road(c)));
                }
            }
        }
        for cards in &self.tableaus[..self.players as usize] {
            for &id in cards {
                if self.cube_capacity(player) > 0 && location.is_none_or(|l| card(id).location == l)
                {
                    out.push(Action::PlaceUnit(RecycleSource::Spy {
                        card: id,
                        zone: SpyZone::Center,
                    }));
                }
            }
        }
        out
    }

    fn capability_actions(&self, p: u8, asset: u8, stage: u8, _source: u8) -> Vec<Action> {
        match asset {
            0 => connections_at(card(stage).location)
                .map(Action::Connection)
                .collect(),
            25 => (0..LOCATIONS as u8)
                .filter(|&l| self.tribes[p as usize][l as usize] > 0)
                .map(Action::Location)
                .collect(),
            26 if self.can_pay_rightmost(p, 2) => vec![Action::Location(2), Action::Location(4)],
            26 => Vec::new(),
            27 => self.tableaus[p as usize]
                .iter()
                .filter(|&&id| self.can_pay_rightmost(p, self.effective_rank(id) * 2))
                .copied()
                .map(Action::Card)
                .collect(),
            28 if self.can_pay_rightmost(p, 2) => self.tableaus[p as usize]
                .iter()
                .copied()
                .map(Action::Card)
                .collect(),
            28 => Vec::new(),
            29 => self.tableaus[p as usize]
                .iter()
                .flat_map(|&id| {
                    (0..self.players)
                        .filter(move |&q| q != p)
                        .flat_map(move |q| {
                            self.zones_of(q, id)
                                .into_iter()
                                .map(move |zone| Action::Capture {
                                    player: q,
                                    card: id,
                                    zone,
                                })
                        })
                })
                .collect(),
            30 if stage == 0 => self.spy_sources(p),
            _ => vec![Action::Done],
        }
    }

    fn zones_of(&self, owner: u8, id: u8) -> Vec<SpyZone> {
        let s = self.spies[id as usize];
        [
            (SpyZone::Center, s.center[owner as usize]),
            (SpyZone::Patriot, s.patriot[owner as usize]),
            (SpyZone::Prize, s.prize[owner as usize]),
        ]
        .into_iter()
        .filter(|&(_, n)| n > 0)
        .map(|(z, _)| z)
        .collect()
    }
    fn spy_sources(&self, owner: u8) -> Vec<Action> {
        self.tableaus
            .iter()
            .flatten()
            .flat_map(|&id| {
                self.zones_of(owner, id)
                    .into_iter()
                    .map(move |zone| Action::Spy { card: id, zone })
            })
            .collect()
    }
    fn money_sources(&self) -> Vec<Action> {
        let mut out = Vec::new();
        for p in 0..self.players {
            if self.rupees[p as usize] > 0 {
                out.push(Action::Player(p));
            }
        }
        for (r, c, _) in self.market_cards() {
            if self.market_rupees[r as usize][c as usize] > 0 {
                out.push(Action::Market { row: r, col: c });
            }
        }
        out
    }
    fn any_money(&self) -> bool {
        !self.money_sources().is_empty()
    }
    fn map_units(&self) -> Vec<MapUnit> {
        let mut out = Vec::new();
        for l in 0..LOCATIONS as u8 {
            for p in 0..self.players {
                if self.tribes[p as usize][l as usize] > 0 {
                    out.push(MapUnit::Tribe {
                        player: p,
                        location: l,
                    });
                }
            }
            for e in [Empire::Britain, Empire::Russia, Empire::Afghan] {
                if self.armies[e as usize][l as usize] > 0 {
                    out.push(MapUnit::Army {
                        empire: e,
                        location: l,
                    });
                }
            }
        }
        for c in 0..CONNECTIONS as u8 {
            for e in [Empire::Britain, Empire::Russia, Empire::Afghan] {
                if self.roads[e as usize][c as usize] > 0 {
                    out.push(MapUnit::Road {
                        empire: e,
                        connection: c,
                    });
                }
            }
        }
        out
    }

    pub(super) fn apply_expansion(&mut self, action: Action) {
        let p = self.decision.player;
        match self.expansion.pending {
            ExpansionPending::Headline(id) => {
                if action == Action::Yes {
                    self.resolve_headline(id);
                } else {
                    self.resume_expansion();
                }
            }
            ExpansionPending::Purchase(id) => {
                if action == Action::Yes {
                    self.expansion.capabilities[p as usize].push(id);
                    self.place[id as usize] = Place::Tableau(p);
                    self.expansion.pending = ExpansionPending::None;
                    self.set_decision(p, DecisionKind::Turn);
                } else {
                    self.expansion.pending = ExpansionPending::Augment(id);
                    self.set_decision(p, DecisionKind::AugmentTarget);
                }
            }
            ExpansionPending::Augment(id) => {
                let Action::Augment(host) = action else {
                    return;
                };
                self.expansion.augments.push((host, id));
                self.place[id as usize] = Place::Tableau(p);
                let c = card(host);
                let source = match c.mode {
                    Mode::Military => RecycleSource::Army(c.location),
                    Mode::Political => RecycleSource::Tribe(c.location),
                    Mode::Intelligence => RecycleSource::Spy {
                        card: host,
                        zone: SpyZone::Center,
                    },
                    Mode::Economic => {
                        self.expansion.pending = ExpansionPending::Capability {
                            asset: 0,
                            stage: host,
                            source: 0,
                        };
                        self.set_decision(p, DecisionKind::Consolidate);
                        return;
                    }
                };
                self.expansion.pending = ExpansionPending::Placement { source, left: 1 };
                self.set_decision(p, DecisionKind::Consolidate);
            }
            ExpansionPending::Activation(id) => {
                if action == Action::Yes {
                    self.activate(id, p);
                }
                self.resume_expansion();
            }
            ExpansionPending::JoinGroup { location } => {
                let Action::BattleGroup { armies, tribes } = action else {
                    return;
                };
                self.expansion.campaign_group = [armies, tribes];
                self.expansion.pending = ExpansionPending::None;
                self.begin_campaign_attack(location, p);
            }
            ExpansionPending::ConsolidateCount { location, .. } => {
                let Action::Amount(n) = action else {
                    return;
                };
                assert!(self.pay_rightmost(p, n * 2));
                self.expansion.pending = ExpansionPending::Consolidate { location, left: n };
            }
            ExpansionPending::BattleGroup { location } => {
                let Action::BattleGroup { armies, tribes } = action else {
                    return;
                };
                self.expansion.campaign_group = [armies, tribes];
                self.expansion.pending = ExpansionPending::None;
                self.pending = Pending::CampaignMove {
                    card: self.campaign_acting,
                    location,
                };
                self.set_decision(p, DecisionKind::CampaignMove);
            }
            ExpansionPending::Casualty { location } => {
                if let Action::Recycle(source) = action {
                    match source {
                        RecycleSource::Army(_) => {
                            self.armies[self.loyalty[p as usize] as usize][location as usize] -= 1;
                            self.expansion.campaign_group[0] -= 1;
                        }
                        RecycleSource::Tribe(_) => {
                            self.tribes[p as usize][location as usize] -= 1;
                            self.expansion.campaign_group[1] -= 1;
                        }
                        _ => unreachable!(),
                    }
                    self.expansion.campaign_removals[p as usize] += 1;
                }
                self.resume_expansion();
                if matches!(action, Action::Recycle(RecycleSource::Tribe(_))) {
                    self.check_self_overthrow(location);
                }
            }
            ExpansionPending::PlayContinuation {
                card,
                stage,
                remaining,
            } => {
                let Action::Connection(connection) = action else {
                    return;
                };
                self.expansion.resume.push((
                    Decision {
                        player: p,
                        kind: DecisionKind::Consolidate,
                    },
                    self.pending,
                    ExpansionPending::PlayContinuation {
                        card,
                        stage,
                        remaining: remaining - 1,
                    },
                ));
                self.expansion.pending = ExpansionPending::Placement {
                    source: RecycleSource::Road(connection),
                    left: 1,
                };
            }
            ExpansionPending::SelfOverthrow { .. } => {
                let Action::Card(id) = action else {
                    return;
                };
                self.discard_tableau_card(p, id);
                self.resume_expansion();
            }
            ExpansionPending::WazirHost {
                wazir,
                action: w_action,
            } => {
                let Action::Card(host) = action else {
                    return;
                };
                let w = (wazir - WAZIR_FIRST) as usize;
                self.used_cards[host as usize] = true;
                self.expansion.wazir_hosts[w] = Some(host);
                self.expansion.wazir_used[w] = true;
                let mode = if w_action == 0 || !(w == 0 || w == 3) {
                    Mode::Political
                } else {
                    wazir_mode(w)
                };
                if mode != self.regime {
                    self.paid_actions += 1;
                }
                if self.badal_enabled
                    && self.effective_rank(host) < 3
                    && self.badal[p as usize] > 0
                    && (w_action == 0 || w == 0 || w == 3)
                {
                    self.expansion.pending = ExpansionPending::WazirBoost {
                        wazir,
                        action: w_action,
                        host,
                    };
                    self.set_decision(p, DecisionKind::CapabilityAction);
                } else {
                    self.execute_wazir(wazir, w_action, self.effective_rank(host));
                }
            }
            ExpansionPending::WazirBoost {
                wazir,
                action: w_action,
                host,
            } => {
                let Action::Amount(n) = action else {
                    return;
                };
                self.badal[p as usize] -= n;
                self.badal_bank += n;
                self.execute_wazir(wazir, w_action, self.effective_rank(host) + n);
            }
            ExpansionPending::Consolidate { location, left } => match action {
                Action::Done => self.resume_expansion(),
                Action::PlaceUnit(source) => {
                    self.expansion.resume.push((
                        Decision {
                            player: p,
                            kind: DecisionKind::Consolidate,
                        },
                        self.pending,
                        ExpansionPending::Consolidate {
                            location,
                            left: left - 1,
                        },
                    ));
                    self.expansion.pending = ExpansionPending::Placement { source, left: 1 };
                }
                _ => {}
            },
            ExpansionPending::Placement { source, left } => match action {
                Action::Yes => {
                    self.place_source(p, source);
                    if left > 1 {
                        self.expansion.pending = ExpansionPending::Placement {
                            source,
                            left: left - 1,
                        };
                    } else {
                        self.resume_expansion();
                    }
                }
                Action::Recycle(source) => {
                    self.remove_recycle_source(p, source);
                }
                Action::Done => self.resume_expansion(),
                _ => {}
            },
            ExpansionPending::Removal {
                empire,
                location,
                left,
            } => {
                if let Action::RemoveUnit(unit) = action {
                    match unit {
                        MapUnit::Army { empire, location } => {
                            self.armies[empire as usize][location as usize] -= 1
                        }
                        MapUnit::Road { empire, connection } => {
                            self.roads[empire as usize][connection as usize] -= 1
                        }
                        MapUnit::Tribe { player, location } => {
                            self.tribes[player as usize][location as usize] -= 1
                        }
                    };
                    if left > 1 {
                        self.expansion.pending = ExpansionPending::Removal {
                            empire,
                            location,
                            left: left - 1,
                        };
                        return;
                    }
                }
                self.resume_expansion();
            }
            ExpansionPending::Confidence { index, left } => {
                if let Action::Discard { card: id } = action {
                    self.hands[p as usize].retain(|&c| c != id);
                    self.place[id as usize] = Place::Discard;
                    self.discard.push(id);
                    if left > 1 {
                        self.expansion.pending = ExpansionPending::Confidence {
                            index,
                            left: left - 1,
                        };
                        return;
                    }
                }
                self.next_confidence(index + 1);
            }
            ExpansionPending::PersianArmies { left } => {
                if action == Action::Yes {
                    self.expansion.pending = ExpansionPending::None;
                    self.expansion.resume.push((
                        Decision {
                            player: p,
                            kind: DecisionKind::EventChoice,
                        },
                        self.pending,
                        ExpansionPending::PersianArmies { left: left - 1 },
                    ));
                    self.expansion.pending = ExpansionPending::Placement {
                        source: RecycleSource::Army(1),
                        left: 1,
                    };
                } else {
                    self.resume_expansion();
                }
            }
            ExpansionPending::Overhead { index, .. } => {
                if let Action::Card(id) = action {
                    self.discard_capability(p, id);
                    if self.expansion.capabilities[p as usize].is_empty() {
                        self.next_overhead(index + 1);
                    }
                } else if action == Action::Yes {
                    assert!(
                        self.pay_rightmost(p, self.expansion.capabilities[p as usize].len() as u8)
                    );
                    self.next_overhead(index + 1);
                }
            }
            ExpansionPending::Capability {
                asset,
                stage,
                source,
            } => self.apply_capability(p, asset, stage, source, action),
            ExpansionPending::Collect { left, destroy } => {
                let mut removed = false;
                match action {
                    Action::Player(q) => {
                        self.rupees[q as usize] -= 1;
                        removed = true;
                    }
                    Action::Market { row, col } => {
                        self.market_rupees[row as usize][col as usize] -= 1;
                        removed = true;
                    }
                    _ => {}
                }
                if removed && !destroy {
                    self.gain(p, 1);
                }
                if removed && left > 1 && self.any_money() {
                    self.expansion.pending = ExpansionPending::Collect {
                        left: left - 1,
                        destroy,
                    };
                } else {
                    self.resume_expansion();
                }
            }
            ExpansionPending::Reaction { asset, owner } => {
                self.apply_reaction(asset, owner, action)
            }
            ExpansionPending::SafeHouse {
                victim,
                spy_card,
                zone,
            } => {
                let Action::Card(dest) = action else {
                    return;
                };
                self.remove_spy(p, spy_card, zone);
                self.place_spy(p, dest, SpyZone::Center);
                self.expansion.pending = ExpansionPending::None;
                self.finish_assassination(victim);
            }
            ExpansionPending::Release { owner } => {
                if let Action::Release {
                    owner: released,
                    card,
                } = action
                {
                    self.expansion.prisoners[p as usize][released as usize] -= 1;
                    self.place_spy(released, card, SpyZone::Center);
                    if let Some(next) = (0..self.players)
                        .find(|&q| self.expansion.prisoners[p as usize][q as usize] > 0)
                    {
                        self.expansion.pending = ExpansionPending::Release { owner: next };
                    } else {
                        self.resume_expansion();
                    }
                } else {
                    let _ = owner;
                    self.resume_expansion();
                }
            }
            ExpansionPending::None => self.resume_expansion(),
        }
    }

    fn execute_wazir(&mut self, wazir: u8, action: u8, rank: u8) {
        let p = self.current_player();
        let w = (wazir - WAZIR_FIRST) as usize;
        self.expansion.reaction_checked = false;
        if action == 0 {
            self.expansion.pending = ExpansionPending::ConsolidateCount {
                location: card(wazir).location,
                rank,
            };
            self.set_decision(p, DecisionKind::Consolidate);
        } else if w == 0 || w == 3 {
            self.expansion.pending = ExpansionPending::None;
            self.dispatch_ability(
                wazir,
                if w == 0 {
                    Ability::Campaign
                } else {
                    Ability::Travel
                },
                rank,
            );
        } else {
            assert!(self.pay_rightmost(p, 6));
            self.regime = wazir_mode(w);
            self.resume_expansion();
        }
    }

    fn place_source(&mut self, p: u8, source: RecycleSource) {
        match source {
            RecycleSource::Tribe(l) => self.place_tribe(p, l),
            RecycleSource::Army(l) => self.place_army(self.loyalty[p as usize], l),
            RecycleSource::Road(c) => self.place_road(self.loyalty[p as usize], c),
            RecycleSource::Spy { card, zone } => self.place_spy(p, card, zone),
            RecycleSource::Gift(_) => unreachable!(),
        }
    }

    fn apply_capability(&mut self, p: u8, asset: u8, _stage: u8, _source: u8, action: Action) {
        match (asset, action) {
            (0, Action::Connection(c)) => {
                self.expansion.pending = ExpansionPending::Placement {
                    source: RecycleSource::Road(c),
                    left: 1,
                };
                self.set_decision(p, DecisionKind::Consolidate);
            }
            (25, Action::Location(l)) => {
                self.tribes[p as usize][l as usize] -= 1;
                self.expansion.pending = ExpansionPending::Placement {
                    source: RecycleSource::Army(l),
                    left: 2,
                };
                self.set_decision(p, DecisionKind::Consolidate);
            }
            (26, Action::Location(l)) => {
                assert!(self.pay_rightmost(p, 2));
                self.expansion.pending = ExpansionPending::Placement {
                    source: RecycleSource::Tribe(l),
                    left: 1,
                };
                self.set_decision(p, DecisionKind::Consolidate);
            }
            (27, Action::Card(id)) => {
                let rank = self.effective_rank(id);
                assert!(self.pay_rightmost(p, rank * 2));
                self.tableaus[p as usize].retain(|&c| c != id);
                self.clear_spies(id);
                self.leveraged_discard(p, id);
                self.discard_augments(id);
                self.place[id as usize] = Place::Hand(p);
                self.hands[p as usize].push(id);
                self.resume_expansion();
            }
            (28, Action::Card(id)) => {
                assert!(self.pay_rightmost(p, 2));
                self.expansion.pending = ExpansionPending::Placement {
                    source: RecycleSource::Spy {
                        card: id,
                        zone: SpyZone::Center,
                    },
                    left: 1,
                };
                self.set_decision(p, DecisionKind::Consolidate);
            }
            (29, Action::Capture { player, card, zone }) => {
                self.remove_spy(player, card, zone);
                self.expansion.prisoners[p as usize][player as usize] += 1;
                self.resume_expansion();
            }
            (30, Action::Spy { card, zone }) => {
                self.remove_spy(p, card, zone);
                self.expansion.pending = ExpansionPending::Collect {
                    left: 2,
                    destroy: true,
                };
                self.set_decision(p, DecisionKind::CapabilityAction);
            }
            _ => self.resume_expansion(),
        }
    }

    pub(super) fn headline_removed(&mut self) {
        if self.expansion.weather > 0 {
            self.expansion.weather -= 1;
        }
    }
    fn add_force(&mut self, e: Empire, n: u8) {
        let x = e as usize;
        self.expansion.force_pools[x] =
            (self.expansion.force_pools[x] + n).min(self.expansion.force_limits[x]);
    }
    fn remove_force(&mut self, e: Empire, n: u8) {
        let x = e as usize;
        let pool = self.expansion.force_pools[x];
        let reserve = pool.saturating_sub(self.cylinders_used(e));
        self.expansion.force_pools[x] = pool.saturating_sub(n);
        let map = n.saturating_sub(reserve).min(self.cylinders_used(e));
        if map > 0 {
            self.expansion.pending = ExpansionPending::Removal {
                empire: Some(e),
                location: None,
                left: map,
            };
            self.set_decision(self.current_player(), DecisionKind::EventChoice);
        } else {
            self.resume_expansion();
        }
    }
    pub(super) fn resolve_headline(&mut self, id: u8) {
        let asset = expansion_asset(id).unwrap();
        self.events.push(format!("headline {}", id));
        self.expansion.pending = ExpansionPending::None;
        match asset {
            1 | 22 => {
                self.add_force(Empire::Afghan, 1);
                self.remove_force(Empire::Britain, 4);
            }
            2 => {
                self.add_force(Empire::Afghan, 1);
                self.remove_force(Empire::Russia, 2);
            }
            3 => {
                self.add_force(Empire::Britain, 2);
                self.add_force(Empire::Afghan, 1);
                self.resume_expansion();
            }
            4 => {
                self.add_force(Empire::Afghan, 2);
                for p in 0..self.players {
                    if self.loyalty[p as usize] == Empire::Britain {
                        for id in self.tableaus.iter().flatten().copied().collect::<Vec<_>>() {
                            if card(id).location == 3 {
                                self.spies[id as usize].center[p as usize] = 0;
                                self.spies[id as usize].patriot[p as usize] = 0;
                                self.spies[id as usize].prize[p as usize] = 0;
                            }
                        }
                    }
                }
                self.resume_expansion();
            }
            5..=7 => {
                let mut pot = 0u16;
                for p in 0..self.players as usize {
                    let half = self.rupees[p] / 2;
                    self.rupees[p] -= half;
                    pot += half as u16;
                }
                self.expansion.pots.push((id, pot));
                self.resume_expansion();
            }
            8 | 9 => {
                let e = if asset == 8 {
                    Empire::Afghan
                } else {
                    Empire::Britain
                };
                self.add_force(e, 2);
                for p in 0..self.players {
                    if self.loyalty[p as usize] == e {
                        self.gain(p, 2);
                    }
                }
                self.resume_expansion();
            }
            10 => self.next_confidence(0),
            11 => {
                self.add_force(Empire::Russia, 2);
                self.expansion.isolated[1] = false;
                if let Some(p) = self.ruler(1) {
                    self.expansion.pending = ExpansionPending::PersianArmies { left: 3 };
                    self.set_decision(p, DecisionKind::EventChoice);
                } else {
                    self.resume_expansion();
                }
            }
            12 => {
                self.regime = Mode::Military;
                self.expansion.famine = true;
                self.resume_expansion();
            }
            13 => {
                for p in 0..self.players {
                    self.gain(p, 1);
                }
                self.regime = Mode::Economic;
                self.resume_expansion();
            }
            14 | 15 => {
                let l = if asset == 14 { 0 } else { 1 };
                self.expansion.isolated[l] = true;
                for p in 0..self.players as usize {
                    self.tribes[p][l] = 0;
                }
                for e in 0..3 {
                    self.armies[e][l] = 0;
                }
                self.resume_expansion();
            }
            17 => {
                if let Some(p) = self.ruler(3) {
                    self.expansion.pending = ExpansionPending::Removal {
                        empire: None,
                        location: Some(3),
                        left: 4,
                    };
                    self.set_decision(p, DecisionKind::EventChoice);
                } else {
                    self.resume_expansion();
                }
            }
            18 => {
                self.expansion.weather = 3;
                self.resume_expansion();
            }
            20 => self.resume_expansion(),
            21 => self.next_overhead(0),
            _ => unreachable!(),
        }
    }
    fn next_confidence(&mut self, mut index: u8) {
        while index < self.players {
            let p = self.order[(self.turn as usize + index as usize) % self.players as usize];
            let left = self.hands[p as usize].len() as u8 / 2;
            if left > 0 {
                self.expansion.pending = ExpansionPending::Confidence { index, left };
                self.set_decision(p, DecisionKind::EventChoice);
                return;
            }
            index += 1;
        }
        self.resume_expansion();
    }
    fn next_overhead(&mut self, mut index: u8) {
        while index < self.players {
            let p = self.order[(self.turn as usize + index as usize) % self.players as usize];
            let cards = self.expansion.capabilities[p as usize].len() as u8;
            if cards > 0 {
                self.expansion.pending = ExpansionPending::Overhead { index };
                self.set_decision(p, DecisionKind::EventChoice);
                return;
            }
            index += 1;
        }
        self.resume_expansion();
    }
    fn discard_capability(&mut self, p: u8, id: u8) {
        self.expansion.capabilities[p as usize].retain(|&c| c != id);
        self.expansion.active[id as usize] = false;
        self.place[id as usize] = Place::Discard;
        self.discard.push(id);
    }

    pub(super) fn finish_topple_effects(&mut self) {
        self.expansion.famine = false;
        self.expansion.isolated = [false; LOCATIONS];
        for (_, amount) in std::mem::take(&mut self.expansion.pots) {
            let each = amount / self.players as u16;
            for p in 0..self.players {
                self.gain(p, each as u8);
            }
        }
    }
    pub(super) fn discard_inactive_capabilities(&mut self) {
        for p in 0..self.players {
            for id in self.expansion.capabilities[p as usize].clone() {
                if !self.expansion.active[id as usize] {
                    self.discard_capability(p, id);
                }
            }
        }
    }
    pub(super) fn note_loyalty_change(&mut self, p: u8) {
        self.expansion.loyalty_changed[p as usize] =
            self.expansion.capabilities[p as usize].contains(&expansion_id(31));
        let id = expansion_id(36);
        if self.expansion.capabilities[p as usize].contains(&id) {
            self.discard_capability(p, id);
        }
    }

    pub(crate) fn decision_context_kind(&self) -> Option<String> {
        self.expansion_context()["kind"].as_str().map(str::to_owned)
    }

    pub(super) fn expansion_context(&self) -> Value {
        let p = self.decision.player;
        match self.expansion.pending {
            ExpansionPending::Headline(id)
            | ExpansionPending::Purchase(id)
            | ExpansionPending::Augment(id)
            | ExpansionPending::Activation(id) => {
                json!({"card":id,"kind":match self.expansion.pending{ExpansionPending::Headline(_)=>"headline",ExpansionPending::Purchase(_)=>"purchase",ExpansionPending::Augment(_)=>"augment",_=>"activation"}})
            }
            ExpansionPending::JoinGroup { location } => {
                json!({"location":location,"kind":"joinGroup","armies":self.expansion.campaign_group[0],"tribes":self.expansion.campaign_group[1]})
            }
            ExpansionPending::ConsolidateCount { location, rank } => {
                json!({"location":location,"rank":rank,"kind":"consolidateCount"})
            }
            ExpansionPending::BattleGroup { location } => {
                json!({"location":location,"kind":"battleGroup"})
            }
            ExpansionPending::Casualty { location } => {
                json!({"location":location,"kind":"casualty"})
            }
            ExpansionPending::PlayContinuation {
                card, remaining, ..
            } => json!({"card":card,"remaining":remaining,"kind":"placeRoads"}),
            ExpansionPending::SelfOverthrow { location } => {
                json!({"location":location,"kind":"overthrow"})
            }
            ExpansionPending::WazirBoost {
                wazir,
                action,
                host,
            } => json!({"card":wazir,"action":action,"host":host,"kind":"wazirBoost"}),
            ExpansionPending::WazirHost { wazir, action } => {
                json!({"card":wazir,"action":action,"kind":"wazirHost"})
            }
            ExpansionPending::Consolidate { location, left } => {
                json!({"location":location,"remaining":left,"kind":"consolidate"})
            }
            ExpansionPending::Capability {
                asset,
                stage,
                source,
            } => {
                json!({"card":expansion_id(asset.max(1)),"asset":asset,"stage":stage,"source":source,"kind":"capability"})
            }
            ExpansionPending::Confidence { left, .. } => {
                json!({"remaining":left,"kind":"confidenceFailure"})
            }
            ExpansionPending::Removal {
                empire,
                location,
                left,
            } => json!({"empire":empire,"location":location,"remaining":left,"kind":"removeUnits"}),
            ExpansionPending::PersianArmies { left } => {
                json!({"remaining":left,"location":1,"kind":"persianArmies"})
            }
            ExpansionPending::Overhead { .. } => {
                json!({"amount":self.expansion.capabilities[p as usize].len(),"kind":"overhead"})
            }
            ExpansionPending::Collect { left, destroy } => {
                json!({"remaining":left,"destroy":destroy,"kind":"collect"})
            }
            ExpansionPending::Reaction { asset, owner } => {
                json!({"card":expansion_id(asset),"owner":owner,"kind":"reaction"})
            }
            ExpansionPending::Placement { source, left } => {
                json!({"source":source,"remaining":left,"kind":"placement"})
            }
            ExpansionPending::Release { owner } => json!({"owner":owner,"kind":"release"}),
            ExpansionPending::SafeHouse { victim, .. } => json!({"card":victim,"kind":"safeHouse"}),
            _ => Value::Null,
        }
    }
}

fn wazir_mode(w: usize) -> Mode {
    match w {
        0 => Mode::Military,
        1 => Mode::Economic,
        2 => Mode::Military,
        3 => Mode::Intelligence,
        4 => Mode::Political,
        5 => Mode::Intelligence,
        _ => unreachable!(),
    }
}

#[cfg(test)]
mod tests;

#[cfg(test)]
mod flow_tests;
