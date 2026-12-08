//! TODO(stub): phases not built yet. Each one passes straight through so the
//! turn loop runs; the README lists them as not implemented.

use crate::action::{Decision, Kind};
use crate::state::*;

impl State {
    pub(crate) fn start_dereg_vote(&mut self) {}
    pub(crate) fn ph_vote(&mut self) -> bool {
        self.go(Phase::Family)
    }
    pub(crate) fn ph_firms(&mut self) -> bool {
        self.go(Phase::Hiring)
    }
    pub(crate) fn ph_firm_strategy(&mut self) -> bool {
        self.go(Phase::Hiring)
    }
    pub(crate) fn ph_events(&mut self) -> bool {
        self.go(Phase::Parliament)
    }
    pub(crate) fn ph_parliament(&mut self) -> bool {
        self.go(Phase::Upkeep)
    }
    pub(crate) fn ph_upkeep(&mut self) -> bool {
        self.turns_played += 1;
        if self.turn >= self.last_turn {
            self.end_game(false);
        } else {
            self.turn += 1;
            self.begin_turn();
            return true;
        }
        false
    }
    pub(crate) fn ph_final(&mut self) -> bool {
        self.phase = Phase::Over;
        self.decision = Decision {
            seat: None,
            kind: Kind::Over,
        };
        true
    }
    pub(crate) fn final_retire_done(&mut self) -> bool {
        self.go(Phase::Over)
    }
    pub(crate) fn firms_reveal(&mut self, _p: u8) {}
    pub(crate) fn firm_fill_wait(&mut self, _p: u8) -> bool {
        false
    }
    pub(crate) fn firm_revenue_wait(&mut self) -> bool {
        false
    }
    pub(crate) fn bm_window(&mut self, _w: BmWindow) -> bool {
        false
    }
}

#[derive(Clone, Copy)]
pub(crate) enum BmWindow {
    Revenue,
}
