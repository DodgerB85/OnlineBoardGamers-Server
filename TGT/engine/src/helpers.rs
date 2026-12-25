use crate::data::*;
use crate::model::{Game, Pending, RaiseCtx};

#[derive(Clone, Debug)]
pub struct RaiseCraftOption {
    pub primary_sq: i16,
    pub tile: i8,
    pub rotation: i8,
    pub owner: usize,
    pub hubs: i16,
    pub cost: i16,
    pub available_resources: Vec<usize>,
}

impl Game {
    pub fn available_techs(&self) -> Vec<i8> {
        let mut used: Vec<i8> = Vec::new();
        for p in &self.players {
            for (t, _) in &p.techs {
                used.push(*t);
            }
        }
        ALL_TECHS
            .iter()
            .copied()
            .filter(|t| !used.contains(t))
            .collect()
    }

    pub fn has_tech_for_cman(&self, seat: usize, cman: i8) -> bool {
        if cman == BLACKSMITH_TILE && self.has_god(seat, OGUN) {
            return true;
        }
        self.players[seat]
            .techs
            .iter()
            .any(|(t, _)| *t == cman * 2 || *t == cman * 2 + 1)
    }

    pub fn available_tech_for_cman(&self, cman: i8) -> bool {
        if cman == BLACKSMITH_TILE {
            return false;
        }
        let avail = self.available_techs();
        avail.contains(&(cman * 2)) || avail.contains(&(cman * 2 + 1))
    }

    pub fn get_player_for_craftsman_pri_index(&self, pri_sq: i16) -> Option<usize> {
        for (pi, p) in self.players.iter().enumerate() {
            if p.craftsmen.iter().any(|(sq, _, _)| *sq == pri_sq) {
                return Some(pi);
            }
        }
        None
    }

    pub fn get_price_for_craftsman(&self, owner: usize, cman: i8, actor: usize, check_anansi: bool) -> i16 {
        if check_anansi && self.has_god(actor, ANANSI) {
            return 1;
        }
        let p = &self.players[owner];
        if cman == BLACKSMITH_TILE {
            p.craftsmen_prices[7]
        } else if cman >= 0 && (cman as usize) < 7 {
            p.craftsmen_prices[cman as usize]
        } else {
            0
        }
    }

    pub fn can_afford_craftsman(
        &self,
        actor: usize,
        craftsman_cost: i16,
        hub_cost: i16,
        craftsman_data: &(i16, i8, i8, usize),
        raise: &RaiseCtx,
    ) -> bool {
        let mut cost = craftsman_cost as i32;
        let hub = hub_cost as i32;
        if self.has_god(actor, AJE_SHALUGA) {
            if let Some(sec) = &raise.cur_secondary {
                // If current player owns that secondary craftsman
                if self.players[actor].craftsmen.iter().any(|(sq, tile, rot)| {
                    *sq == sec.sq && *tile == sec.tile && *rot == sec.rotation
                }) {
                    cost = 0;
                }
            }
        }
        let total = cost + hub;
        if self.players[actor].cows >= total {
            return true;
        }
        let owner = craftsman_data.3;
        if owner != actor && self.has_god(owner, EKWENSU) {
            let e = self.god_data(owner, EKWENSU).min(cost);
            let net = cost - e;
            if self.players[actor].cows >= net + hub {
                return true;
            }
        }
        false
    }

    /// Raw list mirrors getValidCraftsmenToRaiseMonument (incl. Tsui-Goab duplicate entries).
    pub fn valid_craftsmen_for_raise(
        &self,
        actor: usize,
        zone: &[usize],
        range: i32,
        raise: &RaiseCtx,
    ) -> Vec<RaiseCraftOption> {
        let possible = self.possible_craftsmen_to_raise(actor, zone, range, raise);
        let mut out: Vec<RaiseCraftOption> = Vec::new();
        for (primary_sq, hubs) in possible {
            let data = self.get_craftsman_data_from_any_sq_strict(primary_sq as usize);
            if data.0 < 0 {
                continue;
            }
            let mut available = self.undepleted_resources(actor, &data, range, &[]);
            if data.1 == BLACKSMITH_TILE {
                if available.len() == 1 {
                    available.clear();
                } else if !available.is_empty() {
                    let first_type = self.coords[available[0]];
                    let diff = available.iter().skip(1).any(|sq| self.coords[*sq] != first_type);
                    if !diff {
                        available.clear();
                    }
                }
            }
            let has_res = !available.is_empty()
                || (self.has_god(actor, AJE_SHALUGA_OLD) && is_sec_craftsman(data.1));
            if !has_res {
                continue;
            }
            let cost = self.get_price_for_craftsman(data.3, data.1, actor, true);
            if self.can_afford_craftsman(actor, cost, hubs, &data, raise) {
                let opt = RaiseCraftOption {
                    primary_sq: data.0,
                    tile: data.1,
                    rotation: data.2,
                    owner: data.3,
                    hubs,
                    cost,
                    available_resources: available.clone(),
                };
                if self.has_god(actor, TSUI_GOAB) {
                    for _ in 0..available.len() {
                        out.push(opt.clone());
                    }
                } else {
                    out.push(opt);
                }
            }
        }
        out
    }

    /// Early-exit count check for `can_select_raise_monument` without building
    /// every RaiseCraftOption (identical count semantics to valid_craftsmen_for_raise).
    pub fn has_enough_craftsmen_for_raise(
        &self,
        actor: usize,
        zone: &[usize],
        range: i32,
        raise: &RaiseCtx,
        needed: usize,
    ) -> bool {
        if needed == 0 {
            return true;
        }
        let tsui = self.has_god(actor, TSUI_GOAB);
        if !tsui {
            let allowed = self.allowed_sqs_for_mon_raise(actor, raise);
            let mut candidates = 0usize;
            for player in &self.players {
                for &(_, tile, _) in &player.craftsmen {
                    if tile >= 0
                        && (tile as usize) < RES_TILE_TO_SQ.len()
                        && allowed.contains(&RES_TILE_TO_SQ[tile as usize])
                    {
                        candidates += 1;
                    }
                }
            }
            if candidates < needed {
                return false;
            }
        }
        let mut count = 0usize;
        self.scan_possible_craftsmen_to_raise(actor, zone, range, raise, |data, hubs| {
            let mut available = self.undepleted_resources(actor, &data, range, &[]);
            if data.1 == BLACKSMITH_TILE {
                if available.len() == 1 {
                    available.clear();
                } else if !available.is_empty() {
                    let first_type = self.coords[available[0]];
                    let diff = available.iter().skip(1).any(|sq| self.coords[*sq] != first_type);
                    if !diff {
                        available.clear();
                    }
                }
            }
            let has_res = !available.is_empty()
                || (self.has_god(actor, AJE_SHALUGA_OLD) && is_sec_craftsman(data.1));
            if !has_res {
                return false;
            }
            let cost = self.get_price_for_craftsman(data.3, data.1, actor, true);
            if self.can_afford_craftsman(actor, cost, hubs, &data, raise) {
                count += if tsui { available.len() } else { 1 };
            }
            count >= needed
        })
    }

    pub fn current_actor(&self) -> Option<usize> {
        self.turn_order.first().copied()
    }

    pub fn pending_raise(&self) -> Option<&RaiseCtx> {
        match &self.pending {
            Pending::Raise(ctx) => Some(ctx),
            _ => None,
        }
    }
}
