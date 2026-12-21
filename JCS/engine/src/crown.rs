//! The Crown: the automated third family of a 2-player game
//! (rulebook "Playing with One or Two" and the Crown Handbook).

use crate::action::{Action, Decision, Kind, Office};
use crate::data::*;
use crate::state::*;

/// Promise cubes in the game.
const CUBES: u8 = 12;

impl State {
    /// The Crown answers its own decision where the rules fix the answer; any other choice
    /// goes to the Player Button holder, who answers in its place ("Clarifications for the
    /// Crown": the player holding the Button may make a free choice between its options).
    /// Returns true when the Crown answered.
    pub(crate) fn crown_decides(&mut self) -> bool {
        if let Some(answer) = self.crown_answer() {
            self.step(answer);
            return true;
        }
        self.decision = Decision {
            seat: self.button,
            kind: self.decision.kind,
            proxy: self.crown,
        };
        false
    }

    fn crown_answer(&self) -> Option<Action> {
        use Kind::*;
        let legal = self.legal_actions();
        if legal.len() == 1 {
            return legal.into_iter().next();
        }
        let refuse = || legal.iter().find(|a| matches!(a, Action::No | Action::Done)).cloned();
        match self.decision.kind {
            // Handbook p.2: "If any card requires permission or consent from the Crown, they will
            // not give it" and "If any card says the Crown 'may' do something, they will not."
            HireConsent | HirePromise | DebtConsent | AllyApprove | OversightConsent
            | TaxCollectors | TaxCollectorsConsent | CoalitionConsent | LondonPromise
            | BonusPromise => refuse(),
            // ...but they always consent to dissolving and merging firms (handbook p.3)
            FirmConsent => match self.firm_prop {
                Some((Action::Merge { .. } | Action::Dissolve { .. }, _)) => Some(Action::Yes),
                _ => Some(Action::No),
            },
            // The Crown never creates a private firm (handbook p.3).
            // shortcut: it also never invests; the handbook's investing rule comes with the Crown's Firms policy
            FirmsAct => refuse(),
            // Crown blackmail cards are kept facedown (handbook p.2)
            BlackmailWindow | BlackmailCancel => refuse(),
            // The Crown never calls the Vote to Deregulate unless it must (handbook p.2)
            DeregCall => refuse(),
            // Out of pieces: keep the piece already taken from the cheapest prize
            TakePiece => Some(Action::FromPrize(self.pending_take[0].1)),
            _ => None,
        }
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
