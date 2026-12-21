//! The Crown: the automated third family of a 2-player game
//! (rulebook "Playing with One or Two" and the Crown Handbook).

use crate::action::{Action, Decision, Office};
use crate::data::*;
use crate::state::*;

/// Crown climates used by the handbook policies (CLIMATES indexes).
pub const LION: u8 = 2;
pub const BEAR: u8 = 3;
pub const PEACOCK: u8 = 4;

/// Promise cubes in the game.
const CUBES: u8 = 12;

impl State {
    /// The Crown answers its own decision by the handbook (crown_policy.rs). When its options
    /// are tied, or the handbook has no rule, the Player Button holder answers in its place
    /// ("Clarifications for the Crown": the player holding the Button may make a free choice).
    /// Returns true when the Crown answered.
    pub(crate) fn crown_decides(&mut self) -> bool {
        let legal = self.legal_actions();
        let mut choices = self.crown_choices(&legal);
        choices.retain(|a| legal.contains(a));
        if choices.is_empty() {
            choices = legal;
        }
        if choices.len() == 1 {
            let answer = choices.remove(0);
            if matches!(answer, Action::Invest { .. }) {
                // the Crown seeks one investment a turn (crown_firms_act)
                self.ctx.tried.push((self.crown.unwrap(), answer.clone()));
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

    /// After the Button holder answers for the Crown, the Button passes to the other player.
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
