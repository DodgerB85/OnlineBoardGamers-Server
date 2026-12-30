//! Phase VIII: Parliament Meets, voting, policies, laws and the Deregulation vote.

use crate::action::*;
use crate::data::*;
use crate::state::*;

const HOME: [u8; 3] = [BOMBAY, MADRAS, BENGAL];

fn is_dilemma(l: u8) -> bool {
    data().laws[l as usize].kind == "dilemma"
}

fn icon_matches(sp: (u8, usize, bool), icon: &str) -> bool {
    match icon {
        "tax" => sp.0 == 0,
        "bonus" => sp.0 == 1,
        "power" => sp.0 == 2,
        "social" => sp.1 == TOK_SOCIAL,
        "company_shares" => sp.1 == TOK_SHARES,
        "shipping" => sp.1 == TOK_SHIPPING,
        "manufacturing" => sp.1 == TOK_MANUF,
        _ => false,
    }
}

impl State {
    // ============================================================ law selection

    pub(crate) fn ph_parliament(&mut self) -> bool {
        loop {
            match self.ctx.j {
                // draw the first law
                0 => {
                    self.vote = VoteS::default();
                    self.ctx.j = 1;
                    if !self.draw_law() {
                        // no law to vote on this turn
                        return self.go(Phase::Upkeep);
                    }
                }
                // choose among the drawn laws
                1 => {
                    let l = *self.vote.drawn.last().unwrap();
                    if data().laws[l as usize].id == "old_ideas_made_new" {
                        if self.law_discard.is_empty() {
                            // ignore it, shuffle it back and draw a new law
                            self.vote.drawn.pop();
                            self.law_deck.push(l);
                            let mut d = std::mem::take(&mut self.law_deck);
                            self.shuffle(&mut d);
                            self.law_deck = d;
                            self.draw_law();
                            continue;
                        }
                        self.vote.old_ideas = true;
                        self.ctx.j = 2;
                        self.decide(self.pm, Kind::OldIdeas);
                        return true;
                    }
                    self.decide(self.pm, Kind::ChooseLaw);
                    return true;
                }
                // law chosen: impeachment picks an officeholder first
                3 => {
                    let l = self.vote.law.unwrap();
                    if data().laws[l as usize].id == "public_demands_impeachment"
                        && self.vote.impeach.is_none()
                    {
                        self.decide(self.pm, Kind::Impeach);
                        return true;
                    }
                    self.ctx.j = 4;
                }
                4 => {
                    let l = self.vote.law.unwrap();
                    if self.pick_policies(l).len() > 1 {
                        self.decide(self.pm, Kind::PickPolicy);
                        return true;
                    }
                    self.vote.policy = self.pick_policies(l).first().copied();
                    self.ctx.j = 5;
                }
                // Tax Collectors: with the Prime Minister's consent the policy also taxes windows
                5 => {
                    if self.vote.policy.is_some() && !self.ctx.flag {
                        self.ctx.flag = true;
                        let holder =
                            (0..self.n()).find(|&s| self.card_in_hand(s, "tax_collectors"));
                        if let Some(h) = holder {
                            self.decide(h, Kind::TaxCollectors);
                            return true;
                        }
                    }
                    if self.ctx.k == 1 {
                        self.ctx.k = 2;
                        self.decide(self.pm, Kind::TaxCollectorsConsent);
                        return true;
                    }
                    self.ctx.j = 7;
                }
                7 => {
                    if self.crown.is_some() {
                        self.shift_climate();
                    }
                    self.ctx.j = 6;
                    self.vote.support = data().laws[self.vote.law.unwrap() as usize]
                        .law_vote
                        .unwrap_or(0);
                    self.push(Phase::Vote);
                    return false;
                }
                // after the vote
                _ => {
                    let mut deck = std::mem::take(&mut self.law_deck);
                    if self.vote.old_ideas {
                        // shuffle discards, this turn's cards and Old Ideas into the deck
                        deck.append(&mut self.law_discard);
                        deck.append(&mut self.vote.drawn);
                        self.shuffle(&mut deck);
                    }
                    self.law_deck = deck;
                    if self.failed_pending {
                        self.end_game(true);
                        return false;
                    }
                    return self.go(Phase::Upkeep);
                }
            }
        }
    }

    /// Reveal the next law from the deck. Returns false if there is none.
    fn draw_law(&mut self) -> bool {
        if self.law_deck.is_empty() {
            let mut d = std::mem::take(&mut self.law_discard);
            self.shuffle(&mut d);
            self.law_deck = d;
        }
        match self.law_deck.pop() {
            Some(l) => {
                self.vote.drawn.push(l);
                true
            }
            None => false,
        }
    }

    pub(crate) fn legal_choose_law(&self) -> Vec<Action> {
        let last = *self.vote.drawn.last().unwrap();
        if is_dilemma(last) {
            return vec![Action::Select(last)];
        }
        let mut v: Vec<Action> = self.vote.drawn.iter().map(|&l| Action::Select(l)).collect();
        if self.vote.drawn.len() < 3 && !(self.law_deck.is_empty() && self.law_discard.is_empty()) {
            v.push(Action::DrawLaw);
        }
        v
    }

    pub(crate) fn do_choose_law(&mut self, a: Action) {
        match a {
            Action::DrawLaw => {
                self.draw_law();
                self.ctx.j = 1;
            }
            Action::Select(l) => {
                if !self.vote.old_ideas {
                    let drawn = std::mem::take(&mut self.vote.drawn);
                    self.law_discard
                        .extend(drawn.into_iter().filter(|&x| x != l));
                }
                self.vote.law = Some(l);
                self.ctx.j = 3;
            }
            _ => {}
        }
    }

    pub(crate) fn legal_old_ideas(&self) -> Vec<Action> {
        self.law_discard.iter().map(|&l| Action::Law(l)).collect()
    }

    pub(crate) fn do_old_ideas(&mut self, a: Action) {
        if let Action::Law(l) = a {
            self.law_discard.retain(|&x| x != l);
            self.vote.law = Some(l);
            self.ctx.j = 3;
        }
    }

    pub(crate) fn legal_impeach(&self) -> Vec<Action> {
        Office::all()
            .filter(|&o| self.holder(o).is_some())
            .map(Action::Office)
            .collect()
    }

    pub(crate) fn do_impeach(&mut self, a: Action) {
        if let Action::Office(o) = a {
            self.vote.impeach = Some(o);
        }
    }

    /// Dial spaces reached turning clockwise and counter-clockwise to the first
    /// match for the law's icon (one entry if both directions meet the same space).
    pub(crate) fn pick_policies(&self, l: u8) -> Vec<usize> {
        let Some(icon) = data().laws[l as usize].policy_type.as_deref() else {
            return vec![];
        };
        let n = DIAL.len();
        let find = |step: usize| {
            (1..n)
                .map(|k| (self.dial + k * step) % n)
                .find(|&i| icon_matches(DIAL[i], icon))
        };
        let mut v: Vec<usize> = [find(1), find(n - 1)].into_iter().flatten().collect();
        v.dedup();
        v
    }

    pub(crate) fn legal_pick_policy(&self) -> Vec<Action> {
        let l = self.vote.law.unwrap();
        let p = self.pick_policies(l);
        // Policy(0) clockwise, Policy(1) counter-clockwise
        let cw = (0..DIAL.len())
            .map(|k| (self.dial + k + 1) % DIAL.len())
            .find(|i| p.contains(i));
        p.iter()
            .map(|&i| Action::Policy((Some(i) != cw) as u8))
            .collect()
    }

    /// The dial space `Policy(direction)` picks: 0 clockwise, 1 counter-clockwise.
    pub(crate) fn picked_policy(&self, direction: u8) -> Option<usize> {
        let p = self.pick_policies(self.vote.law.unwrap());
        let cw = (0..DIAL.len())
            .map(|k| (self.dial + k + 1) % DIAL.len())
            .find(|i| p.contains(i));
        if direction == 0 {
            cw
        } else {
            p.iter().copied().find(|&i| Some(i) != cw)
        }
    }

    pub(crate) fn do_pick_policy(&mut self, a: Action) {
        if let Action::Policy(d) = a {
            self.vote.policy = self.picked_policy(d);
        }
        self.ctx.j = 5;
    }

    pub(crate) fn do_tax_collectors(&mut self, a: Action) {
        if a == Action::Yes {
            if self.actor() == self.pm {
                self.vote.window_extra = true;
            } else {
                self.ctx.k = 1;
            }
        }
    }

    pub(crate) fn do_tax_collectors_consent(&mut self, a: Action) {
        self.vote.window_extra = a == Action::Yes;
    }

    // ============================================================ Deregulation vote

    /// The special session before the London Season (1758 and long 1710).
    pub(crate) fn start_dereg_vote(&mut self) {
        let lined = self.standing_lined() as i32 + self.debt_lined() as i32;
        let mut support = if lined >= 2 { 6 } else { 2 };
        if self.law_on("writer_privileges") {
            support += 5;
        }
        self.vote = VoteS {
            support,
            ..VoteS::default()
        };
        self.push(Phase::Vote);
    }

    pub(crate) fn do_dereg_call(&mut self, a: Action) {
        if a == Action::Yes {
            self.ctx.i = 1;
            self.start_dereg_vote();
        } else {
            self.ctx.i = 2;
        }
    }

    // ============================================================ voting

    pub(crate) fn vote_price(&self) -> u32 {
        if self.law_on("masses_demand_franchise") {
            2
        } else {
            1
        }
    }

    pub(crate) fn item_votes(&self, e: Ent) -> u32 {
        if self.vote_locked.contains(&e) {
            return 0;
        }
        match e {
            Ent::Shipyard(_) => 1,
            Ent::Workshop(_) => 2,
            Ent::Luxury(_) => 0,
            Ent::Prestige(c) => {
                let id = data().london[c as usize].id.as_str();
                let tok = self.vote.policy.map(|p| DIAL[p].1);
                match id {
                    s if s.starts_with("rotten_borough") => {
                        if self.law_on("masses_demand_franchise") {
                            1
                        } else {
                            3
                        }
                    }
                    "labour_newspaper" if matches!(tok, Some(TOK_MANUF | TOK_SHIPPING)) => 4,
                    "social_magazine" if matches!(tok, Some(TOK_SOCIAL | TOK_SHARES)) => 4,
                    _ => 0,
                }
            }
        }
    }

    /// Whether a vote icon item has already been rotated this vote. From v14 the item itself is
    /// spent for the vote even if ownership changed.
    pub(crate) fn vote_item_used(&self, owner: u8, e: Ent) -> bool {
        if self.rules_v14() {
            self.vote.used.iter().any(|(_, used)| *used == e)
        } else {
            self.vote.used.contains(&(owner, e))
        }
    }

    /// (owner, enterprise) a seat may vote with: its own (none under Lady Newcome) and those of a
    /// guarantor whose "Vote with my enterprises" promise it holds (void under Lady Newcome).
    pub(crate) fn voting_items(&self, s: u8) -> Vec<(u8, Ent)> {
        let mut v = vec![];
        for g in 0..self.n() {
            let own = g == s && !self.has_spouse(s, "lady_newcome");
            let promised = g != s
                && self.vote.law.is_some()
                // played after the law and policy are proposed, before any votes are cast
                && (!self.vote.cast_any || self.vote.proxied.contains(&g))
                && self.promises[g as usize][4] == s
                && !self.has_spouse(g, "lady_newcome");
            if own || promised {
                v.extend(self.ents(g).into_iter().map(|e| (g, e)));
            }
        }
        v
    }

    fn can_vote_dir(&self, s: u8, d: Dir) -> bool {
        match d {
            Dir::For => {
                self.vote.against.get(s as usize).copied().unwrap_or(0) == 0
                    && !self.vote.committed.contains(&s)
            }
            // the Prime Minister may only oppose the Deregulation vote
            Dir::Against => s != self.pm || self.vote.law.is_none(),
        }
    }

    pub(crate) fn ph_vote(&mut self) -> bool {
        let n = self.n();
        loop {
            match self.ctx.j {
                0 => {
                    self.vote.against = vec![0; n as usize];
                    self.vote.for_votes = vec![false; n as usize];
                    self.vote.for_cast = vec![0; n as usize];
                    self.vote.committed.clear();
                    self.vote.cast_any = false;
                    self.vote.cast_in_round = false;
                    self.ctx.i = 0;
                    self.ctx.j = 1;
                }
                1 => {
                    if let Some((_, to, _)) = self.vote.coalition {
                        self.decide(to, Kind::CoalitionConsent);
                        return true;
                    }
                    if self.ctx.i < n as usize {
                        let seat = self.voter(self.ctx.i);
                        if self.crown == Some(seat) {
                            self.crown_vote();
                            continue;
                        }
                        self.decide(seat, Kind::Vote);
                        return true;
                    }
                    if !self.vote.cast_in_round {
                        self.ctx.j = 3;
                        continue;
                    }
                    self.ctx.j = 2;
                    self.decide(self.pm, Kind::VoteMore);
                    return true;
                }
                // 3: resolve the vote
                3 => self.resolve_vote(),
                // 11: Tax Collectors: a card holder who won the vote as Opposition Leader may add a window tax
                11 => {
                    self.ctx.j = 20;
                    self.decide(self.pm, Kind::TaxCollectors);
                    return true;
                }
                // 10: a new Prime Minister moves the policy
                10 => {
                    self.decide(self.pm, Kind::NewPm);
                    return true;
                }
                20..=29 => {
                    if self.ph_policy() {
                        return true;
                    }
                }
                30..=39 => {
                    if self.ph_law_effect() {
                        return true;
                    }
                    if self.phase != Phase::Vote {
                        return false;
                    }
                }
                _ => {
                    self.vote.used.clear();
                    return self.pop();
                }
            }
        }
    }

    /// Voting order: clockwise from the Prime Minister; the Crown votes first on a law and last
    /// on Deregulation (handbook "Parliament Meets", "Vote to Deregulate").
    fn voter(&self, i: usize) -> u8 {
        let mut order = self.clockwise(self.pm);
        if let Some(crown) = self.crown {
            order.retain(|&s| s != crown);
            let at = if self.vote.law.is_some() { 0 } else { order.len() };
            order.insert(at, crown);
        }
        order[i]
    }

    pub(crate) fn legal_vote(&self) -> Vec<Action> {
        let s = self.actor();
        let mut v = vec![Action::Done];
        let price = self.vote_price();
        let cash = self.players[s as usize].cash / price;
        for d in [Dir::For, Dir::Against] {
            if !self.can_vote_dir(s, d) {
                continue;
            }
            for c in 1..=cash {
                v.push(Action::Cast { dir: d, cash: c });
                if d == Dir::Against && self.vote.law.is_some() {
                    for to in (0..self.n()).filter(|&t| t != s) {
                        // the helped seat voted against, or commits to (it has not voted for)
                        if !self
                            .vote
                            .for_votes
                            .get(to as usize)
                            .copied()
                            .unwrap_or(false)
                            && self.can_vote_dir(to, d)
                        {
                            v.push(Action::Coalition { to, cash: c });
                        }
                    }
                }
            }
            for (owner, e) in self.voting_items(s) {
                if d == Dir::For && owner != s {
                    continue; // "Vote with my enterprises" opposes the law
                }
                if self.item_votes(e) > 0 && !self.vote_item_used(owner, e) {
                    v.push(Action::UseVoter(d, VoteItem::Ent(e)));
                }
            }
        }
        v
    }

    pub(crate) fn do_vote(&mut self, a: Action) {
        let s = self.actor();
        let (dir, votes) = match a {
            Action::Cast { dir, cash } => {
                let price = self.vote_price();
                self.players[s as usize].cash -= cash * price;
                (dir, cash)
            }
            Action::Coalition { to, cash } => {
                self.players[s as usize].cash -= cash * self.vote_price();
                self.vote.coalition = Some((s, to, cash));
                if !self.rules_v14() {
                    self.vote.cast_in_round = true;
                    self.vote.cast_any = true;
                }
                return;
            }
            Action::UseVoter(dir, VoteItem::Ent(e)) => {
                let owner = self.voting_items(s).iter().find(|x| x.1 == e).unwrap().0;
                if owner != s {
                    self.vote.proxied.push(owner);
                }
                self.vote.used.push((owner, e));
                (dir, self.item_votes(e))
            }
            _ => {
                self.ctx.i += 1;
                return;
            }
        };
        self.add_votes(s, dir, votes);
    }

    pub(crate) fn add_votes(&mut self, s: u8, dir: Dir, votes: u32) {
        self.vote.cast_in_round = true;
        self.vote.cast_any = true;
        match dir {
            Dir::For => {
                self.vote.support += votes as i32;
                if let Some(f) = self.vote.for_votes.get_mut(s as usize) {
                    *f = true;
                }
                if let Some(n) = self.vote.for_cast.get_mut(s as usize) {
                    *n += votes;
                }
            }
            Dir::Against => {
                self.vote.support -= votes as i32;
                self.vote.against[s as usize] += votes;
                self.update_opposition();
            }
        }
    }

    pub(crate) fn do_coalition_consent(&mut self, a: Action) {
        let (caster, to, cash) = self.vote.coalition.take().unwrap();
        if a == Action::Yes {
            self.vote.support -= cash as i32;
            self.vote.against[to as usize] += cash;
            self.vote.committed.push(to);
            if self.rules_v14() {
                self.vote.cast_in_round = true;
                self.vote.cast_any = true;
            }
            self.update_opposition();
        } else {
            self.players[caster as usize].cash += cash * self.vote_price();
        }
    }

    /// The most votes against; a tie keeps the current holder.
    fn update_opposition(&mut self) {
        let max = self.vote.against.iter().copied().max().unwrap_or(0);
        if max == 0 {
            return;
        }
        if let Some(h) = self.opp_leader {
            if self.vote.against[h as usize] == max {
                return;
            }
        }
        self.opp_leader = self
            .clockwise(self.pm)
            .into_iter()
            .find(|&s| self.vote.against[s as usize] == max);
    }

    pub(crate) fn legal_vote_more(&self) -> Vec<Action> {
        vec![Action::Yes, Action::No]
    }

    pub(crate) fn do_vote_more(&mut self, a: Action) {
        if a == Action::Yes {
            self.ctx.i = 0;
            self.vote.cast_in_round = false;
            self.ctx.j = 1;
        } else {
            self.ctx.j = 3;
        }
    }

    // ============================================================ resolution

    fn resolve_vote(&mut self) {
        // a "Vote with my enterprises" promise is spent once its holder used it
        for g in std::mem::take(&mut self.vote.proxied) {
            self.promises[g as usize][4] = g;
        }
        let pass = self.vote.support >= 0;
        let Some(l) = self.vote.law else {
            // Deregulation: no policy, and a failure leaves the Prime Minister in power
            self.note(serde_json::json!({"note": "deregulation", "passed": pass}));
            if pass {
                self.deregulate();
            } else if self.share_vp < 3 {
                self.share_vp += 1;
            }
            self.ctx.j = 99;
            return;
        };
        let id = data().laws[l as usize].id.as_str();
        self.note(serde_json::json!({"note": "law", "law": l, "passed": pass}));
        self.ctx.n = 0;
        self.ctx.k = 0;
        self.ctx.flag2 = false;
        if pass {
            if id != "old_ideas_made_new" {
                self.passed.push(l);
                self.players[self.pm as usize].laws += 1;
            }
            self.ctx.j = 20;
            return;
        }
        self.law_discard.push(l);
        self.fail_effect(id);
        if self.rules_v18() {
            // Tax Collectors' extra window tax attached to the proposed policy, not the new PM's
            self.vote.window_extra = false;
        }
        if let Some(o) = self.opp_leader.take() {
            self.note(serde_json::json!({"note": "newPm", "seat": o}));
            self.pm = o;
        }
        self.ctx.j = if self.vote.policy.is_some() { 10 } else { 99 };
    }

    fn fail_effect(&mut self, id: &str) {
        match id {
            "public_demands_impeachment" => self.set_standing(-1),
            "relief_demanded_for_indian_famine" => {
                for r in HOME {
                    self.turmoil(r);
                }
                for r in self.regions.iter_mut().filter(|r| r.ctrl.is_some()) {
                    r.unrest += 1;
                }
            }
            "war_against_france" => {
                if let Some(t) = self.storm_regions() {
                    self.foreign_in(t, None, &mut [false; REGIONS]);
                }
            }
            _ => {}
        }
    }

    fn deregulate(&mut self) {
        self.deregulated = true;
        self.debt -= self.debt / 2;
        self.standing = 4;
        self.players[self.pm as usize].laws += 1;
        let l = data().law_ix("industry_subsidy") as u8;
        if self.passed.contains(&l) {
            self.passed.retain(|&x| x != l);
            self.law_discard.push(l);
        }
        // the Deregulation card's law token is flipped: it stays out of the law deck
    }

    pub(crate) fn legal_new_pm(&self) -> Vec<Action> {
        // Policy(0) clockwise, Policy(1) counter-clockwise
        vec![Action::Policy(0), Action::Policy(1)]
    }

    pub(crate) fn do_new_pm(&mut self, a: Action) {
        let n = DIAL.len();
        let p = self.vote.policy.unwrap();
        self.vote.policy = Some(if a == Action::Policy(0) {
            (p + 1) % n
        } else {
            (p + n - 1) % n
        });
        self.ctx.j = if self.card_in_hand(self.pm, "tax_collectors") {
            11
        } else {
            20
        };
    }

    // ============================================================ policy

    /// Items of a taxable target a player owns.
    pub(crate) fn tax_items(&self, s: u8, t: usize) -> Vec<TaxItem> {
        if t == TOK_SHARES {
            let court = self.court.iter().filter(|&&x| x == s).count();
            let mut v = vec![TaxItem::Share; court];
            if self.chairman() == Some(s) {
                v.push(TaxItem::ChairShare);
            }
            return v;
        }
        self.ents(s)
            .into_iter()
            .filter(|&e| self.ent_token(e) == t)
            .map(TaxItem::Ent)
            .collect()
    }

    fn window_items(&self, s: u8) -> Vec<TaxItem> {
        let mut v: Vec<TaxItem> = self
            .ents(s)
            .into_iter()
            .filter(|&e| self.ent_windows(e) > 0)
            .map(TaxItem::Ent)
            .collect();
        for (i, p) in self.prizes.iter().enumerate() {
            if PRIZES[i].2 > 0 && p.contains(&s) {
                v.push(TaxItem::Prize(i as u8));
            }
        }
        v
    }

    fn take_back(&mut self, s: u8, it: TaxItem) {
        self.note(serde_json::json!({"note": "returned", "seat": s, "item": it}));
        match it {
            TaxItem::Share => {
                if let Some(p) = self.court.iter().position(|&x| x == s) {
                    self.court.remove(p);
                }
            }
            TaxItem::ChairShare => self.dismiss(Office::Chairman),
            TaxItem::Prize(i) => {
                let slot = &mut self.prizes[i as usize];
                if let Some(p) = slot.iter().position(|&x| x == s) {
                    slot.remove(p);
                    self.players[s as usize].vp -= PRIZES[i as usize].3;
                }
            }
            TaxItem::Ent(Ent::Shipyard(i)) => self.sy_owner[i as usize] = None,
            TaxItem::Ent(Ent::Workshop(i)) => self.ws_owner[i as usize] = None,
            TaxItem::Ent(Ent::Luxury(i)) => {
                self.lux_owner[i as usize] = None;
                self.players[s as usize].vp -= 2;
            }
            TaxItem::Ent(Ent::Prestige(c)) => self.card_loc[c as usize] = CardLoc::Discard,
        }
    }

    /// Number of separate window-tax passes a policy imposes.
    pub(crate) fn policy_window_passes(&self, cons: u8, window: bool) -> u32 {
        if !self.rules_v14() {
            return if cons == 0
                && ((window && !self.law_on("window_tax_repeal")) || self.vote.window_extra)
            {
                1
            } else {
                0
            };
        }
        let current_repeal = self
            .vote
            .law
            .is_some_and(|l| data().laws[l as usize].id == "window_tax_repeal");
        let printed =
            if cons == 0 && window && (!self.law_on("window_tax_repeal") || current_repeal) {
                1
            } else {
                0
            };
        printed + self.vote.window_extra as u32
    }

    /// Pay or return one window-tax pass for `s`. True while a TaxPay decision is pending.
    fn window_tax_pay(&mut self, s: u8) -> bool {
        if self.crown == Some(s) {
            self.royal_privilege(self.windows_of(s));
        }
        if self.players[s as usize].cash >= self.windows_of(s) {
            let w = self.windows_of(s);
            self.players[s as usize].cash -= w;
            self.ctx.pool += 1;
            false
        } else {
            self.decide(s, Kind::TaxPay);
            true
        }
    }

    /// Enact the selected policy consequence (twice after Indian Famine).
    pub(crate) fn ph_policy(&mut self) -> bool {
        let Some(p) = self.vote.policy else {
            self.ctx.j = 30;
            return false;
        };
        let (cons, tok, window) = DIAL[p];
        let n = self.n() as usize;
        let mut before = self.cash_now();
        if self.rules_v14() {
            let passes = self.policy_window_passes(cons, window);
            match cons {
                0 => {
                    // ctx.n: seat cursor, ctx.k: 0 target tax, 1 window tax, 2 return targets
                    while self.ctx.n < n as u32 {
                        let s = self.cw(self.pm, self.ctx.n as u8);
                        if self.ctx.k == 0 {
                            let items = self.tax_items(s, tok);
                            if self.crown == Some(s) {
                                self.royal_privilege(items.len() as u32);
                            }
                            let pay = (items.len() as u32).min(self.players[s as usize].cash);
                            self.players[s as usize].cash -= pay;
                            let owed = items.len() - pay as usize;
                            self.note_cash("tax", &before);
                            before = self.cash_now();
                            self.ctx.cur = owed as u32;
                            self.ctx.pool = 0;
                            self.ctx.k = 2;
                        }
                        if self.ctx.k == 2 {
                            let items = self.tax_items(s, tok);
                            if self.ctx.cur as usize >= items.len() {
                                for it in items {
                                    self.take_back(s, it);
                                }
                                self.ctx.cur = 0;
                            }
                            if self.ctx.cur > 0 {
                                self.decide(s, Kind::TaxPay);
                                return true;
                            }
                            self.ctx.k = 1;
                        }
                        if self.ctx.k == 1 {
                            while self.ctx.pool < passes {
                                if self.window_tax_pay(s) {
                                    return true;
                                }
                            }
                            self.ctx.pool = 0;
                            self.ctx.k = 0;
                            self.ctx.n += 1;
                        }
                    }
                }
                1 => {
                    if !self.ctx.flag2 {
                        for s in 0..n as u8 {
                            let c = self.tax_items(s, tok).len() as u32;
                            self.gain(s, c);
                        }
                        self.note_cash("policy", &before);
                        self.ctx.flag2 = true;
                        self.ctx.n = 0;
                        self.ctx.pool = 0;
                    }
                }
                _ => {
                    if !self.ctx.flag2 {
                        if self.swap_power(tok) {
                            return true;
                        }
                        self.ctx.flag2 = true;
                        self.ctx.n = 0;
                        self.ctx.pool = 0;
                    }
                }
            }
            if cons != 0 && passes > 0 {
                while self.ctx.n < n as u32 {
                    let s = self.cw(self.pm, self.ctx.n as u8);
                    while self.ctx.pool < passes {
                        if self.window_tax_pay(s) {
                            return true;
                        }
                    }
                    self.ctx.pool = 0;
                    self.ctx.n += 1;
                }
            }
        } else {
            match cons {
                0 => {
                    // ctx.n: seat cursor, ctx.k: 0 target tax, 1 window tax
                    while self.ctx.n < n as u32 {
                        let s = self.cw(self.pm, self.ctx.n as u8);
                        if self.ctx.k == 0 {
                            let items = self.tax_items(s, tok);
                            if self.crown == Some(s) {
                                self.royal_privilege(items.len() as u32);
                            }
                            let pay = (items.len() as u32).min(self.players[s as usize].cash);
                            self.players[s as usize].cash -= pay;
                            let owed = items.len() - pay as usize;
                            self.ctx.cur = owed as u32;
                            self.ctx.k = 2;
                        }
                        if self.ctx.k == 2 {
                            let items = self.tax_items(s, tok);
                            if self.ctx.cur as usize >= items.len() {
                                for it in items {
                                    self.take_back(s, it);
                                }
                                self.ctx.cur = 0;
                            }
                            if self.ctx.cur > 0 {
                                self.decide(s, Kind::TaxPay);
                                return true;
                            }
                            self.ctx.k = 1;
                        }
                        if self.ctx.k == 1 {
                            if (window && !self.law_on("window_tax_repeal"))
                                || self.vote.window_extra
                            {
                                if self.crown == Some(s) {
                                    self.royal_privilege(self.windows_of(s));
                                }
                                if self.players[s as usize].cash >= self.windows_of(s) {
                                    let w = self.windows_of(s);
                                    self.players[s as usize].cash -= w;
                                } else {
                                    self.decide(s, Kind::TaxPay);
                                    return true;
                                }
                            }
                            self.ctx.k = 0;
                            self.ctx.n += 1;
                        }
                    }
                }
                1 => {
                    for s in 0..n as u8 {
                        let c = self.tax_items(s, tok).len() as u32;
                        self.gain(s, c);
                    }
                }
                _ => {
                    if self.swap_power(tok) {
                        return true;
                    }
                }
            }
        }
        // Indian Famine: the consequence happens a second time
        let l = self.vote.law.unwrap();
        if data().laws[l as usize].id == "relief_demanded_for_indian_famine"
            && self.passed.contains(&l)
            && !self.vote.twice
        {
            self.vote.twice = true;
            self.ctx.n = 0;
            self.ctx.k = 0;
            if self.rules_v14() {
                self.ctx.flag = false;
                self.ctx.flag2 = false;
                self.ctx.pool = 0;
            }
            return false;
        }
        self.dial = p;
        self.ctx.j = if self.passed.contains(&l) { 30 } else { 99 };
        false
    }

    pub(crate) fn legal_tax_pay(&self) -> Vec<Action> {
        let s = self.actor();
        let items = if self.ctx.k == 2 {
            let (_, tok, _) = DIAL[self.vote.policy.unwrap()];
            self.tax_items(s, tok)
        } else {
            self.window_items(s)
        };
        let mut v: Vec<Action> = items.iter().map(|&i| Action::Return(i)).collect();
        v.dedup();
        v
    }

    pub(crate) fn do_tax_pay(&mut self, a: Action) {
        let s = self.actor();
        if let Action::Return(it) = a {
            self.take_back(s, it);
            if self.ctx.k == 2 {
                self.ctx.cur -= 1;
            }
        }
    }

    /// Swap the target's Power marker with the next higher one; at the top, swap
    /// two others (the Prime Minister picks). Returns true when a decision is needed.
    fn swap_power(&mut self, tok: usize) -> bool {
        let pos = self.power_pos[tok];
        if pos != 0 {
            let up = if pos == 1 { 0 } else { 1 };
            let other = (0..4).find(|&t| self.power_pos[t] == up).unwrap();
            self.power_pos.swap(tok, other);
            return false;
        }
        if self.ctx.flag {
            self.ctx.flag = false;
            return false;
        }
        self.ctx.flag = true;
        self.decide(self.pm, Kind::PowerSwap);
        true
    }

    pub(crate) fn legal_power_swap(&self) -> Vec<Action> {
        let tok = DIAL[self.vote.policy.unwrap()].1;
        let others: Vec<usize> = (0..4).filter(|&t| t != tok).collect();
        let mut v = vec![];
        for i in 0..3 {
            for j in i + 1..3 {
                v.push(Action::Amount((others[i] * 4 + others[j]) as u32));
            }
        }
        v
    }

    pub(crate) fn do_power_swap(&mut self, a: Action) {
        if let Action::Amount(x) = a {
            self.power_pos.swap((x / 4) as usize, (x % 4) as usize);
        }
    }

    // ============================================================ immediate law effects

    fn ph_law_effect(&mut self) -> bool {
        let l = self.vote.law.unwrap();
        let id = data().laws[l as usize].id.as_str();
        let n = self.n();
        match id {
            "calico_acts" => {
                for s in 0..n {
                    let c = self
                        .ents(s)
                        .iter()
                        .filter(|&&e| self.ent_token(e) == TOK_MANUF)
                        .count();
                    self.gain(s, 2 * c as u32);
                }
            }
            "envoy_to_china" => {
                let created = !self.offices[Office::China.ix()].in_play;
                self.offices[Office::China.ix()].in_play = true;
                self.ctx.j = 99;
                if self.rules_v13()
                    && created
                    && self.holder(Office::China).is_none()
                    && !self.pool(Office::China).is_empty()
                    && self.chairman().is_some()
                {
                    self.push(Phase::Hiring);
                    self.ctx.only = Some(Office::China);
                    self.ctx.n = Office::China.rank() - 1;
                }
                return false;
            }
            "army_spending" => {
                for a in 0..3 {
                    let out = self.regiments_in_play();
                    let add = (REGIMENTS as u32 - out).min(2);
                    self.armies[a].regiments += add as u8;
                    if self.rules_v13() {
                        for _ in 0..add {
                            self.foundry_bonus();
                        }
                    }
                }
            }
            "debt_restructure" => self.debt = 0,
            "governor_general" => self.governor_general(),
            "writer_privileges" => self.discard_law("writer_graft_reform"),
            "writer_graft_reform" => self.discard_law("writer_privileges"),
            "company_aids_government" => self.share_vp = (self.share_vp + 1).min(3),
            "public_demands_impeachment" => {
                if let Some(o) = self.vote.impeach {
                    self.dismiss(o);
                }
            }
            "war_against_france" => return self.war_cuts(),
            _ => {}
        }
        self.ctx.j = 99;
        false
    }

    fn discard_law(&mut self, id: &str) {
        let l = data().law_ix(id) as u8;
        if self.passed.contains(&l) {
            self.passed.retain(|&x| x != l);
            self.law_discard.push(l);
        }
    }

    /// The Director of Trade becomes Governor General; Governors become pensioners.
    fn governor_general(&mut self) {
        let t = self.holder(Office::Trade);
        let fatigue = self.offices[Office::Trade.ix()].fatigue;
        self.offices[Office::Trade.ix()].in_play = false;
        self.offices[Office::Trade.ix()].holder = None;
        self.offices[Office::GovernorGeneral.ix()].in_play = true;
        self.offices[Office::GovernorGeneral.ix()].holder = t;
        if self.rules_v13() {
            self.offices[Office::Trade.ix()].fatigue = 0;
            self.offices[Office::GovernorGeneral.ix()].fatigue = fatigue;
        }
        for r in 0..REGIONS as u8 {
            let g = Office::Governor(r);
            if let Some(h) = self.holder(g) {
                self.pensioners.push(h);
            }
            self.dismiss(g);
            self.offices[g.ix()].in_play = false;
            self.regions[r as usize].ship = false;
        }
    }

    /// War Against France: three non-extra ships, then three officers/regiments.
    /// ctx.k counts ships removed, ctx.n pieces removed.
    fn war_cuts(&mut self) -> bool {
        if self.ctx.k < 3 && !self.war_ships().is_empty() {
            self.decide(self.pm, Kind::WarShips);
            return true;
        }
        if self.ctx.n < 3 && !self.war_pieces().is_empty() {
            self.decide(self.pm, Kind::WarOfficers);
            return true;
        }
        self.ctx.j = 99;
        false
    }

    fn war_ships(&self) -> Vec<Action> {
        let mut v = vec![];
        for (i, s) in self.ships.iter().enumerate() {
            if matches!(s.loc, ShipLoc::Zone(_) | ShipLoc::Firm(_)) {
                v.push(Action::Card(i as u8));
            }
        }
        for z in 0..ZONES as u8 {
            if self.company_ships[z as usize] > 0 {
                v.push(Action::Zone(z));
            }
        }
        v
    }

    fn war_pieces(&self) -> Vec<Action> {
        let mut v = vec![];
        for (a, army) in self.armies.iter().enumerate() {
            if army.regiments + army.exhausted_regiments > 0 {
                v.push(Action::Army(a as u8));
            }
            let mut owners: Vec<u8> = army.officers.iter().map(|o| o.0).collect();
            owners.sort();
            owners.dedup();
            for o in owners {
                v.push(Action::Appoint {
                    army: a as u8,
                    seat: o,
                });
            }
        }
        v
    }

    pub(crate) fn legal_war_ships(&self) -> Vec<Action> {
        self.war_ships()
    }

    pub(crate) fn do_war_ships(&mut self, a: Action) {
        match a {
            Action::Card(i) => self.sink(i as usize),
            Action::Zone(z) => self.company_ships[z as usize] -= 1,
            _ => {}
        }
        self.ctx.k += 1;
    }

    pub(crate) fn legal_war_pieces(&self) -> Vec<Action> {
        self.war_pieces()
    }

    pub(crate) fn do_war_pieces(&mut self, a: Action) {
        match a {
            Action::Army(i) => {
                let army = &mut self.armies[i as usize];
                if army.regiments > 0 {
                    army.regiments -= 1;
                } else {
                    army.exhausted_regiments -= 1;
                }
            }
            Action::Appoint { army, seat } => {
                let o = &mut self.armies[army as usize].officers;
                if let Some(p) = o.iter().position(|x| x.0 == seat) {
                    o.remove(p);
                }
            }
            _ => {}
        }
        self.ctx.n += 1;
    }
}

#[cfg(test)]
impl State {
    fn cast_for_test(&mut self, seat: u8, cash: u32) {
        self.decision = Decision {
            seat: Some(seat),
            kind: Kind::Vote,
            proxy: None,
        };
        self.do_vote(Action::Cast {
            dir: Dir::For,
            cash,
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn game() -> State {
        State::new(Config {
            players: 4,
            scenario: Scenario::S1710,
            seed: 3,
            ..Config::default()
        })
        .unwrap()
    }

    #[test]
    fn policy_stops_at_first_matching_space() {
        let s = game();
        let tax = data().law_ix("army_spending") as u8;
        // dial starts on 13 (power, manufacturing): clockwise 0 is the first tax, counter-clockwise 12
        assert_eq!(s.pick_policies(tax), vec![0, 12]);
    }

    #[test]
    fn votes_move_the_marker() {
        let mut s = game();
        s.vote = VoteS {
            support: -1,
            ..VoteS::default()
        };
        s.vote.against = vec![0; 4];
        s.players[0].cash = 5;
        s.cast_for_test(0, 1);
        assert_eq!(s.vote.support, 0);
        assert_eq!(s.players[0].cash, 4);
        // 0 support passes, -1 fails
        assert!(s.vote.support >= 0);
    }

    #[test]
    fn vote_promise_and_lady_newcome() {
        let mut s = game();
        s.pm = 0;
        s.vote.law = Some(0);
        s.vote.against = vec![0; 4];
        s.ws_owner[0] = Some(1); // a workshop: 2 votes
        s.promises[1][4] = 2;
        s.decision = Decision {
            seat: Some(2),
            kind: Kind::Vote,
            proxy: None,
        };
        let w = Action::UseVoter(Dir::Against, VoteItem::Ent(Ent::Workshop(0)));
        assert!(s.legal_vote().contains(&w));
        assert!(
            !s.legal_vote()
                .contains(&Action::UseVoter(Dir::For, VoteItem::Ent(Ent::Workshop(0))))
        );
        s.do_vote(w.clone());
        assert_eq!(s.vote.support, -2);
        s.resolve_vote();
        assert_eq!(s.promises[1][4], 1, "the promise is spent");
        // Lady Newcome voids it, and her holder's enterprises lose their vote icons
        s.promises[1][4] = 2;
        s.card_loc[data().card_ix("lady_newcome")] = CardLoc::Hand(1);
        s.vote.used.clear();
        assert!(!s.legal_vote().contains(&w));
        s.decision.seat = Some(1);
        assert!(
            !s.legal_vote()
                .iter()
                .any(|a| matches!(a, Action::UseVoter(..)))
        );
    }

    #[test]
    fn lady_newcome_locks_transferred_enterprises() {
        let mut s = game();
        s.ws_owner[0] = Some(1);
        s.card_loc[data().card_ix("lady_newcome")] = CardLoc::Hand(1);
        s.transfer(&Action::GiveEnterprise {
            from: 1,
            to: 2,
            item: Ent::Workshop(0),
        })
        .unwrap();
        assert_eq!(s.item_votes(Ent::Workshop(0)), 0);
        s.begin_turn();
        assert_eq!(s.item_votes(Ent::Workshop(0)), 2);
    }

    #[test]
    fn opposition_leader_with_tax_collectors_may_add_a_window_tax() {
        let mut s = game();
        s.pm = 1; // the Opposition Leader, now Prime Minister after the failed vote
        s.card_loc[data().card_ix("tax_collectors")] = CardLoc::Hand(1);
        s.stack = vec![(Phase::Upkeep, Ctx::default())];
        s.phase = Phase::Vote;
        s.ctx = Ctx::default();
        s.bm_seen.push(Phase::Vote);
        s.vote.law = Some(data().law_ix("army_spending") as u8);
        s.vote.policy = Some(0);
        s.decide(1, Kind::NewPm);
        let s = s.apply(1, &Action::Policy(0)).unwrap();
        assert_eq!(
            s.decision,
            Decision {
                seat: Some(1),
                kind: Kind::TaxCollectors,
                proxy: None,
            }
        );
        let s = s.apply(1, &Action::Yes).unwrap();
        assert!(s.vote.window_extra);
    }

    #[test]
    fn opposition_leader_marker_persists_and_breaks_ties() {
        // rulebook Parliament: "If there is a tie, the previous holder will continue to hold it."
        let mut s = game();
        s.pm = 0;
        s.opp_leader = Some(3);
        s.vote.against = vec![0, 0, 1, 1];
        s.update_opposition();
        assert_eq!(s.opp_leader, Some(3));
        s.vote.against = vec![0, 0, 2, 1];
        s.update_opposition();
        assert_eq!(s.opp_leader, Some(2));
        // a new vote does not return the marker
        s.stack = vec![(Phase::Upkeep, Ctx::default())];
        s.phase = Phase::Vote;
        s.ctx = Ctx::default();
        s.vote.law = Some(0);
        s.advance();
        assert_eq!(s.opp_leader, Some(2));
    }

    #[test]
    fn coalition_votes_count_for_the_partner_if_it_consents() {
        // rulebook: votes on behalf of another player, with consent, count toward the Opposition Leader
        for yes in [true, false] {
            let mut s = game();
            s.pm = 0;
            s.vote.law = Some(0);
            s.vote.against = vec![0, 0, 2, 0];
            s.vote.for_votes = vec![false, false, false, true];
            s.players[1].cash = 3;
            s.stack = vec![(Phase::Upkeep, Ctx::default())];
            s.phase = Phase::Vote;
            s.ctx = Ctx::default();
            s.bm_seen.push(Phase::Vote);
            s.ctx.j = 1;
            s.ctx.i = 1;
            s.decide(1, Kind::Vote);
            let legal = s.legal_vote();
            assert!(legal.contains(&Action::Coalition { to: 2, cash: 2 }));
            assert!(
                !legal.contains(&Action::Coalition { to: 3, cash: 1 }),
                "3 voted for"
            );
            assert!(
                !legal.contains(&Action::Coalition { to: 1, cash: 1 }),
                "no coalition with yourself"
            );
            let s = s.apply(1, &Action::Coalition { to: 2, cash: 2 }).unwrap();
            assert_eq!(
                s.decision,
                Decision {
                    seat: Some(2),
                    kind: Kind::CoalitionConsent,
                    proxy: None,
                }
            );
            let s = s
                .apply(2, if yes { &Action::Yes } else { &Action::No })
                .unwrap();
            assert_eq!(s.players[1].cash, if yes { 1 } else { 3 });
            assert_eq!(s.vote.against[2], if yes { 4 } else { 2 });
            assert_eq!(s.vote.support, if yes { -2 } else { 0 });
        }
    }

    #[test]
    fn a_shareholder_chooses_which_share_to_return() {
        let mut s = game();
        s.court = vec![1, 2];
        s.offices[Office::Chairman.ix()].holder = Some(1);
        assert_eq!(
            s.tax_items(1, TOK_SHARES),
            vec![TaxItem::Share, TaxItem::ChairShare]
        );
        s.take_back(1, TaxItem::ChairShare);
        assert_eq!((s.chairman(), s.court.clone()), (None, vec![1, 2]));
        s.take_back(1, TaxItem::Share);
        assert_eq!(s.court, vec![2]);
    }

    #[test]
    fn a_coalition_partner_who_has_not_voted_is_committed_to_against() {
        // rulebook: the helped player "must have voted against the law or commit to doing so"
        let mut s = game();
        s.pm = 0;
        s.vote.law = Some(0);
        s.vote.against = vec![0; 4];
        s.vote.for_votes = vec![false; 4];
        s.players[1].cash = 2;
        s.decide(1, Kind::Vote);
        assert!(
            s.legal_vote()
                .contains(&Action::Coalition { to: 2, cash: 1 })
        );
        s.vote.coalition = Some((1, 2, 1));
        s.decide(2, Kind::CoalitionConsent);
        s.do_coalition_consent(Action::Yes);
        assert!(!s.can_vote_dir(2, Dir::For));
        assert!(s.can_vote_dir(2, Dir::Against));
    }

    #[test]
    fn the_vote_promise_must_be_played_before_any_votes_are_cast() {
        let mut s = game();
        s.pm = 0;
        s.vote.law = Some(0);
        s.vote.against = vec![0; 4];
        s.ws_owner[0] = Some(1);
        s.promises[1][4] = 2;
        s.decide(2, Kind::Vote);
        let w = Action::UseVoter(Dir::Against, VoteItem::Ent(Ent::Workshop(0)));
        assert!(s.legal_vote().contains(&w));
        s.vote.cast_any = true; // someone else already voted
        assert!(!s.legal_vote().contains(&w));
        s.vote.proxied.push(1); // unless the promise was already played
        assert!(s.legal_vote().contains(&w));
    }

    #[test]
    fn tax_collectors_proposed_window_extra_does_not_carry_to_a_new_pm_policy() {
        for (version, keeps) in [(Some(17u32), true), (Some(18), false)] {
            let mut s = game();
            s.config.version = version;
            s.pm = 0;
            s.opp_leader = Some(1);
            s.vote.law = Some(data().law_ix("army_spending") as u8);
            s.vote.policy = Some(0);
            s.vote.support = -1;
            s.vote.window_extra = true;
            s.ctx = Ctx::default();
            s.resolve_vote();
            assert_eq!(s.pm, 1);
            assert_eq!(s.ctx.j, 10);
            assert_eq!(s.vote.window_extra, keeps, "version {version:?}");
        }
    }
}

#[cfg(test)]
mod audit_tests {
    use super::*;

    #[test]
    fn envoy_to_china_law_creates_and_immediately_hires_china() {
        let mut s = State::new(Config {
            players: 3,
            scenario: Scenario::S1710,
            seed: 3,
            ..Config::default()
        })
        .unwrap();
        s.offices[Office::Chairman.ix()].holder = Some(0);
        s.offices[Office::China.ix()].in_play = false;
        s.offices[Office::China.ix()].holder = None;
        s.writers = Default::default();
        s.writers[0].push(1);
        s.vote = VoteS {
            law: Some(data().law_ix("envoy_to_china") as u8),
            ..VoteS::default()
        };
        s.phase = Phase::Vote;
        s.ctx = Ctx::default();
        s.ctx.j = 30;
        let waiting = s.ph_law_effect();
        assert!(!waiting);
        assert!(s.in_play(Office::China), "the law creates the office");
        assert_eq!(s.phase, Phase::Hiring, "it is hired immediately");
        assert_eq!(s.ctx.only, Some(Office::China));
        assert_eq!(s.ctx.n, Office::China.rank() - 1);
        assert!(s.ph_hiring());
        assert_eq!((s.decision.kind, s.decision.seat), (Kind::Hire, Some(0)));
    }

    #[test]
    fn governor_general_law_moves_director_of_trade_fatigue() {
        let mut s = State::new(Config {
            players: 3,
            scenario: Scenario::S1710,
            seed: 3,
            ..Config::default()
        })
        .unwrap();
        s.offices[Office::Trade.ix()].holder = Some(0);
        s.offices[Office::Trade.ix()].fatigue = 2;
        s.governor_general();
        assert_eq!(s.holder(Office::GovernorGeneral), Some(0));
        assert_eq!(s.offices[Office::GovernorGeneral.ix()].fatigue, 2);
        assert_eq!(s.offices[Office::Trade.ix()].fatigue, 0);
        assert!(!s.in_play(Office::Trade));
    }

    #[test]
    fn army_spending_adds_regiments_and_pays_foundry() {
        let mut s = State::new(Config {
            players: 3,
            scenario: Scenario::S1710,
            seed: 3,
            ..Config::default()
        })
        .unwrap();
        s.card_loc[data().card_ix("foundry")] = CardLoc::Hand(1);
        let before = s.players[1].cash;
        let regiments = s.regiments_in_play();
        s.vote = VoteS {
            law: Some(data().law_ix("army_spending") as u8),
            ..VoteS::default()
        };
        s.ctx = Ctx::default();
        s.ph_law_effect();
        let added = s.regiments_in_play() - regiments;
        assert_eq!(added, 6);
        assert_eq!(s.players[1].cash - before, added as u32);
    }
}

#[cfg(test)]
mod v14_audit_tests {
    use super::*;

    fn game3() -> State {
        State::new(Config {
            players: 3,
            scenario: Scenario::S1813,
            seed: 1,
            ..Config::default()
        })
        .unwrap()
    }

    #[test]
    fn refused_coalition_is_not_counted_as_votes_cast() {
        let mut s = game3();
        s.vote = VoteS {
            law: Some(0),
            against: vec![0; 3],
            for_votes: vec![false; 3],
            ..VoteS::default()
        };
        s.players[0].cash = 2;
        s.decide(0, Kind::Vote);
        s.do_vote(Action::Coalition { to: 1, cash: 1 });
        s.decide(1, Kind::CoalitionConsent);
        s.do_coalition_consent(Action::No);
        assert_eq!(s.players[0].cash, 2);
        assert!(!s.vote.cast_in_round);
        assert!(!s.vote.cast_any);
        s.decide(0, Kind::Vote);
        s.do_vote(Action::Coalition { to: 1, cash: 1 });
        s.decide(1, Kind::CoalitionConsent);
        s.do_coalition_consent(Action::Yes);
        assert!(s.vote.cast_in_round);
        assert!(s.vote.cast_any);
    }

    #[test]
    fn transferred_enterprise_cannot_vote_again() {
        let mut s = game3();
        s.pm = 0;
        s.vote = VoteS {
            law: Some(0),
            against: vec![0; 3],
            for_votes: vec![false; 3],
            ..VoteS::default()
        };
        s.ws_owner[0] = Some(0);
        s.decide(0, Kind::Vote);
        s.do_vote(Action::UseVoter(
            Dir::For,
            VoteItem::Ent(Ent::Workshop(0)),
        ));
        s.ws_owner[0] = Some(1);
        s.decide(1, Kind::Vote);
        assert!(!s.legal_vote().contains(&Action::UseVoter(
            Dir::For,
            VoteItem::Ent(Ent::Workshop(0))
        )));
    }

    #[test]
    fn window_tax_repeal_still_pays_the_window_tax_it_passes_on() {
        let mut s = game3();
        s.ws_owner = [None; WORKSHOPS];
        s.sy_owner = [None; SHIPYARDS];
        s.lux_owner = [None; LUXURIES];
        s.lux_owner[0] = Some(0);
        s.players[0].cash = 10;
        let window_space = DIAL
            .iter()
            .position(|&(c, t, w)| c == 0 && t == TOK_SOCIAL && w)
            .unwrap();
        s.vote = VoteS {
            law: Some(data().law_ix("window_tax_repeal") as u8),
            policy: Some(window_space),
            ..VoteS::default()
        };
        s.passed.push(data().law_ix("window_tax_repeal") as u8);
        s.ctx = Ctx::default();
        s.ph_policy();
        assert_eq!(s.players[0].cash, 8);
    }

    #[test]
    fn tax_collectors_window_tax_applies_on_bonus_and_power_policies() {
        for cons in [1u8, 2u8] {
            let mut s = game3();
            s.ws_owner = [None; WORKSHOPS];
            s.sy_owner = [None; SHIPYARDS];
            s.lux_owner = [None; LUXURIES];
            s.lux_owner[0] = Some(0);
            s.players[0].cash = 10;
            s.power_pos = [0, 1, 2, 3];
            let space = DIAL
                .iter()
                .position(|&(c, t, _)| c == cons && (c != 2 || t != TOK_SOCIAL))
                .unwrap();
            s.vote = VoteS {
                law: Some(data().law_ix("army_spending") as u8),
                policy: Some(space),
                window_extra: true,
                ..VoteS::default()
            };
            s.ctx = Ctx::default();
            s.ph_policy();
            let bonus = if cons == 1 {
                s.tax_items(0, DIAL[space].1).len() as u32
            } else {
                0
            };
            assert_eq!(s.players[0].cash, 10 + bonus - 1, "cons {cons}");
        }
    }

    #[test]
    fn tax_collectors_extra_window_is_additive_on_a_window_tax_space() {
        let mut s = game3();
        s.ws_owner = [None; WORKSHOPS];
        s.sy_owner = [None; SHIPYARDS];
        s.lux_owner = [None; LUXURIES];
        s.lux_owner[0] = Some(0);
        s.lux_owner[1] = Some(0);
        s.players[0].cash = 10;
        s.players[1].cash = 100;
        s.players[2].cash = 100;
        let window_space = DIAL
            .iter()
            .position(|&(c, t, w)| c == 0 && t == TOK_SOCIAL && w)
            .unwrap();
        s.vote = VoteS {
            law: Some(data().law_ix("army_spending") as u8),
            policy: Some(window_space),
            window_extra: true,
            ..VoteS::default()
        };
        s.ctx = Ctx::default();
        s.ph_policy();
        // two £1 target taxes plus two separate £2 window-tax passes
        assert_eq!(s.players[0].cash, 4);
    }
}
