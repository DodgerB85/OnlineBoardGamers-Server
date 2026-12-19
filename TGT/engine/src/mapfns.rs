// Map geometry ported from TGZmap.js. All functions take the acting seat explicitly because
// Simbi range expansion depends on the current player's god.
use crate::data::*;
use crate::model::{Game, GeoKey, RaiseCtx};
use std::rc::Rc;

pub const CRAFTSMAN_DATA_NONE: (i16, i8, i8, usize) = (-1, -1, -1, 0);

const MASK_WORDS: usize = 6; // 6*64 = 384 bits, covers 18x18 boards

#[derive(Clone, Copy, Default)]
struct Mask([u64; MASK_WORDS]);

impl Mask {
    #[inline]
    fn insert(&mut self, index: usize) -> bool {
        let word = index >> 6;
        if word >= MASK_WORDS {
            return false;
        }
        let bit = 1u64 << (index & 63);
        let fresh = self.0[word] & bit == 0;
        self.0[word] |= bit;
        fresh
    }

    #[inline]
    fn contains(&self, index: usize) -> bool {
        let word = index >> 6;
        word < MASK_WORDS && (self.0[word] & (1u64 << (index & 63))) != 0
    }

}

#[inline]
fn fill_neighbours(
    index: usize,
    sw: usize,
    len: usize,
    coords: &[i8],
    all_sqs: bool,
    remove_water: bool,
    out: &mut [usize; 8],
) -> usize {
    let mut count = 0usize;
    let col = index % sw;
    let mut push = |candidate: usize, count: &mut usize| {
        if candidate < len {
            let coord = coords.get(candidate).copied().unwrap_or(OOB_SQ);
            if coord != OOB_SQ && !(remove_water && coord == WATER_SQ) {
                out[*count] = candidate;
                *count += 1;
            }
        }
    };
    if index >= sw {
        push(index - sw, &mut count);
    }
    if index + sw < len {
        push(index + sw, &mut count);
    }
    if col > 0 {
        push(index - 1, &mut count);
    }
    if col + 1 < sw {
        push(index + 1, &mut count);
    }
    if all_sqs {
        if index >= sw && col > 0 {
            push(index - sw - 1, &mut count);
        }
        if index >= sw && col + 1 < sw {
            push(index - sw + 1, &mut count);
        }
        if index + sw < len && col > 0 {
            push(index + sw - 1, &mut count);
        }
        if index + sw < len && col + 1 < sw {
            push(index + sw + 1, &mut count);
        }
    }
    count
}

impl Game {
    pub fn sw(&self) -> usize {
        if self.map_tiles.len() == 8 { 12 } else { 18 }
    }

    pub fn is_hub(&self, index: usize) -> bool {
        let c = self.coords.get(index).copied().unwrap_or(OOB_SQ);
        (50..=100).contains(&c)
    }

    pub fn neighbours(&self, index: usize, all_sqs: bool, remove_water: bool) -> Vec<usize> {
        let mut out = [0usize; 8];
        let count = fill_neighbours(
            index,
            self.sw(),
            self.coords.len(),
            &self.coords,
            all_sqs,
            remove_water,
            &mut out,
        );
        out[..count].to_vec()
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
        let mut visited = Mask::default();
        visited.insert(index);
        let mut res = vec![index];
        let mut to_explo = vec![index];
        let sw = self.sw();
        let len = self.coords.len();
        let mut out = [0usize; 8];
        while !to_explo.is_empty() {
            let mut new_squares: Vec<usize> = Vec::new();
            for sq in &to_explo {
                let count = fill_neighbours(*sq, sw, len, &self.coords, false, false, &mut out);
                for n in &out[..count] {
                    let nc = self.coords.get(*n).copied().unwrap_or(OOB_SQ);
                    if valid_sqs.contains(&nc) && visited.insert(*n) {
                        new_squares.push(*n);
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
    fn expand_connected_kind(&self, index: usize, kind: u8) -> Rc<Vec<usize>> {
        let key = (self.map_revision, index as u16, kind);
        if let Some(cached) = self.connected_cache.borrow().get(&key) {
            return cached.clone();
        }
        let valid: &[i8] = if kind == 0 { &[WATER_SQ] } else { &VALID_SIMBI_SQS };
        let result = Rc::new(self.expand_connected(index, valid));
        let mut cache = self.connected_cache.borrow_mut();
        if cache.len() > 4096 {
            cache.clear();
        }
        cache.insert(key, result.clone());
        result
    }

    pub fn squares_in_range_layers(&self, actor: usize, zone: &[usize], range: i32) -> Vec<Vec<usize>> {
        let mut res: Vec<Vec<usize>> = Vec::new();
        let mut layer0: Vec<usize> = Vec::with_capacity(zone.len());
        let mut visited = Mask::default();
        for sq in zone {
            if visited.insert(*sq) {
                layer0.push(*sq);
            }
        }
        let mut visited_prev = Mask::default();
        for sq in &layer0 {
            visited_prev.insert(*sq);
        }
        res.push(layer0.clone());
        let mut to_explo = layer0;
        let simbi = self.has_god(actor, SIMBI);
        let mut remaining = range;
        let sw = self.sw();
        let len = self.coords.len();
        let mut neighbours = [0usize; 8];
        while remaining > 0 {
            let mut this_range: Vec<usize> = Vec::new();
            for sq in &to_explo {
                let count = fill_neighbours(*sq, sw, len, &self.coords, true, false, &mut neighbours);
                for n in neighbours[..count].iter().copied() {
                    if !visited_prev.contains(n) {
                        this_range.push(n);
                    }
                }
            }
            // water expansion
            let mut water_sqs: Vec<usize> = Vec::new();
            let mut water_seen = Mask::default();
            for sq in &this_range {
                if self.coords[*sq] == WATER_SQ && water_seen.insert(*sq) {
                    for extra in self.expand_connected_kind(*sq, 0).iter().copied() {
                        water_seen.insert(extra);
                        water_sqs.push(extra);
                    }
                }
            }
            if simbi {
                let mut simbi_sqs: Vec<usize> = Vec::new();
                let mut simbi_seen = Mask::default();
                let snapshot = this_range.clone();
                for sq in snapshot {
                    let c = self.coords[sq];
                    if VALID_SIMBI_SQS.contains(&c) && simbi_seen.insert(sq) {
                        for extra in self.expand_connected_kind(sq, 1).iter().copied() {
                            simbi_seen.insert(extra);
                            simbi_sqs.push(extra);
                        }
                    }
                }
                this_range.extend(simbi_sqs);
            }
            this_range.extend(water_sqs);
            let mut deduped: Vec<usize> = Vec::with_capacity(this_range.len());
            let mut layer_seen = Mask::default();
            for sq in this_range {
                if layer_seen.insert(sq) {
                    deduped.push(sq);
                }
            }
            for sq in &deduped {
                visited_prev.insert(*sq);
            }
            let _ = visited;
            to_explo = deduped.clone();
            res.push(deduped);
            remaining -= 1;
        }
        res
    }

    pub fn squares_in_range(&self, actor: usize, zone: &[usize], range: i32) -> Vec<usize> {
        (*self.squares_in_range_rc(actor, zone, range)).clone()
    }

    pub(crate) fn squares_in_range_rc(&self, actor: usize, zone: &[usize], range: i32) -> Rc<Vec<usize>> {
        let key = self.geo_key(actor, zone, range);
        if let Some(key) = key {
            if let Some(cached) = self.range_cache.borrow().get(&key) {
                return cached.clone();
            }
        }
        let result = Rc::new(flatten_layers(&self.squares_in_range_layers(actor, zone, range)));
        if let Some(key) = key {
            let mut cache = self.range_cache.borrow_mut();
            if cache.len() > 4096 {
                cache.clear();
            }
            cache.insert(key, result.clone());
        }
        result
    }

    fn geo_key(&self, actor: usize, zone: &[usize], range: i32) -> Option<GeoKey> {
        if zone.len() > 4 {
            return None;
        }
        let mut packed = [u16::MAX; 4];
        for (index, square) in zone.iter().enumerate() {
            packed[index] = *square as u16;
        }
        Some((
            self.map_revision,
            actor as u8,
            self.has_god(actor, SIMBI),
            range as i8,
            zone.len() as u8,
            packed,
        ))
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
        self.squares_in_range_rc(actor, zone, range)
            .iter()
            .filter(|i| types.contains(&self.coords[**i]))
            .copied()
            .collect()
    }

    pub fn get_spaces_for_monument(&self, has_nomads: bool, start_monument: bool) -> Vec<usize> {
        if start_monument {
            return self.squares_of_same_type(START_SQ);
        }
        if has_nomads {
            return self.squares_of_same_type(EMPTY_SQ);
        }
        let sw = self.sw();
        let len = self.coords.len();
        let mut out = [0usize; 8];
        let mut res = Vec::new();
        for sq in self.squares_of_same_type(EMPTY_SQ) {
            let count = fill_neighbours(sq, sw, len, &self.coords, true, false, &mut out);
            let mut blocked = false;
            for n in &out[..count] {
                if (50..=100).contains(&self.coords[*n]) {
                    blocked = true;
                    break;
                }
            }
            if !blocked {
                res.push(sq);
            }
        }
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
        let used_squares = self.squares_in_range_rc(actor, &all_cman_squares, range);
        let wanted = primary_resource_sqs(cman);
        used_squares
            .iter()
            .filter(|sq| wanted.contains(&self.coords[**sq]))
            .copied()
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
        let mut taken_mask = Mask::default();
        for sq in &taken {
            taken_mask.insert(*sq);
        }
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
            .filter(|sq| !taken_mask.contains(*sq))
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
            let mut wr_mask = Mask::default();
            let mut cr_mask = Mask::default();
            let mut ivr_mask = Mask::default();
            for sq in &wr { wr_mask.insert(*sq); }
            for sq in &cr { cr_mask.insert(*sq); }
            for sq in &ivr { ivr_mask.insert(*sq); }
            let mut out = Vec::new();
            for sq in &wr {
                if cr_mask.contains(*sq) || ivr_mask.contains(*sq) {
                    out.push(*sq);
                }
            }
            for sq in &cr {
                if wr_mask.contains(*sq) {
                    out.push(*sq);
                }
                if ivr_mask.contains(*sq) {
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
        let mut filtered_mask = Mask::default();
        for sq in &filtered {
            filtered_mask.insert(*sq);
        }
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
                        if filtered_mask.contains(idx) {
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
        (*self.all_or_any_squares_using_hubs_rc(actor, zone, range)).clone()
    }

    pub(crate) fn all_or_any_squares_using_hubs_rc(&self, actor: usize, zone: &[usize], range: i32) -> Rc<Vec<Vec<usize>>> {
        let key = self.geo_key(actor, zone, range);
        if let Some(key) = key {
            if let Some(cached) = self.hub_cache.borrow().get(&key) {
                return cached.clone();
            }
        }
        let mut to_explo: Vec<usize> = zone.to_vec();
        let mut res: Vec<Vec<usize>> = Vec::new();
        let mut found_hubs: Vec<usize> = Vec::new();
        let mut found_hub_mask = Mask::default();
        let mut found_squares_flat: Vec<usize> = Vec::new();
        let mut found_square_mask = Mask::default();
        let mut guard = 0;
        while !to_explo.is_empty() && guard < 100 {
            guard += 1;
            let pair = self.squares_and_hubs_within_range_rc(actor, &to_explo, range);
            let mut new_squares = Vec::with_capacity(pair.0.len());
            for sq in pair.0.iter().copied() {
                if !found_square_mask.contains(sq) {
                    new_squares.push(sq);
                }
            }
            let mut new_hubs = Vec::with_capacity(pair.1.len());
            for hub in pair.1.iter().copied() {
                if !found_hub_mask.contains(hub) {
                    new_hubs.push(hub);
                }
            }
            to_explo = new_hubs.clone();
            for hub in &new_hubs {
                found_hub_mask.insert(*hub);
            }
            found_hubs.extend(new_hubs.iter().copied());
            for sq in &new_squares {
                found_square_mask.insert(*sq);
            }
            found_squares_flat.extend(new_squares.iter().copied());
            res.push(new_squares);
        }
        if let Some(key) = key {
            let result = Rc::new(res);
            let mut cache = self.hub_cache.borrow_mut();
            if cache.len() > 4096 {
                cache.clear();
            }
            cache.insert(key, result.clone());
            return result;
        }
        Rc::new(res)
    }

    pub fn squares_and_hubs_within_range(&self, actor: usize, zone: &[usize], range: i32) -> (Vec<usize>, Vec<usize>) {
        (*self.squares_and_hubs_within_range_rc(actor, zone, range)).clone()
    }

    pub(crate) fn squares_and_hubs_within_range_rc(&self, actor: usize, zone: &[usize], range: i32) -> Rc<(Vec<usize>, Vec<usize>)> {
        let key = self.geo_key(actor, zone, range);
        if let Some(key) = key {
            if let Some(cached) = self.squares_hubs_cache.borrow().get(&key) {
                return cached.clone();
            }
        }
        let mut res: Vec<usize> = zone.to_vec();
        let mut to_explo: Vec<usize> = zone.to_vec();
        let mut already_found_mask = Mask::default();
        for sq in zone {
            already_found_mask.insert(*sq);
        }
        let mut found_hubs: Vec<usize> = Vec::new();
        let simbi = self.has_god(actor, SIMBI);
        let mut remaining = range;
        let sw = self.sw();
        let len = self.coords.len();
        let mut neighbours = [0usize; 8];
        while remaining > 0 {
            let mut this_range: Vec<usize> = Vec::new();
            for sq in &to_explo {
                let count = fill_neighbours(*sq, sw, len, &self.coords, true, false, &mut neighbours);
                for n in neighbours[..count].iter().copied() {
                    if !already_found_mask.contains(n) {
                        this_range.push(n);
                    }
                }
            }
            let mut water_sqs: Vec<usize> = Vec::new();
            let mut water_seen = Mask::default();
            for sq in &this_range {
                if self.coords[*sq] == WATER_SQ && water_seen.insert(*sq) {
                    for extra in self.expand_connected_kind(*sq, 0).iter().copied() {
                        water_seen.insert(extra);
                        water_sqs.push(extra);
                    }
                }
            }
            if simbi {
                let mut simbi_sqs: Vec<usize> = Vec::new();
                let mut simbi_seen = Mask::default();
                let snapshot = this_range.clone();
                for sq in snapshot {
                    let c = self.coords[sq];
                    if VALID_SIMBI_SQS.contains(&c) && simbi_seen.insert(sq) {
                        for extra in self.expand_connected_kind(sq, 1).iter().copied() {
                            simbi_seen.insert(extra);
                            simbi_sqs.push(extra);
                        }
                    }
                }
                this_range.extend(simbi_sqs);
            }
            this_range.extend(water_sqs);
            let mut deduped: Vec<usize> = Vec::with_capacity(this_range.len());
            let mut layer_seen = Mask::default();
            for sq in this_range {
                if layer_seen.insert(sq) {
                    deduped.push(sq);
                }
            }
            for sq in &deduped {
                already_found_mask.insert(*sq);
            }
            let mut non_hubs: Vec<usize> = Vec::with_capacity(deduped.len());
            let mut hub_flags: Vec<bool> = Vec::with_capacity(deduped.len());
            for sq in &deduped {
                let hub = self.is_hub(*sq);
                hub_flags.push(hub);
                if !hub {
                    non_hubs.push(*sq);
                }
            }
            let mut hub_here: Vec<usize> = Vec::new();
            for i in (0..deduped.len()).rev() {
                if hub_flags[i] {
                    hub_here.push(deduped[i]);
                }
            }
            found_hubs.extend(hub_here.iter().copied());
            res.extend(non_hubs.iter().copied());
            to_explo = non_hubs;
            remaining -= 1;
        }
        res.extend(found_hubs.iter().copied());
        if let Some(key) = key {
            let result = Rc::new((res, found_hubs));
            let mut cache = self.squares_hubs_cache.borrow_mut();
            if cache.len() > 4096 {
                cache.clear();
            }
            cache.insert(key, result.clone());
            return result;
        }
        Rc::new((res, found_hubs))
    }

    pub fn allowed_placements_sec(&self, actor: usize, cman: i8, range: i32, rotation: i8) -> (Vec<usize>, Vec<usize>, Vec<usize>) {
        let (in_unique, available, taken) = self.allowed_placements_pri(actor, cman, range, rotation);
        let pri_sq = primary_craftsman_sq_from_sec(cman);
        let pri_squares = self.squares_of_same_type(pri_sq);
        let layers = self.all_or_any_squares_using_hubs_rc(actor, &pri_squares, range);
        let mut flat_mask = Mask::default();
        for layer in layers.iter() {
            for sq in layer {
                flat_mask.insert(*sq);
            }
        }
        let sw = self.sw();
        let mut valid = Vec::new();
        for idx in in_unique {
            let mut ok = false;
            if flat_mask.contains(idx) {
                ok = true;
            } else if (is_four_size(cman) || rotation == 0) && flat_mask.contains(idx + 1) {
                ok = true;
            } else if (is_four_size(cman) || rotation == 1) && flat_mask.contains(idx + sw) {
                ok = true;
            } else if is_four_size(cman) && flat_mask.contains(idx + 1 + sw) {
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

    fn craftsman_cells_cached(&self) -> Rc<Vec<Option<(i16, i8, i8, usize)>>> {
        if let Some((rev, cells)) = &*self.cell_cache.borrow() {
            if *rev == self.map_revision {
                return cells.clone();
            }
        }
        let len = self.coords.len();
        let mut cells: Vec<Option<(i16, i8, i8, usize)>> = vec![None; len];
        for (player_index, player) in self.players.iter().enumerate() {
            for &(craftsman_sq, tile, rotation) in &player.craftsmen {
                let data = (craftsman_sq, tile, rotation, player_index);
                for cell in self.craftsman_zone_from_data(&data) {
                    if cell < len {
                        cells[cell] = Some(data);
                    }
                }
            }
        }
        let cells = Rc::new(cells);
        *self.cell_cache.borrow_mut() = Some((self.map_revision, cells.clone()));
        cells
    }

    /// Call `visit(data, hub_layer)` for each distinct craftsman offering in
    /// layer order without materialising all layers; stops when `visit` returns true.
    pub(crate) fn scan_possible_craftsmen_to_raise(
        &self,
        actor: usize,
        zone: &[usize],
        range: i32,
        raise: &RaiseCtx,
        mut visit: impl FnMut((i16, i8, i8, usize), i16) -> bool,
    ) -> bool {
        let allowed = self.allowed_sqs_for_mon_raise(actor, raise);
        let cells = self.craftsman_cells_cached();
        let mut to_explo: Vec<usize> = zone.to_vec();
        let mut found_square_mask = Mask::default();
        let mut found_hub_mask = Mask::default();
        let mut seen = Mask::default();
        let mut guard = 0;
        while !to_explo.is_empty() && guard < 100 {
            guard += 1;
            let pair = self.squares_and_hubs_within_range_rc(actor, &to_explo, range);
            let mut new_squares = Vec::with_capacity(pair.0.len());
            for sq in pair.0.iter().copied() {
                if !found_square_mask.contains(sq) {
                    new_squares.push(sq);
                }
            }
            let mut new_hubs = Vec::with_capacity(pair.1.len());
            for hub in pair.1.iter().copied() {
                if !found_hub_mask.contains(hub) {
                    new_hubs.push(hub);
                }
            }
            for hub in &new_hubs {
                found_hub_mask.insert(*hub);
            }
            for sq in &new_squares {
                found_square_mask.insert(*sq);
            }
            for sq in &new_squares {
                if !allowed.contains(&self.coords[*sq]) {
                    continue;
                }
                if let Some(data) = cells[*sq] {
                    if data.0 >= 0 && seen.insert(data.0 as usize) {
                        if visit(data, (guard - 1) as i16) {
                            return true;
                        }
                    }
                }
            }
            to_explo = new_hubs;
        }
        false
    }

    pub fn possible_craftsmen_to_raise(
        &self,
        actor: usize,
        zone: &[usize],
        range: i32,
        raise: &RaiseCtx,
    ) -> Vec<(i16, i16)> {
        let cache_key = if zone.len() == 1
            && raise.completed_goods.is_empty()
            && raise.cur_secondary.is_none()
            && raise.cur_primary.is_none()
        {
            Some((
                self.map_revision,
                actor as u8,
                self.has_god(actor, SIMBI),
                range as i8,
                zone[0] as u16,
            ))
        } else {
            None
        };
        if let Some(key) = cache_key {
            if let Some(cached) = self.possible_cache.borrow().get(&key) {
                return (**cached).clone();
            }
        }
        let mut out: Vec<(i16, i16)> = Vec::new();
        self.scan_possible_craftsmen_to_raise(actor, zone, range, raise, |data, layer| {
            out.push((data.0, layer));
            false
        });
        if let Some(key) = cache_key {
            let mut cache = self.possible_cache.borrow_mut();
            if cache.len() > 4096 {
                cache.clear();
            }
            cache.insert(key, Rc::new(out.clone()));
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
