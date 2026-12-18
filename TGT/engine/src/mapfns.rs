// Map geometry ported from TGZmap.js. All functions take the acting seat explicitly because
// Simbi range expansion depends on the current player's god.
use crate::data::*;
use crate::model::{Game, RaiseCtx};

pub const CRAFTSMAN_DATA_NONE: (i16, i8, i8, usize) = (-1, -1, -1, 0);

impl Game {
    pub fn sw(&self) -> usize {
        if self.map_tiles.len() == 8 { 12 } else { 18 }
    }

    pub fn is_hub(&self, index: usize) -> bool {
        let c = self.coords.get(index).copied().unwrap_or(OOB_SQ);
        (50..=100).contains(&c)
    }

    pub fn neighbours(&self, index: usize, all_sqs: bool, remove_water: bool) -> Vec<usize> {
        let sw = self.sw();
        let len = self.coords.len();
        let mut res: Vec<usize> = Vec::new();
        if index >= sw {
            res.push(index - sw);
        }
        if index + sw < len {
            res.push(index + sw);
        }
        if index % sw > 0 {
            res.push(index - 1);
        }
        if index % sw < sw - 1 {
            res.push(index + 1);
        }
        if all_sqs {
            if index >= sw && index % sw > 0 {
                res.push(index - sw - 1);
            }
            if index >= sw && index % sw < sw - 1 {
                res.push(index - sw + 1);
            }
            if index + sw < len && index % sw > 0 {
                res.push(index + sw - 1);
            }
            if index + sw < len && index % sw < sw - 1 {
                res.push(index + sw + 1);
            }
        }
        res.retain(|i| self.coords.get(*i).copied().unwrap_or(OOB_SQ) != OOB_SQ);
        if remove_water {
            res.retain(|i| self.coords.get(*i).copied().unwrap_or(OOB_SQ) != WATER_SQ);
        }
        res
    }

    pub fn expand_water(&self, index: usize) -> Vec<usize> {
        let c = self.coords.get(index).copied().unwrap_or(OOB_SQ);
        if c != WATER_SQ {
            return Vec::new();
        }
        self.expand_connected(index, &[WATER_SQ])
    }

    pub fn expand_connected(&self, index: usize, valid_sqs: &[i8]) -> Vec<usize> {
        let c = self.coords.get(index).copied().unwrap_or(OOB_SQ);
        if !valid_sqs.contains(&c) {
            return Vec::new();
        }
        let mut res = vec![index];
        let mut to_explo = vec![index];
        while !to_explo.is_empty() {
            let mut new_squares: Vec<usize> = Vec::new();
            for sq in &to_explo {
                let neighbours = self.neighbours(*sq, false, false);
                for n in neighbours {
                    let nc = self.coords.get(n).copied().unwrap_or(OOB_SQ);
                    if valid_sqs.contains(&nc) && !res.contains(&n) && !new_squares.contains(&n) {
                        new_squares.push(n);
                    }
                }
            }
            res.extend(new_squares.iter().copied());
            to_explo = new_squares;
        }
        res
    }

    pub fn squares_of_same_type(&self, sq_type: i8) -> Vec<usize> {
        self.coords
            .iter()
            .enumerate()
            .filter(|(_, c)| **c == sq_type)
            .map(|(i, _)| i)
            .collect()
    }

    /// Port of getAllSquaresWithinRangeOfZone (with water + Simbi expansion).
    pub fn squares_in_range_layers(&self, actor: usize, zone: &[usize], range: i32) -> Vec<Vec<usize>> {
        let mut res: Vec<Vec<usize>> = Vec::new();
        let mut layer0: Vec<usize> = zone.to_vec();
        dedupe_preserve(&mut layer0);
        res.push(layer0.clone());
        let mut to_explo = layer0;
        let simbi = self.has_god(actor, SIMBI);
        let mut remaining = range;
        while remaining > 0 {
            let mut this_range: Vec<usize> = Vec::new();
            for sq in &to_explo {
                for n in self.neighbours(*sq, true, false) {
                    if !is_in_layers(&res, &n) {
                        this_range.push(n);
                    }
                }
            }
            // water expansion
            let mut water_sqs: Vec<usize> = Vec::new();
            for sq in &this_range {
                if self.coords[*sq] == WATER_SQ && !water_sqs.contains(sq) {
                    water_sqs.extend(self.expand_water(*sq));
                }
            }
            if simbi {
                let mut simbi_sqs: Vec<usize> = Vec::new();
                let snapshot = this_range.clone();
                for sq in snapshot {
                    let c = self.coords[sq];
                    if VALID_SIMBI_SQS.contains(&c) && !simbi_sqs.contains(&sq) {
                        simbi_sqs.extend(self.expand_connected(sq, &VALID_SIMBI_SQS));
                    }
                }
                this_range.extend(simbi_sqs);
            }
            this_range.extend(water_sqs);
            dedupe_preserve(&mut this_range);
            to_explo = this_range.clone();
            res.push(this_range);
            remaining -= 1;
        }
        res
    }

    pub fn squares_in_range(&self, actor: usize, zone: &[usize], range: i32) -> Vec<usize> {
        flatten_layers(&self.squares_in_range_layers(actor, zone, range))
    }

    pub fn squares_in_range_without_water_layers(&self, actor: usize, zone: &[usize], range: i32) -> Vec<Vec<usize>> {
        let mut res: Vec<Vec<usize>> = Vec::new();
        let mut layer0 = zone.to_vec();
        dedupe_preserve(&mut layer0);
        res.push(layer0.clone());
        let mut to_explo = layer0;
        let simbi = self.has_god(actor, SIMBI);
        let mut remaining = range;
        while remaining > 0 {
            let mut this_range: Vec<usize> = Vec::new();
            for sq in &to_explo {
                for n in self.neighbours(*sq, true, true) {
                    if !is_in_layers(&res, &n) {
                        this_range.push(n);
                    }
                }
            }
            let mut water_sqs: Vec<usize> = Vec::new();
            for sq in &this_range {
                if self.coords[*sq] == WATER_SQ && !water_sqs.contains(sq) {
                    water_sqs.extend(self.expand_water(*sq));
                }
            }
            if simbi {
                let mut simbi_sqs: Vec<usize> = Vec::new();
                let snapshot = this_range.clone();
                for sq in snapshot {
                    let c = self.coords[sq];
                    if VALID_SIMBI_SQS.contains(&c) && !simbi_sqs.contains(&sq) {
                        simbi_sqs.extend(self.expand_connected(sq, &VALID_SIMBI_SQS));
                    }
                }
                this_range.extend(simbi_sqs);
            }
            this_range.extend(water_sqs);
            dedupe_preserve(&mut this_range);
            to_explo = this_range.clone();
            res.push(this_range);
            remaining -= 1;
        }
        res
    }

    pub fn squares_of_types_within_range(&self, actor: usize, zone: &[usize], range: i32, types: &[i8]) -> Vec<usize> {
        self.squares_in_range(actor, zone, range)
            .into_iter()
            .filter(|i| types.contains(&self.coords[*i]))
            .collect()
    }

    pub fn get_spaces_for_monument(&self, has_nomads: bool, start_monument: bool) -> Vec<usize> {
        if start_monument {
            return self.squares_of_same_type(START_SQ);
        }
        let mut res = self.squares_of_same_type(EMPTY_SQ);
        if has_nomads {
            return res;
        }
        res.retain(|sq| {
            for n in self.neighbours(*sq, true, false) {
                let c = self.coords[n];
                if (50..=100).contains(&c) {
                    return false;
                }
            }
            true
        });
        res
    }

    pub fn is_index_on_right_of_map(&self, index: usize) -> bool {
        let sw = self.sw();
        index % sw >= sw - 1
    }

    pub fn get_spaces_for_resource(&self, is_water: bool, rotation: i8) -> Vec<usize> {
        let res = self.squares_of_same_type(EMPTY_SQ);
        if !is_water {
            return res;
        }
        let sw = self.sw();
        let mut out = Vec::new();
        for i in res {
            if rotation == 0 {
                if !self.is_index_on_right_of_map(i)
                    && self.coords.get(i + 1).copied().unwrap_or(OOB_SQ) == EMPTY_SQ
                {
                    out.push(i);
                }
            } else if self.coords.get(i + sw).copied().unwrap_or(OOB_SQ) == EMPTY_SQ {
                out.push(i);
            }
        }
        out
    }

    pub fn craftsman_zone_from_data(&self, data: &(i16, i8, i8, usize)) -> Vec<usize> {
        let index = data.0 as i32;
        let sw = self.sw() as i32;
        if index < 0 {
            return Vec::new();
        }
        let sq = |v: i32| -> usize { v.max(0) as usize };
        if is_four_size(data.1) {
            vec![sq(index), sq(index + 1), sq(index + sw), sq(index + sw + 1)]
        } else if data.2 == 0 {
            vec![sq(index), sq(index + 1)]
        } else {
            vec![sq(index), sq(index + sw)]
        }
    }

    pub fn get_craftsman_data_from_any_sq(&self, index: usize) -> Option<(i16, i8, i8, usize)> {
        let coord = self.coords.get(index).copied().unwrap_or(OOB_SQ);
        let relevant = craftsman_tile_from_sq(coord);
        if relevant < 0 {
            return None;
        }
        let idx = index as i32;
        let sw = self.sw() as i32;
        for (pi, p) in self.players.iter().enumerate() {
            for &(c_sq, c_tile, c_rot) in &p.craftsmen {
                if c_tile != relevant {
                    continue;
                }
                let csq = c_sq as i32;
                if csq == idx {
                    return Some((c_sq, c_tile, c_rot, pi));
                }
                if is_four_size(relevant) {
                    if csq == idx - 1 || csq == idx - sw || csq == idx - sw - 1 {
                        return Some((c_sq, c_tile, c_rot, pi));
                    }
                }
                if c_rot == 0 && csq == idx - 1 {
                    return Some((c_sq, c_tile, c_rot, pi));
                }
                if c_rot == 1 && csq == idx - sw {
                    return Some((c_sq, c_tile, c_rot, pi));
                }
            }
        }
        None
    }

    pub fn get_craftsman_data_from_any_sq_strict(&self, index: usize) -> (i16, i8, i8, usize) {
        self.get_craftsman_data_from_any_sq(index).unwrap_or(CRAFTSMAN_DATA_NONE)
    }

    pub fn get_taken_resource_squares_for_craftsman(&self, actor: usize, cman: i8, range: i32) -> Vec<usize> {
        let sq_type = if cman >= 0 && (cman as usize) < RES_TILE_TO_SQ.len() {
            RES_TILE_TO_SQ[cman as usize]
        } else {
            -1
        };
        let all_cman_squares = self.squares_of_same_type(sq_type);
        let used_squares = self.squares_in_range(actor, &all_cman_squares, range);
        let wanted = primary_resource_sqs(cman);
        used_squares
            .into_iter()
            .filter(|sq| wanted.contains(&self.coords[*sq]))
            .collect()
    }

    pub fn space_available(&self, index: usize, width: usize, height: usize, is_blacksmith: bool) -> bool {
        let sw = self.sw();
        let x = index % sw;
        let y = index / sw;
        if is_blacksmith {
            if x + 2 > sw || y + 3 > sw || x < 1 {
                return false;
            }
            let get = |xx: usize, yy: usize| self.coords.get(yy * sw + xx).copied().unwrap_or(OOB_SQ);
            return get(x, y) == EMPTY_SQ
                && get(x - 1, y + 1) == EMPTY_SQ
                && get(x, y + 1) == EMPTY_SQ
                && get(x + 1, y + 1) == EMPTY_SQ
                && get(x, y + 2) == EMPTY_SQ;
        }
        if x + width > sw || y + height > sw {
            return false;
        }
        for i in 0..width {
            for j in 0..height {
                if self.coords.get((y + j) * sw + (x + i)).copied().unwrap_or(OOB_SQ) != EMPTY_SQ {
                    return false;
                }
            }
        }
        true
    }

    pub fn allowed_placements_pri(&self, actor: usize, cman: i8, range: i32, rotation: i8) -> (Vec<usize>, Vec<usize>, Vec<usize>) {
        let taken = self.get_taken_resource_squares_for_craftsman(actor, cman, range);
        let mut all_res = if cman == BLACKSMITH_TILE {
            let mut v = self.squares_of_same_type(WOOD_SQ);
            v.extend(self.squares_of_same_type(CLAY_SQ));
            v.extend(self.squares_of_same_type(IVORY_SQ));
            v
        } else {
            let prim = primary_resource_sqs(cman);
            let first = prim.first().copied().unwrap_or(-1);
            self.squares_of_same_type(first)
        };
        let available: Vec<usize> = all_res
            .drain(..)
            .filter(|sq| !taken.contains(sq))
            .collect();
        let within_range: Vec<usize> = if cman != BLACKSMITH_TILE {
            self.squares_in_range(actor, &available, range)
        } else {
            let mut wood = Vec::new();
            let mut clay = Vec::new();
            let mut ivory = Vec::new();
            for sq in &available {
                match self.coords[*sq] {
                    WOOD_SQ => wood.push(*sq),
                    CLAY_SQ => clay.push(*sq),
                    IVORY_SQ => ivory.push(*sq),
                    _ => {}
                }
            }
            let wr = self.squares_in_range(actor, &wood, range);
            let cr = self.squares_in_range(actor, &clay, range);
            let ivr = self.squares_in_range(actor, &ivory, range);
            let mut out = Vec::new();
            for sq in &wr {
                if cr.contains(sq) || ivr.contains(sq) {
                    out.push(*sq);
                }
            }
            for sq in &cr {
                if wr.contains(sq) {
                    out.push(*sq);
                }
                if ivr.contains(sq) {
                    out.push(*sq);
                }
            }
            dedupe_preserve(&mut out);
            out
        };
        let filtered: Vec<usize> = within_range
            .into_iter()
            .filter(|i| self.coords.get(*i).copied().unwrap_or(OOB_SQ) == EMPTY_SQ)
            .collect();
        let sw = self.sw();
        let mut tile_w = 1usize;
        let mut tile_h = 1usize;
        if is_four_size(cman) || rotation == 0 {
            tile_w = 2;
        }
        if is_four_size(cman) || rotation == 1 {
            tile_h = 2;
        }
        let mut valid = Vec::new();
        for i in 0..self.coords.len() {
            if self.space_available(i, tile_w, tile_h, false) {
                let mut good = false;
                'outer: for j in 0..tile_w {
                    for k in 0..tile_h {
                        let idx = i + j + sw * k;
                        if filtered.contains(&idx) {
                            good = true;
                            break 'outer;
                        }
                    }
                }
                if good {
                    valid.push(i);
                }
            }
        }
        (valid, available, taken)
    }

    pub fn all_or_any_squares_using_hubs(&self, actor: usize, zone: &[usize], range: i32) -> Vec<Vec<usize>> {
        let mut to_explo: Vec<usize> = zone.to_vec();
        let mut res: Vec<Vec<usize>> = Vec::new();
        let mut found_hubs: Vec<usize> = Vec::new();
        let mut found_squares_flat: Vec<usize> = Vec::new();
        let mut guard = 0;
        while !to_explo.is_empty() && guard < 100 {
            guard += 1;
            let (new_squares_full, new_hubs_raw) = self.squares_and_hubs_within_range(actor, &to_explo, range);
            let mut new_squares = new_squares_full;
            let mut new_hubs = new_hubs_raw;
            new_squares.retain(|sq| !found_squares_flat.contains(sq));
            new_hubs.retain(|h| !found_hubs.contains(h));
            to_explo = new_hubs.clone();
            found_hubs.extend(new_hubs.iter().copied());
            found_squares_flat.extend(new_squares.iter().copied());
            res.push(new_squares);
        }
        res
    }

    pub fn squares_and_hubs_within_range(&self, actor: usize, zone: &[usize], range: i32) -> (Vec<usize>, Vec<usize>) {
        let mut res: Vec<usize> = zone.to_vec();
        let mut to_explo: Vec<usize> = zone.to_vec();
        let mut already_found: Vec<usize> = zone.to_vec();
        let mut found_hubs: Vec<usize> = Vec::new();
        let simbi = self.has_god(actor, SIMBI);
        let mut remaining = range;
        while remaining > 0 {
            let mut this_range: Vec<usize> = Vec::new();
            for sq in &to_explo {
                for n in self.neighbours(*sq, true, false) {
                    if !already_found.contains(&n) {
                        this_range.push(n);
                    }
                }
            }
            let mut water_sqs: Vec<usize> = Vec::new();
            for sq in &this_range {
                if self.coords[*sq] == WATER_SQ && !water_sqs.contains(sq) {
                    water_sqs.extend(self.expand_water(*sq));
                }
            }
            if simbi {
                let mut simbi_sqs: Vec<usize> = Vec::new();
                let snapshot = this_range.clone();
                for sq in snapshot {
                    let c = self.coords[sq];
                    if VALID_SIMBI_SQS.contains(&c) && !simbi_sqs.contains(&sq) {
                        simbi_sqs.extend(self.expand_connected(sq, &VALID_SIMBI_SQS));
                    }
                }
                this_range.extend(simbi_sqs);
            }
            this_range.extend(water_sqs);
            dedupe_preserve(&mut this_range);
            already_found.extend(this_range.iter().copied());
            for i in (0..this_range.len()).rev() {
                if self.is_hub(this_range[i]) {
                    found_hubs.push(this_range[i]);
                    this_range.remove(i);
                }
            }
            to_explo = this_range.clone();
            res.extend(this_range);
            remaining -= 1;
        }
        res.extend(found_hubs.iter().copied());
        (res, found_hubs)
    }

    pub fn allowed_placements_sec(&self, actor: usize, cman: i8, range: i32, rotation: i8) -> (Vec<usize>, Vec<usize>, Vec<usize>) {
        let (in_unique, available, taken) = self.allowed_placements_pri(actor, cman, range, rotation);
        let pri_sq = primary_craftsman_sq_from_sec(cman);
        let pri_squares = self.squares_of_same_type(pri_sq);
        let layers = self.all_or_any_squares_using_hubs(actor, &pri_squares, range);
        let flat = flatten_layers(&layers);
        let sw = self.sw();
        let mut valid = Vec::new();
        for idx in in_unique {
            let mut ok = false;
            if flat.contains(&idx) {
                ok = true;
            } else if (is_four_size(cman) || rotation == 0) && flat.contains(&(idx + 1)) {
                ok = true;
            } else if (is_four_size(cman) || rotation == 1) && flat.contains(&(idx + sw)) {
                ok = true;
            } else if is_four_size(cman) && flat.contains(&(idx + 1 + sw)) {
                ok = true;
            }
            if ok {
                valid.push(idx);
            }
        }
        (valid, available, taken)
    }

    pub fn resource_range_status_for_placing_craftsman(
        &self,
        actor: usize,
        index: usize,
        range: i32,
        res_type: i8,
        tile: i8,
        rotation: i8,
    ) -> (Vec<usize>, Vec<usize>) {
        let sw = self.sw();
        let zone = if is_four_size(tile) {
            vec![index, index + 1, index + sw, index + sw + 1]
        } else if rotation == 0 {
            vec![index, index + 1]
        } else {
            vec![index, index + sw]
        };
        let in_range = self.squares_of_types_within_range(actor, &zone, range, &[res_type]);
        let all = self.squares_of_same_type(res_type);
        let not_in: Vec<usize> = all.into_iter().filter(|sq| !in_range.contains(sq)).collect();
        (in_range, not_in)
    }

    pub fn undepleted_resources(
        &self,
        actor: usize,
        craftsman_data: &(i16, i8, i8, usize),
        range: i32,
        exclude_types: &[i8],
    ) -> Vec<usize> {
        let tile = craftsman_data.1;
        let zone = self.craftsman_zone_from_data(craftsman_data);
        let mut all_res: Vec<usize>;
        if tile == BLACKSMITH_TILE {
            all_res = self.squares_of_types_within_range(actor, &zone, range, &[WOOD_SQ, CLAY_SQ, IVORY_SQ]);
            if !exclude_types.is_empty() {
                all_res.retain(|i| !exclude_types.contains(&self.coords[*i]));
            }
        } else {
            let prim = primary_resource_sqs(tile);
            let first = prim.first().copied().unwrap_or(-1);
            all_res = self.squares_of_types_within_range(actor, &zone, range, &[first]);
        }
        if self.has_god(actor, AGWU_NSI) {
            all_res = self.squares_of_types_within_range(actor, &zone, range, &[WOOD_SQ, CLAY_SQ, IVORY_SQ, DIAMOND_SQ]);
        }
        let atete = self.has_god(actor, ATETE);
        all_res.retain(|sq| {
            let count = self.depleted_resources.iter().filter(|d| **d == *sq as i16).count();
            if !atete {
                count == 0
            } else {
                count < 2
            }
        });
        all_res
    }

    pub fn possible_craftsmen_to_raise(
        &self,
        actor: usize,
        zone: &[usize],
        range: i32,
        raise: &RaiseCtx,
    ) -> Vec<(i16, i16)> {
        let allowed = self.allowed_sqs_for_mon_raise(actor, raise);
        let layers = self.all_or_any_squares_using_hubs(actor, zone, range);
        let mut out: Vec<(i16, i16)> = Vec::new();
        for (layer_idx, layer) in layers.iter().enumerate() {
            for sq in layer {
                let coord = self.coords[*sq];
                if allowed.contains(&coord) {
                    if let Some(data) = self.get_craftsman_data_from_any_sq(*sq) {
                        if !out.iter().any(|(idx, _)| *idx == data.0) {
                            out.push((data.0, layer_idx as i16));
                        }
                    }
                }
            }
        }
        out
    }

    pub fn allowed_sqs_for_mon_raise(&self, actor: usize, raise: &RaiseCtx) -> Vec<i8> {
        // If current good has a secondary craftsman picked and we need the related primary.
        if let Some(sec) = &raise.cur_secondary {
            if raise.cur_primary.is_none() && raise.step_matches_primary() {
                let sec_coord = self.coords[sec.sq as usize];
                return vec![sec_coord - 10];
            }
        }
        let mut allowed: Vec<i8> = PRI_CRAFTSMAN_SQS.to_vec();
        // Replace with secondary if on board
        for p in &self.players {
            for (_, tile, _) in &p.craftsmen {
                match *tile {
                    SCULPTOR_TILE => allowed[0] = SCULPTOR_SQ,
                    VESSEL_MAKER_TILE => allowed[1] = VESSEL_MAKER_SQ,
                    THRONE_MAKER_TILE => allowed[2] = THRONE_MAKER_SQ,
                    _ => {}
                }
            }
        }
        if raise.completed_goods.is_empty() || self.has_god(actor, TSUI_GOAB) {
            return allowed;
        }
        for good in &raise.completed_goods {
            if let Some(first) = good.first() {
                let c = first.sq as usize;
                if c < self.coords.len() {
                    match self.coords[c] {
                        WOOD_CARVER_SQ | SCULPTOR_SQ => allowed[0] = -9,
                        POTTER_SQ | VESSEL_MAKER_SQ => allowed[1] = -9,
                        IVORY_CARVER_SQ | THRONE_MAKER_SQ => allowed[2] = -9,
                        DIAMOND_CUTTER_SQ => allowed[3] = -9,
                        BLACKSMITH_SQ => allowed[4] = -9,
                        _ => {}
                    }
                }
            }
        }
        allowed
    }
}

impl RaiseCtx {
    pub fn step_matches_primary(&self) -> bool {
        matches!(self.step, crate::model::OfferStep::PrimaryCraftsman)
    }
}

pub fn dedupe_preserve(v: &mut Vec<usize>) {
    let mut out = Vec::with_capacity(v.len());
    for x in v.drain(..) {
        if !out.contains(&x) {
            out.push(x);
        }
    }
    *v = out;
}

pub fn is_in_layers(layers: &[Vec<usize>], item: &usize) -> bool {
    layers.iter().any(|layer| layer.contains(item))
}

pub fn flatten_layers(layers: &[Vec<usize>]) -> Vec<usize> {
    let mut out = Vec::new();
    for l in layers {
        out.extend(l.iter().copied());
    }
    out
}
