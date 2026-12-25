//! Native Python binding used by Django.
//!
//! A saved game is its `Config` plus an ordered log of `[seat, action]`
//! entries. Every call replays the log from the config.
// ponytail: full replay per request, cache a serialized State if late games get slow.

use pyo3::prelude::*;
use serde::Deserialize;
use serde_json::{Value, json};

use crate::action::{Action, DecisionKind, RecycleSource};
use crate::cards::{EMPIRE_NAMES, MODE_NAMES, card, expansion_asset, is_topple};
use crate::state::{Config, RULES_VERSION, State};

/// Seat number that exists in no game: hides every hand and option.
const SPECTATOR: u8 = 255;

#[pyfunction]
fn rules_version() -> u32 {
    RULES_VERSION
}

fn opening(config_json: &str) -> Result<State, Value> {
    let config: Config =
        serde_json::from_str(config_json).map_err(|e| json!({"error": format!("config: {e}")}))?;
    config
        .validate()
        .map_err(|e| json!({"error": e.to_string()}))?;
    State::new(config).map_err(|e| json!({"error": e.to_string()}))
}

fn apply(state: &mut State, seat: u8, action: Action) -> Result<(), Value> {
    if seat != state.decision.player && !state.take_loyalty_choice(seat) {
        return Err(json!({"error": "notYourTurn"}));
    }
    state
        .apply(action)
        .map_err(|e| json!({"error": e.to_string()}))
}

fn transition(state: &mut State, seat: u8, action: Action) -> Result<(bool, bool), Value> {
    let deck = state.deck.len();
    let kind = state.decision.kind;
    apply(state, seat, action)?;
    let next = state.decision;
    let handoff = next.player != seat;
    let revealed = state.deck.len() != deck
        || kind == DecisionKind::SetupLoyalty
        || (handoff
            && matches!(
                next.kind,
                DecisionKind::HandSaleResponse | DecisionKind::DiscountResponse
            ));
    Ok((revealed, handoff))
}

fn replay(config_json: &str, log_json: &str) -> Result<(State, usize, usize), Value> {
    let log: Vec<(u8, Action)> =
        serde_json::from_str(log_json).map_err(|e| json!({"error": format!("log: {e}")}))?;
    let mut state = opening(config_json)?;
    let (mut last_reveal, mut last_handoff) = (0, 0);
    for (index, (seat, action)) in log.into_iter().enumerate() {
        let (revealed, handoff) = transition(&mut state, seat, action)?;
        if revealed {
            last_reveal = index + 1;
        }
        if handoff {
            last_handoff = index + 1;
        }
    }
    Ok((state, last_reveal, last_handoff))
}

/// The choice a departed seat makes: pass (Done, else No), else a random legal option.
/// Seeded from the game's progress, so a replay of the same log picks the same option.
fn passive(state: &State) -> Option<Action> {
    let legal = state.legal_actions();
    if let Some(pass) = [Action::Done, Action::No]
        .into_iter()
        .find(|a| legal.contains(a))
    {
        return Some(pass);
    }
    let mut x = (state.events.len() as u64).wrapping_mul(0x9E37_79B9_7F4A_7C15);
    x = (x ^ (x >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9); // splitmix64 finalizer
    x = (x ^ (x >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
    legal
        .get(((x ^ (x >> 31)) % legal.len().max(1) as u64) as usize)
        .copied()
}

/// Every seat whose decision is open, with the choice it makes if departed.
fn actors(state: &State) -> Value {
    if state.over {
        return json!([]);
    }
    let seats = state.loyalty_choosers();
    if seats.is_empty() {
        return json!([[state.decision.player, passive(state)]]);
    }
    json!(seats.into_iter().map(|seat| {
        let mut own = state.clone();
        own.take_loyalty_choice(seat);
        json!([seat, passive(&own)])
    }).collect::<Vec<_>>())
}

/// Replay `log` and describe the result for `viewer` (negative = spectator).
/// Returns `{view, actor, over, winner, deck, passive}` or `{error, at?}`.
#[pyfunction]
fn run(config_json: &str, log_json: &str, viewer: i32) -> String {
    let (state, last_reveal, last_handoff) = match replay(config_json, log_json) {
        Ok(state) => state,
        Err(error) => return error.to_string(),
    };
    let mut result = position(&state, viewer);
    result["lastReveal"] = json!(last_reveal);
    result["lastHandoff"] = json!(last_handoff);
    result.to_string()
}

fn position(state: &State, viewer: i32) -> Value {
    let seat = u8::try_from(viewer).unwrap_or(SPECTATOR);
    json!({
        "view": state.view(Some(seat)),
        "actor": state.decision.player,
        "actors": actors(state),
        "over": state.over,
        "winner": state.winner,
        "deck": state.deck.len(),
        "passive": if state.over { None } else { passive(state) },
    })
}

fn choice_batch(
    config: &str,
    log: &str,
    actions: &str,
    seat: i32,
    preview: bool,
) -> Result<Value, Value> {
    let (mut state, _, _) = replay(config, log)?;
    let submitted: Value =
        serde_json::from_str(actions).map_err(|e| json!({"error": format!("actions: {e}")}))?;
    let actions: Vec<Action> = serde_json::from_value(submitted.clone())
        .map_err(|e| json!({"error": format!("actions: {e}")}))?;
    if json!(actions) != submitted {
        return Err(json!({"error": "invalidActionShape"}));
    }
    if let Ok(own) = u8::try_from(seat) {
        state.take_loyalty_choice(own);
    }
    let actor = state.decision.player;
    if seat != -2 && seat != i32::from(actor) {
        return Err(json!({"error": "notYourTurn"}));
    }

    let mut entries = Vec::new();
    let mut revealed = false;
    let mut boundary = false;
    let mut before = state.clone();
    for action in actions {
        if boundary {
            return Err(json!({"error": "batchBoundary"}));
        }
        before = state.clone();
        let (hidden_reveal, handoff) = transition(&mut state, actor, action)?;
        entries.push((actor, action));
        revealed = hidden_reveal;
        boundary = revealed || state.over || handoff;
    }
    if preview && boundary {
        // A plain handoff reveals nothing: show the result, minus its options.
        if !revealed && !state.over {
            let mut shown = position(&state, i32::from(actor));
            shown["view"]["options"] = json!([]);
            return Ok(json!({"commitRequired": true, "view": shown["view"]}));
        }
        // The action that ends a turn is shown before the turn's end reveals cards.
        if let Some(&(_, last)) = entries.last() {
            let deck = before.deck.len();
            before.apply_held(last);
            if before.turn_is_spent() && before.deck.len() == deck {
                let mut held = position(&before, i32::from(actor));
                held["view"]["options"] = json!([]);
                return Ok(json!({"commitRequired": true, "view": held["view"]}));
            }
        }
        return Ok(json!({"commitRequired": true}));
    }
    let mut result = position(&state, i32::from(actor));
    result["entries"] = json!(entries);
    result["revealed"] = json!(revealed);
    Ok(result)
}

#[pyfunction]
fn batch(config: &str, log: &str, actions: &str, seat: i32, preview: bool) -> String {
    choice_batch(config, log, actions, seat, preview)
        .unwrap_or_else(|error| error)
        .to_string()
}

#[derive(Deserialize)]
#[serde(untagged)]
enum Entry {
    Decision(u8, Action, Option<u64>),
    System {
        kind: String,
        seat: u8,
        time: u64,
        to: Option<usize>,
        #[serde(default)]
        finished: bool,
        winner: Option<u8>,
    },
}

/// Art lookup keys, matching the card view's `number` / `expansionAsset`.
fn card_face(id: u8) -> Value {
    json!({"number": expansion_asset(id).map(|a| a + 93).unwrap_or(id + 1), "expansionAsset": expansion_asset(id)})
}

/// Public results of one decision, found by comparing the positions around it.
fn add_changes(row: &mut Value, before: &State, after: &State, action: Action) {
    let purchased = match action {
        Action::Purchase { row, col } => before.market[row as usize][col as usize],
        _ => None,
    };
    let left_behind = |from: &State, to: &State, skip: Option<u8>| -> Vec<Value> {
        from.market
            .iter()
            .flatten()
            .flatten()
            .filter(|&&id| Some(id) != skip && !to.market.iter().flatten().any(|&slot| slot == Some(id)))
            .map(|&id| match is_topple(id) {
                true => json!({"name": "Topple", "topple": true}),
                false => json!({"name": card(id).name, "face": card_face(id)}),
            })
            .collect()
    };
    row["discarded"] = json!(left_behind(before, after, purchased));
    row["drawn"] = json!(left_behind(after, before, None));
    let seats = 0..before.players as usize;
    row["rupees"] = json!(
        seats
            .clone()
            .map(|p| i16::from(after.rupees[p]) - i16::from(before.rupees[p]))
            .collect::<Vec<_>>()
    );
    if after.regime != before.regime {
        row["regime"] = json!(MODE_NAMES[after.regime as usize]);
    }
    // The setup choices stay secret.
    if before.decision.kind != DecisionKind::SetupLoyalty {
        row["loyalty"] = json!(
            seats
                .filter(|&p| after.loyalty[p] != before.loyalty[p])
                .map(|p| json!({"seat": p, "empire": EMPIRE_NAMES[after.loyalty[p] as usize]}))
                .collect::<Vec<_>>()
        );
    }
}

/// `actor` is the logged seat: in the simultaneous loyalty pick it is not `decision.player`.
fn decision_row(state: &State, actor: u8, action: Action, viewer: u8, time: Option<u64>) -> Value {
    use DecisionKind::*;
    let kind = state.decision.kind;
    // Private choices never appear in the history index. The position at each
    // step exposes the proposal only to the parties allowed to see it then.
    let choice = match (kind, action) {
        (
            SetupLoyalty | HandSalePrice | HandSaleCard | HandSaleResponse | PlayPay
            | DiscountAmount | DiscountResponse,
            _,
        )
        | (_, Action::PurchasePlayer(_)) => Value::Null,
        (_, Action::Play { .. } | Action::Discard { .. }) if viewer != actor => {
            json!(if matches!(action, Action::Play { .. }) {
                "play"
            } else {
                "discard"
            })
        }
        _ => json!(action),
    };
    let card_id = match action {
        Action::Purchase { row, col } | Action::Market { row, col } => state
            .market
            .get(row as usize)
            .and_then(|row| row.get(col as usize))
            .copied()
            .flatten(),
        Action::Play { card, .. } | Action::Discard { card } if viewer == actor => Some(card),
        Action::Ability { card, .. }
        | Action::Card(card)
        | Action::Activate(card)
        | Action::Capability(card)
        | Action::Augment(card)
        | Action::Wazir { card, .. }
        | Action::Release { card, .. }
        | Action::Capture { card, .. }
        | Action::Spy { card, .. }
        | Action::PlaceUnit(RecycleSource::Spy { card, .. })
        | Action::Recycle(RecycleSource::Spy { card, .. })
            if !choice.is_null() =>
        {
            Some(card)
        }
        _ => None,
    };
    json!({
        "seat": actor, "time": time, "kind": kind, "choice": choice,
        "contextKind": state.decision_context_kind(),
        "card": card_id.map(|id| if is_topple(id) { "Topple" } else { card(id).name }),
        "face": card_id.filter(|&id| !is_topple(id)).map(card_face),
    })
}

fn step_view(state: &State, viewer: i32, finish: &Option<(Option<u8>, &String)>) -> Value {
    let seat = if viewer == -2 {
        state.decision.player
    } else {
        u8::try_from(viewer).unwrap_or(SPECTATOR)
    };
    let mut view = state.view(Some(seat));
    view["options"] = json!([]);
    if let Some((winner, reason)) = finish {
        view["over"] = json!(true);
        view["winner"] = json!(winner);
        view["endReason"] = json!(reason);
    }
    view
}

// `all` also returns the view after every prefix (index = step) in "views".
fn timeline(
    config: &str,
    entries: &[Entry],
    viewer: i32,
    admin: bool,
    all: bool,
) -> Result<Value, Value> {
    let initial = opening(config)?;
    let mut state = initial.clone();
    let mut log = Vec::new();
    let mut rows = vec![json!({"kind": "start", "step": 0})];
    let mut departed = Vec::new();
    let mut finish = None;
    let mut viewer = viewer;
    let mut views = Vec::new();
    if all {
        views.push(step_view(&state, viewer, &finish));
    }
    for (index, entry) in entries.iter().enumerate() {
        let step = index + 1;
        let mut row = match entry {
            Entry::Decision(seat, action, time) => {
                let pov = if viewer == -2 {
                    *seat
                } else {
                    u8::try_from(viewer).unwrap_or(SPECTATOR)
                };
                let mut row = decision_row(&state, *seat, *action, pov, *time);
                let before = state.clone();
                apply(&mut state, *seat, *action)?;
                add_changes(&mut row, &before, &state, *action);
                row["events"] = json!(state.events);
                if let Some(id) = state
                    .events
                    .iter()
                    .find_map(|event| event.strip_prefix("play ")?.parse::<u8>().ok())
                {
                    row["card"] = json!(card(id).name);
                    row["face"] = card_face(id);
                }
                log.push((*seat, *action));
                if state.over {
                    row["winner"] = json!(state.winner);
                    row["finished"] = json!(true);
                }
                row
            }
            Entry::System {
                kind,
                seat,
                time,
                to,
                finished,
                winner,
            } => {
                if let Some(length) = to {
                    log.truncate(*length);
                    state = initial.clone();
                    for &(seat, action) in &log {
                        apply(&mut state, seat, action)?;
                    }
                } else {
                    departed.push(*seat);
                    if !admin && i32::from(*seat) == viewer {
                        viewer = -1;
                    }
                }
                if *finished {
                    finish = Some((*winner, kind));
                }
                json!({"kind": kind, "seat": seat, "time": time, "finished": finished, "winner": winner})
            }
        };
        row["step"] = json!(step);
        rows.push(row);
        if all {
            views.push(step_view(&state, viewer, &finish));
        }
    }
    let view = step_view(&state, viewer, &finish);
    Ok(json!({"rows": rows, "view": view, "views": views, "departed": departed}))
}

#[pyfunction]
fn history(config: &str, entries: &str, viewer: i32, admin: bool) -> String {
    let result = serde_json::from_str::<Vec<Entry>>(entries)
        .map_err(|e| json!({"error": format!("history: {e}")}))
        .and_then(|entries| timeline(config, &entries, viewer, admin, false));
    result.unwrap_or_else(|error| error).to_string()
}

#[pyfunction]
#[pyo3(name = "replay")]
fn replay_all(config: &str, entries: &str, viewer: i32, admin: bool) -> String {
    let result = serde_json::from_str::<Vec<Entry>>(entries)
        .map_err(|e| json!({"error": format!("replay: {e}")}))
        .and_then(|entries| timeline(config, &entries, viewer, admin, true));
    result.unwrap_or_else(|error| error).to_string()
}

/// Batched self-play for training: `n` games stepped in parallel with the GIL
/// released. Observations are little-endian f32 bytes and masks u8 bytes, for
/// `numpy.frombuffer(...).reshape(n, -1)`. Not used by Django.
#[pyclass(name = "VecEnv")]
struct PyVecEnv(crate::state::rl::VecEnv);

#[pymethods]
impl PyVecEnv {
    #[new]
    #[pyo3(signature = (n, config_json, threads = 0))]
    fn new(n: usize, config_json: &str, threads: usize) -> PyResult<Self> {
        let config: Config = serde_json::from_str(config_json)
            .map_err(|e| pyo3::exceptions::PyValueError::new_err(e.to_string()))?;
        crate::state::rl::VecEnv::new(n, config, threads)
            .map(PyVecEnv)
            .map_err(|e| pyo3::exceptions::PyValueError::new_err(e.0))
    }

    /// `(observations, legal_masks, seats_to_play)`.
    fn observe<'py>(
        &self,
        py: Python<'py>,
    ) -> (Bound<'py, pyo3::types::PyBytes>, Bound<'py, pyo3::types::PyBytes>, Vec<u8>) {
        use crate::state::rl::{ACTION_SPACE, OBSERVATION_SIZE};
        let n = self.0.games.len();
        let (obs, mask, seats) = py.detach(|| {
            let mut obs = vec![0f32; n * OBSERVATION_SIZE];
            let mut mask = vec![0u8; n * ACTION_SPACE];
            let seats = self.0.observe(&mut obs, &mut mask);
            let obs: Vec<u8> = obs.iter().flat_map(|f| f.to_le_bytes()).collect();
            (obs, mask, seats)
        });
        (
            pyo3::types::PyBytes::new(py, &obs),
            pyo3::types::PyBytes::new(py, &mask),
            seats,
        )
    }

    /// One action index per game; returns `(done, winner)` lists, winner -1
    /// for none. Finished games restart in place.
    fn step(&mut self, py: Python<'_>, actions: Vec<usize>) -> PyResult<(Vec<bool>, Vec<i8>)> {
        let results = py
            .detach(|| self.0.step(&actions))
            .map_err(pyo3::exceptions::PyValueError::new_err)?;
        Ok(results
            .iter()
            .map(|r| (r.done, r.winner.map_or(-1, |w| w as i8)))
            .unzip())
    }
}

#[pymodule]
fn ppf_engine(module: &Bound<'_, PyModule>) -> PyResult<()> {
    module.add_function(wrap_pyfunction!(rules_version, module)?)?;
    module.add_function(wrap_pyfunction!(run, module)?)?;
    module.add_function(wrap_pyfunction!(batch, module)?)?;
    module.add_function(wrap_pyfunction!(history, module)?)?;
    module.add_function(wrap_pyfunction!(replay_all, module)?)?;
    module.add_class::<PyVecEnv>()?;
    module.add("OBSERVATION_SIZE", crate::state::rl::OBSERVATION_SIZE)?;
    module.add("ACTION_SPACE", crate::state::rl::ACTION_SPACE)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_loyalty_row_names_the_seat_that_picked() {
        let config = r#"{"players":3,"seed":9}"#;
        let mut state = opening(config).unwrap();
        let mut entries = Vec::new();
        for seat in [2, 1] {
            assert!(state.take_loyalty_choice(seat));
            let action = state.legal_actions()[0];
            apply(&mut state, seat, action).unwrap();
            entries.push(Entry::Decision(seat, action, None));
        }
        let rows = timeline(config, &entries, -1, false, false).unwrap();
        let seats: Vec<_> = rows["rows"].as_array().unwrap().iter().filter_map(|row| row["seat"].as_u64()).collect();
        assert_eq!(&seats[seats.len() - 2..], [2, 1]);
    }

    #[test]
    fn departed_seats_pass_when_they_can_else_pick_a_legal_option() {
        let mut state = opening(r#"{"players":3,"seed":9}"#).unwrap();
        let mut picks = std::collections::BTreeSet::new();
        for _ in 0..300 {
            let Some(action) = passive(&state) else { break };
            let legal = state.legal_actions();
            assert!(legal.contains(&action));
            if legal.contains(&Action::Done) {
                assert_eq!(action, Action::Done);
            } else if legal.contains(&Action::No) {
                assert_eq!(action, Action::No);
            } else if legal.len() > 1 {
                picks.insert(legal.iter().position(|a| *a == action).unwrap());
            }
            assert_eq!(passive(&state), Some(action)); // same state, same pick
            let seat = state.decision.player;
            apply(&mut state, seat, action).unwrap();
        }
        assert!(
            picks.len() > 1,
            "fallback must not always take the first option"
        );
    }

    #[test]
    fn preview_is_opaque_at_a_handoff_and_batches_cannot_cross_it() {
        let config = r#"{"players":2,"seed":123}"#;
        let mut state = opening(config).unwrap();
        let first = passive(&state).unwrap();
        apply(&mut state, 0, first).unwrap();
        let second = passive(&state).unwrap();
        assert_eq!(
            choice_batch(config, "[]", &json!([first]).to_string(), -2, true),
            Ok(json!({"commitRequired": true}))
        );
        assert_eq!(
            choice_batch(config, "[]", &json!([first, second]).to_string(), -2, false),
            Err(json!({"error": "batchBoundary"}))
        );

        apply(&mut state, 1, second).unwrap();
        let log = json!([(0, first), (1, second)]).to_string();
        let chosen = state
            .legal_actions()
            .into_iter()
            .find(|a| {
                matches!(a, Action::Purchase { row, col }
                if !is_topple(state.market[*row as usize][*col as usize].unwrap()))
            })
            .unwrap();
        let deck = state.deck.len();
        let preview = choice_batch(config, &log, &json!([chosen]).to_string(), -2, true).unwrap();
        assert_eq!(preview["deck"], deck);
        // A turn takes two actions; finish it with legal ones (never Done).
        let mut turn = vec![chosen];
        let mut rest = state.clone();
        apply(&mut rest, 1, chosen).unwrap();
        while !rest.over && rest.decision.player == 1 {
            let next = *rest.legal_actions().iter().find(|a| **a != Action::Done).unwrap();
            apply(&mut rest, 1, next).unwrap();
            turn.push(next);
        }
        let turn = json!(turn).to_string();
        // The turn's last action shows, but not the cards its end draws.
        let held = choice_batch(config, &log, &turn, -2, true).unwrap();
        assert_eq!(held["commitRequired"], true);
        assert_eq!(held["view"]["deck"], deck);
        assert_eq!(held["view"]["options"], json!([]));
        let commit = choice_batch(config, &log, &turn, -2, false).unwrap();
        assert!(commit["deck"].as_u64().unwrap() < deck as u64);
    }

    #[test]
    fn replay_positions_equal_history_of_every_prefix() {
        let config = r#"{"players":3,"seed":7}"#;
        let mut state = opening(config).unwrap();
        let mut entries = Vec::new();
        for _ in 0..60 {
            let Some(action) = passive(&state) else { break };
            let seat = state.decision.player;
            apply(&mut state, seat, action).unwrap();
            entries.push(json!([seat, action, 1]));
        }
        entries.push(json!({"kind": "resign", "seat": 1, "time": 2}));
        for (viewer, admin) in [(0, false), (1, false), (-1, false), (-2, false), (1, true)] {
            let all = serde_json::from_value::<Vec<Entry>>(json!(entries)).unwrap();
            let full = timeline(config, &all, viewer, admin, true).unwrap();
            let views = full["views"].as_array().unwrap();
            assert_eq!(views.len(), entries.len() + 1);
            for k in 0..=entries.len() {
                let prefix = serde_json::from_value::<Vec<Entry>>(json!(entries[..k])).unwrap();
                let one = timeline(config, &prefix, viewer, admin, false).unwrap();
                assert_eq!(views[k], one["view"], "viewer {viewer} step {k}");
            }
        }
    }
}
