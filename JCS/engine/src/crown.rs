//! The Crown: the automated third family of a 2-player game
//! (rulebook "Playing with One or Two" and the Crown Handbook).

use crate::action::{Action, Decision, Kind, Office, Piece, Unit};
use crate::data::*;
use crate::state::*;
use serde::Serialize;

/// Crown climates used by the handbook policies (CLIMATES indexes).
pub const BULL: u8 = 0;
pub const STAG: u8 = 1;
pub const LION: u8 = 2;
pub const BEAR: u8 = 3;
pub const PEACOCK: u8 = 4;

/// Promise cubes in the game.
const CUBES: u8 = 12;

/// A Crown Handbook favor the engine makes by itself: a blue box, where the Crown gives cubes to
/// the player who helps it, or a dark red box, which a player must pay.
#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum Favor {
    /// p.3: forming a private firm (dark box).
    PrivateFirm,
    /// p.3: a player whose majority, or pick as former Chairman, elects the Crown Chairman.
    ElectCrown,
    /// p.3: hiring a Crown family member over a non-Crown one.
    HireCrown,
    /// p.3 [2P]: both players are candidates and consent to the Crown's Nepotism.
    CrownNepotism,
    /// p.4: being Chairman (dark box).
    Chairman,
    /// p.4 Chairman: £3/£4/£5 (by climate) allocated to a Crown office. p.7 Governor General:
    /// money to a Crown office. p.10 Governor: Tax into a Crown Presidency (once per turn each).
    MoneyToCrown,
    /// p.6 Director of Trade: an order opened in a Crown Presidency's home region that has a
    /// Crown writer.
    EnvoyOrder,
    /// p.6 Director of Trade: afterwards, no Presidency has 2 more ships or writers than another.
    EvenPresidencies,
    /// p.7, p.8, p.10: a ship into a Crown Presidency's sea zone, or China under a Crown
    /// Superintendent (Manager of Shipping only).
    ShipToCrown,
    /// p.7, p.10: a regiment into a Crown Presidency's Army (a Governor: once per turn each).
    RegimentToCrown,
    /// p.8: fitting a Crown ship.
    FitCrownShip,
    /// p.8: the Crown fits a player's ship (its owner pays).
    FitPlayerShip,
    /// p.9: Military Affairs appoints the Crown Commander (dark box).
    CrownCommander,
    /// p.11: the President consents to a Crown Commander's Local Alliance.
    CrownAlliance,
    /// p.11: a successful Deploy in a non-Company region using Crown officers.
    DeployCrownOfficers,
    /// p.11: a successful Deploy in a Company region of a Crown Presidency that has a Crown writer.
    DeployCrownRegion,
    /// p.13: a President places a Crown writer on an order (dark box).
    CrownWriter,
    /// p.14: firm dividends pay the Crown's shares at least as much as anyone else's.
    FirmDividends,
}

impl Favor {
    /// The printed cubes in each climate (bull, stag, lion, bear, peacock): gained when positive,
    /// paid when negative; 0 where the box has no favor.
    fn cubes(self) -> [i8; 5] {
        use Favor::*;
        match self {
            PrivateFirm => [-3; 5],
            Chairman | FitPlayerShip => [-1; 5],
            ElectCrown => [3; 5],
            EnvoyOrder | EvenPresidencies | DeployCrownRegion => [1, 1, 1, 0, 0],
            DeployCrownOfficers => [0, 0, 1, 1, 1],
            _ => [1; 5],
        }
    }
}

impl State {
    /// The Crown answers its own decision by the handbook (crown_policy.rs). When its options
    /// are tied, or the handbook has no rule, the Player Button holder answers in its place
    /// ("Clarifications for the Crown": the player holding the Button may make a free choice).
    /// Returns true when the Crown answered.
    pub(crate) fn crown_decides(&mut self) -> bool {
        let legal = self.legal_actions();
        let mut choices = self.crown_choices(&legal);
        choices.retain(|a| legal.contains(a));
        let button_used = self.keep_button_holders(&mut choices);
        if choices.is_empty() {
            choices = legal;
        }
        // the handbook's "choose randomly" uses the game's dice, not the Button holder
        if choices.len() > 1 && matches!(self.decision.kind, Kind::OldIdeas | Kind::Impeach) {
            let pick = (self.rand() % choices.len() as u64) as usize;
            choices = vec![choices.swap_remove(pick)];
        }
        if choices.len() == 1 {
            let answer = choices.remove(0);
            if matches!(answer, Action::Invest { .. } | Action::BuyAlly(_) | Action::Roll) {
                // remembered for the phase: one investment, one alliance, and whether it deployed
                self.ctx.tried.push((self.crown.unwrap(), answer.clone()));
            }
            if button_used {
                self.pass_button();
            }
            self.step(answer);
            return true;
        }
        self.decision = Decision {
            seat: self.button,
            kind: self.decision.kind,
            proxy: self.crown,
        };
        self.crown_tie = choices;
        false
    }

    /// Handbook "Climate Shift", after the law is chosen: 6 dice against Company Standing.
    /// Successes shift the climate right (toward peacock), failures left.
    pub(crate) fn shift_climate(&mut self) {
        let standing = self.standing as u32;
        let successes = self.roll_check(6, "climate").successes;
        let failures = 6 - successes;
        // each shift happens "if able", so the climate stops at either end
        let shifts = [
            (successes >= standing, 1),
            (successes > standing, 1),
            (failures <= standing, -1),
            (failures < standing, -1),
        ];
        for (shift, step) in shifts {
            if shift {
                let climate = self.climate as i32 + step;
                self.climate = climate.clamp(BULL as i32, PEACOCK as i32) as u8;
            }
        }
    }

    /// Handbook "Royal Privilege": what the Crown cannot pay comes from the Company Balance,
    /// with emergency loans if the Balance is short (this may cause Company failure).
    pub(crate) fn royal_privilege(&mut self, cost: u32) {
        let crown = self.crown.unwrap() as usize;
        let short = cost.saturating_sub(self.players[crown].cash);
        if short == 0 {
            return;
        }
        if self.balance >= short as i32 {
            self.balance -= short as i32;
        } else {
            self.take_loans(short as i32);
        }
        self.players[crown].cash += short;
    }

    /// Rulebook "Player Button": "each time the Crown must decide between the two players, they
    /// will select the player holding the Player Button", who then passes it. When the Crown's
    /// equally good `options` pick out both players, keeps the holder's and returns true.
    pub(crate) fn keep_button_holders(&self, options: &mut Vec<Action>) -> bool {
        let Some(holder) = self.button else { return false };
        let picks = |a: &Action| self.option_player(a);
        let holder_picked = options.iter().any(|a| picks(a) == Some(holder));
        let other_picked = options.iter().any(|a| picks(a).is_some_and(|s| s != holder));
        if !(holder_picked && other_picked) {
            return false;
        }
        options.retain(|a| picks(a) == Some(holder));
        true
    }

    /// The player (never the Crown) whose piece or position a Crown option picks out.
    fn option_player(&self, a: &Action) -> Option<u8> {
        use Kind::*;
        let seat = match (self.decision.kind, a) {
            (_, Action::FitShip { owner: s, .. } | Action::Place { owner: s, .. }) => *s,
            (_, Action::Invest { manager: s, .. } | Action::Appoint { seat: s, .. }) => *s,
            (_, Action::Hire { from }) => from.owner,
            (_, Action::Exhaust(Unit::Officer(s))) => *s,
            (_, Action::Move { piece: Piece::Writer(s) | Piece::Officer(s), .. }) => *s,
            (_, Action::Move { piece: Piece::Ship(i), .. }) | (WarShips, Action::Card(i)) => {
                self.sy_owner[*i as usize]?
            }
            (BoardOfControl, Action::Office(o)) => self.holder(*o)?,
            (BoardOfControl | MilitaryOversight, Action::Army(p)) => {
                self.armies[*p as usize].commander?
            }
            _ => return None,
        };
        (Some(seat) != self.crown && seat < self.n()).then_some(seat)
    }

    /// The Player Button passes to the other player: after the Crown selects its holder, or the
    /// holder answers for the Crown.
    pub(crate) fn pass_button(&mut self) {
        let crown = self.crown.unwrap();
        let holder = self.button.unwrap();
        self.button = (0..self.n()).find(|&s| s != crown && s != holder);
    }

    /// Rulebook "Setup" step 3: the promise cubes are divided equally.
    /// Hard and Expert: each player gives 2 of theirs to the Crown.
    pub(crate) fn divide_cubes(&mut self) {
        let crown = self.crown.unwrap();
        let per_player = match self.config.difficulty {
            Difficulty::Hard | Difficulty::Expert => CUBES / 3 - 2,
            Difficulty::Easy | Difficulty::Normal => CUBES / 3,
        };
        for seat in 0..self.n() {
            self.cubes[seat as usize] = per_player;
        }
        self.cubes[crown as usize] = CUBES - 2 * per_player;
    }

    /// `seat` makes an automatic favor `times` over: the cubes move at once, no question asked.
    /// Short of cubes, the payer gives all it has: the Crown pays "less promise cubes than are
    /// available" and a player pays a dark box "using as many as you have".
    pub(crate) fn favor(&mut self, seat: u8, favor: Favor, times: u8) {
        let Some(crown) = self.crown else { return };
        let printed = favor.cubes()[self.climate as usize] * times as i8;
        if seat == crown || printed == 0 {
            return;
        }
        let (from, to) = if printed > 0 {
            (crown, seat)
        } else {
            (seat, crown)
        };
        let moved = printed.unsigned_abs().min(self.cubes[from as usize]);
        if moved == 0 {
            return;
        }
        self.cubes[from as usize] -= moved;
        self.cubes[to as usize] += moved;
        let cubes = moved as i8 * printed.signum();
        let note =
            serde_json::json!({"note": "favor", "favor": favor, "seat": seat, "cubes": cubes});
        self.note(note);
    }

    /// Rulebook "Setup" step 4 and "Before you Begin Play", once the setup cards are resolved.
    pub(crate) fn crown_begin_play(&mut self) {
        let crown = self.crown.unwrap();
        self.ring = self.crown_ring(crown);

        let mut deck: Vec<u8> = (0..data().ai_cards.len() as u8).collect();
        self.shuffle(&mut deck);
        self.ai_deck = deck;
        self.flip_ai_card();

        // the Button goes to the player the finger points at: left (clockwise) or right of the Crown
        let toward = if self.ai_clockwise() { 1 } else { self.n() - 1 };
        self.button = Some(self.cw(crown, toward));
    }

    /// Seat order: the Crown sits last after whoever was Chairman during setup,
    /// or, if the Crown is Chairman, just before the player holding the next office in order.
    fn crown_ring(&self, crown: u8) -> Vec<u8> {
        let humans: Vec<u8> = (0..self.n()).filter(|&s| s != crown).collect();
        let first_human = match self.chairman() {
            Some(chair) if chair != crown => chair,
            _ => Office::all()
                .filter(|&o| o != Office::Chairman)
                .filter_map(|o| self.holder(o))
                .find(|&s| s != crown)
                .unwrap_or(humans[0]),
        };
        let other = humans.into_iter().find(|&s| s != first_human).unwrap();
        if self.chairman() == Some(crown) {
            vec![crown, first_human, other]
        } else {
            vec![first_human, other, crown]
        }
    }

    /// Reveal the next AI card and set the Crown's climate from its chart.
    pub(crate) fn flip_ai_card(&mut self) {
        let card = self.ai_deck.pop().expect("AI deck");
        self.ai_face = Some(card);
        // an empty deck is reshuffled from the cards not faceup
        if self.ai_deck.is_empty() {
            let mut deck: Vec<u8> = (0..data().ai_cards.len() as u8).filter(|&c| c != card).collect();
            self.shuffle(&mut deck);
            self.ai_deck = deck;
        }
        self.climate = self.climate_on(card);
    }

    /// The direction the faceup card's finger points at on the back of the deck's top card.
    pub fn ai_clockwise(&self) -> bool {
        let d = data();
        let face = &d.ai_cards[self.ai_face.unwrap() as usize];
        let top = &d.ai_cards[*self.ai_deck.last().unwrap() as usize];
        top.back_clockwise[face.finger]
    }

    /// The climate an AI card's chart gives for the game as it stands.
    fn climate_on(&self, card: u8) -> u8 {
        let c = &data().ai_cards[card as usize];
        let value = self.climate_value(&c.climate_title);
        let rows: Vec<&(u32, bool, u8)> = c
            .climate_rows
            .iter()
            .filter(|row| !row.1 || self.deregulated)
            .collect();
        // the last row the value reaches; below every row, the first
        rows.iter()
            .rev()
            .find(|row| value >= row.0)
            .unwrap_or(&rows[0])
            .2
    }

    fn climate_value(&self, title: &str) -> u32 {
        let crown = self.crown.unwrap();
        let count = |n: usize| n as u32;
        match title {
            "Company Expectations" => self.expectations(),
            "Presidencies with Control of a Region" => {
                count((0..3).filter(|&p| self.regions.iter().any(|r| r.ctrl == Some(p))).count())
            }
            "Company Debt" => self.debt as u32,
            "Seas with >=2 Ships" => count((0..CHINA).filter(|&z| self.ships_in_zone(z) >= 2).count()),
            "Total Company Shares" => self.total_shares(),
            "Crown Treasury" => self.players[crown as usize].cash,
            "Presidencies with >=2 Crown Writers" => count(
                self.writers
                    .iter()
                    .filter(|w| w.iter().filter(|&&s| s == crown).count() >= 2)
                    .count(),
            ),
            "Crown Commanders" => count(self.armies.iter().filter(|a| a.commander == Some(crown)).count()),
            // player ships off their shipyards (on the map or a firm's charter)
            "Fitted Ships" => count(self.ships.iter().filter(|s| s.loc != ShipLoc::Yard).count()),
            other => panic!("unknown AI climate chart {other}"),
        }
    }
}
