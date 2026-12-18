//! A hand-written evaluator for the same PUCT search: a fixed baseline to
//! measure the trained net against (`selfplay eval --vs heuristic`).
//! ponytail: first version, a few rules of thumb from the rulebook; tune the
//! weights against the net before trusting it as a strength yardstick.

use super::*;

const EMPIRES: [Empire; 3] = [Empire::Britain, Empire::Russia, Empire::Afghan];

impl State {
    /// Chance per empire that the next Topple makes it supreme: its lead in
    /// the regime's mode over the other two combined, damped without a unit
    /// of every mode (H2.1).
    fn topple_odds(&self) -> [f32; 3] {
        let units = EMPIRES.map(|e| self.empire_units(e, self.regime) as f32);
        let total: f32 = units.iter().sum();
        let mut odds = [0.0; 3];
        for (i, &e) in EMPIRES.iter().enumerate() {
            let margin = 2.0 * units[i] - total; // > 0 is supremacy
            let presence = if self.has_mode_presence(e) { 1.0 } else { 0.25 };
            odds[i] = presence / (1.0 + (-0.9 * (margin - 0.5)).exp());
        }
        let sum: f32 = odds.iter().sum();
        if sum > 1.0 {
            odds.iter_mut().for_each(|o| *o /= sum);
        }
        odds
    }

    /// Win share per absolute seat, from points projected over the next
    /// Topple: points held, expected gains, a little for standing influence
    /// and money.
    pub fn heuristic_value(&self) -> [f32; PLAYERS_MAX] {
        let n = self.players as usize;
        let odds = self.topple_odds();
        let gains = EMPIRES.map(|e| self.score_gains(e));
        let mut projected = [0f32; PLAYERS_MAX];
        for (p, x) in projected.iter_mut().enumerate().take(n) {
            *x = if self.nation_building { self.vp[p] as f32 } else { 0.0 };
            for e in 0..3 {
                *x += (odds[e] + 0.15) * gains[e][p] as f32;
            }
            *x += 0.05 * self.rupees[p] as f32;
        }
        let top = projected[..n].iter().copied().fold(f32::MIN, f32::max);
        let mut v = [0.0; PLAYERS_MAX];
        let mut sum = 0.0;
        for p in 0..n {
            v[p] = (1.2 * (projected[p] - top)).exp();
            sum += v[p];
        }
        v[..n].iter_mut().for_each(|x| *x /= sum);
        v
    }

    /// Prior per legal action: rules of thumb, normalised.
    pub fn heuristic_priors(&self, legal: &[Action]) -> Vec<f32> {
        let p = self.decision.player as usize;
        let me_best = |e: Empire| {
            let g = self.score_gains(e);
            g[p] > 0 && (0..self.players as usize).all(|q| q == p || g[q] < g[p])
        };
        let card_weight = |id: u8| {
            let c = card(id);
            let mut w = 1.0;
            if c.mode == self.regime {
                w *= 1.5;
            }
            if c.patriot == Some(self.loyalty[p]) {
                w *= 1.3;
            }
            w
        };
        let mut w: Vec<f32> = legal
            .iter()
            .map(|a| match *a {
                Action::Purchase { row, col } => match self.market[row as usize][col as usize] {
                    // Buy a Topple only when it crowns your best empire.
                    Some(id) if is_topple(id) => match self.supremacy(self.regime) {
                        Some(e) if me_best(e) => 10.0,
                        _ => 0.1,
                    },
                    Some(id) => card_weight(id) / (1.0 + 0.3 * col as f32),
                    None => 1.0,
                },
                Action::Play { card: id, .. } => 2.0 * card_weight(id),
                Action::Discard { .. } => 0.3,
                Action::Ability { .. } => 1.5,
                Action::Done => 0.3,
                // Rupees handed to a rival rarely pay back; a Gift cube is influence.
                Action::Player(_) if self.decision.kind == DecisionKind::GiftSlot => 0.1,
                Action::Slot(_) if self.decision.kind == DecisionKind::GiftSlot => 3.0,
                _ => 1.0,
            })
            .collect();
        let sum: f32 = w.iter().sum();
        w.iter_mut().for_each(|x| *x /= sum);
        w
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn heuristic_value_is_a_share_and_priors_cover_legal_moves() {
        let s = State::new(Config { players: 3, seed: 5, ..Config::default() }).unwrap();
        let v = s.heuristic_value();
        assert!((v[..3].iter().sum::<f32>() - 1.0).abs() < 1e-5);
        let legal = s.legal_actions();
        let pr = s.heuristic_priors(&legal);
        assert_eq!(pr.len(), legal.len());
        assert!((pr.iter().sum::<f32>() - 1.0).abs() < 1e-5);
    }
}
