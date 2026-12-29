//! Native Python binding used by Django (same API as PPF's).
//!
//! A saved game is its `Config` plus an ordered log of `[seat, action]`
//! entries. Every call replays the log from the config.
// ponytail: full replay per request, cache a serialized State if late games get slow.

use pyo3::prelude::*;
use serde::Deserialize;
use serde_json::{Value, json};

use crate::action::Action;
use crate::state::{Config, RULES_VERSION, State};

/// Seat number that exists in no game: hides every hand and option.
const SPECTATOR: u8 = 255;
/// Practice games: the creator acts for whichever seat must act.
const HOTSEAT: i32 = -2;

#[pyfunction]
fn rules_version() -> u32 {
    RULES_VERSION
}

fn opening_with(
    config_json: &str,
    legacy_setup: bool,
    legacy_treasury: bool,
) -> Result<State, Value> {
    let mut config: Config =
        serde_json::from_str(config_json).map_err(|e| json!({"error": format!("config: {e}")}))?;
    config.legacy_setup = legacy_setup;
    config.legacy_treasury = legacy_treasury;
    State::new(config).map_err(|e| json!({"error": e.to_string()}))
}

#[cfg(test)]
fn opening(config_json: &str) -> Result<State, Value> {
    opening_with(config_json, false, false)
}

fn apply(state: &mut State, seat: u8, action: &Action) -> Result<(), Value> {
    *state = state
        .apply(seat, action)
        .map_err(|e| json!({"error": e.to_string()}))?;
    Ok(())
}

/// The seat that takes `action`: transfers come from their giver, everything
/// else from the deciding seat.
fn giver(state: &State, action: &Action) -> Option<u8> {
    match *action {
        Action::GiveCash { from, .. }
        | Action::GiveEnterprise { from, .. }
        | Action::GiveBlackmail { from, .. }
        | Action::GiveShare { from, .. }
        | Action::GiveImmatureShare { from, .. }
        | Action::GiveFirmShare { from, .. }
        | Action::GivePromise { from, .. }
        | Action::GiveCubes { from, .. }
        | Action::GiveButton { from, .. }
        | Action::CrownTrade { seat: from, .. } => Some(from),
        _ => state.decision.seat,
    }
}

/// Apply and say whether it revealed hidden information (a die, a shuffle or
/// a draw) and whether the decision moved to another seat.
fn transition(state: &mut State, seat: u8, action: &Action) -> Result<(bool, bool), Value> {
    let before = (
        state.rng,
        state.london_deck.len(),
        state.law_deck.len(),
        state.tile_stack.len(),
        state.ai_deck.len(),
    );
    apply(state, seat, action)?;
    let after = (
        state.rng,
        state.london_deck.len(),
        state.law_deck.len(),
        state.tile_stack.len(),
        state.ai_deck.len(),
    );
    Ok((before != after, state.decision.seat != Some(seat)))
}

fn set_legacy_rules(state: &mut State, historical: bool, mergers: bool, shares: bool) {
    state.config.legacy_mergers = historical && mergers;
    state.config.legacy_share_transfers = historical && shares;
}

fn replay_rules_with(
    config_json: &str,
    log: &[(u8, Action)],
    legacy_setup: bool,
    legacy_treasury: bool,
    mergers: bool,
    shares: bool,
) -> Result<(State, usize, usize), Value> {
    let mut state = opening_with(config_json, legacy_setup, legacy_treasury)?;
    let (mut last_reveal, mut last_handoff) = (0, 0);
    for (index, (seat, action)) in log.iter().enumerate() {
        let historical = state.config.legacy_rules_before.is_none_or(|before| index < before);
        set_legacy_rules(&mut state, historical, mergers, shares);
        let (revealed, handoff) = transition(&mut state, *seat, action)?;
        if revealed {
            last_reveal = index + 1;
        }
        if handoff {
            last_handoff = index + 1;
        }
    }
    set_legacy_rules(&mut state, false, false, false);
    Ok((state, last_reveal, last_handoff))
}

/// The current rules first, then the legacy combinations older logs were saved under.
const LEGACY_MODES: [(bool, bool); 4] = [(false, false), (false, true), (true, true), (true, false)];

fn replay(config_json: &str, log_json: &str) -> Result<(State, usize, usize), Value> {
    let log: Vec<(u8, Action)> =
        serde_json::from_str(log_json).map_err(|e| json!({"error": format!("log: {e}")}))?;
    let mut first_error = None;
    for (legacy_setup, legacy_treasury) in LEGACY_MODES {
        for (mergers, shares) in LEGACY_MODES {
            match replay_rules_with(config_json, &log, legacy_setup, legacy_treasury, mergers, shares) {
                Ok(result) => return Ok(result),
                Err(error) => {
                    if first_error.is_none() {
                        first_error = Some(error);
                    }
                }
            }
        }
    }
    Err(first_error.unwrap())
}

/// The choice a departed seat makes: Done, else No, else the first option.
/// Hidden-card decisions are encoded as opaque slots so this published field leaks nothing.
fn passive(state: &State) -> Option<Action> {
    let legal = state.legal_actions();
    if state.decision.kind == crate::action::Kind::Prestige {
        if let Some(action) = legal.first() {
            match *action {
                Action::TakeCard(c) | Action::DiscardCard(c) => {
                    if let Some(slot) = state.display.iter().position(|&x| x == c) {
                        return Some(if matches!(*action, Action::TakeCard(_)) {
                            Action::TakeCard(crate::state::OPAQUE + slot as u8)
                        } else {
                            Action::DiscardCard(crate::state::OPAQUE + slot as u8)
                        });
                    }
                }
                _ => {}
            }
        }
    }
    if state.decision.kind == crate::action::Kind::SetupDraft {
        if let Some(draft) = state.draft.as_ref() {
            if let Some(&card) = draft.drawn.first() {
                if let Some(slot) = draft.drawn.iter().position(|&x| x == card) {
                    return Some(Action::Card(crate::state::OPAQUE + slot as u8));
                }
            }
        }
    }
    [Action::Done, Action::No]
        .into_iter()
        .find(|a| legal.contains(a))
        .or_else(|| legal.first().cloned())
}

/// The view for one seat, with its options: decision answers while it decides,
/// and the binding transfers it may make at any time.
/// The deciding seat's legal actions, with hidden information replaced by public placeholders.
fn redact_public_options(state: &State) -> Vec<Action> {
    use crate::action::Kind;
    if state.decision.kind == Kind::SetupDraft {
        return vec![];
    }
    state
        .legal_actions()
        .into_iter()
        .filter_map(|action| match action {
            Action::TakeCard(c) | Action::DiscardCard(c) => {
                let card = if c < 10 || c >= crate::state::OPAQUE {
                    // A facedown display card is shown as OPAQUE + its slot, as in view.display.
                    let slot = if c >= crate::state::OPAQUE {
                        (c - crate::state::OPAQUE) as usize
                    } else {
                        state.display.iter().position(|&x| x == c)?
                    };
                    crate::state::OPAQUE + slot as u8
                } else {
                    c
                };
                Some(if matches!(action, Action::TakeCard(_)) {
                    Action::TakeCard(card)
                } else {
                    Action::DiscardCard(card)
                })
            }
            // which cards the player holds, or the targets of the one it is about to play
            Action::Done => Some(Action::Done),
            _ if state.decision.kind == Kind::BlackmailWindow => None,
            Action::Retire { letters: true, .. } => None,
            other => Some(other),
        })
        .collect()
}

fn seat_view(state: &State, seat: u8) -> Value {
    let mut view = json!(state.view(Some(seat)));
    let deciding = state.decision.seat == Some(seat);
    let seated = usize::from(seat) < state.players.len() && !state.is_over();
    view["options"] = json!(if deciding { state.legal_actions() } else { vec![] });
    view["publicOptions"] = json!(if state.decision.seat.is_some() {
        redact_public_options(state)
    } else {
        vec![]
    });
    view["transfers"] = json!(if seated { state.legal_transfers(seat) } else { vec![] });
    // Only public holdings may be requested; another family's blackmail stays hidden.
    let requests: Vec<Action> = if seated {
        (0..state.players.len() as u8)
            .filter(|&other| other != seat)
            .flat_map(|other| state.legal_transfers(other))
            .filter(|action| matches!(action,
                Action::GiveCash { to, .. }
                | Action::GiveEnterprise { to, .. }
                | Action::GiveShare { to, .. }
                | Action::GiveImmatureShare { to, .. }
                | Action::GiveFirmShare { to, .. }
                | Action::GivePromise { to, .. }
                | Action::GiveCubes { to, .. }
                | Action::GiveButton { to, .. } if *to == seat))
            .collect()
    } else { vec![] };
    view["requestOptions"] = json!(requests);
    view["strategyBidsRevealed"] = json!(state.firms.iter().flatten().all(|f| f.strategy.is_some()));
    view["over"] = json!(state.is_over());
    view["lastRolls"] = json!(rolls_since(state, state.log_mark.min(state.log.len())));
    // the top tile's region side is public (it picks where events happen); its event side and the order stay hidden
    view["tileTop"] = json!(state.tile_stack.last().map(|&t| crate::data::data().tile_region[t as usize]));
    if state.decision.kind == crate::action::Kind::DeployExhaust {
        // what the commander has exhausted against the region's strength: dice = force - strength
        view["deploy"] = json!({"force": state.ctx.cur, "strength": state.empire_strength(state.ctx.target)});
    }
    view["lastNotes"] = json!(notes_since(state, state.log_mark.min(state.log.len())));
    view["aiCard"] = json!(ai_card(state));
    view["log"] = json!([]);
    view
}

/// How the Crown breaks ties now: the faceup AI card, read against the public back of the deck's top card.
fn ai_card(state: &State) -> Option<Value> {
    let cards = &crate::data::data().ai_cards;
    let face = &cards[usize::from(state.ai_face?)];
    let top = &cards[usize::from(*state.ai_deck.last()?)];
    Some(json!({
        // cards share backs: the first one with this back stands for it, so the top card stays secret
        "back": cards.iter().position(|card| card.back == top.back),
        "presidencies": state.ai_presidencies(),
        "clockwise": state.ai_clockwise(),
        "splay": face.splay,
        "regions": face.regions,
    }))
}

/// The dice rolls recorded in the engine log from `from` on.
fn rolls_since(state: &State, from: usize) -> Vec<Value> {
    log_since(state, from, true)
}

/// The outcome notes (law passed or failed, loot) recorded from `from` on.
fn notes_since(state: &State, from: usize) -> Vec<Value> {
    log_since(state, from, false)
}

fn log_since(state: &State, from: usize, dice: bool) -> Vec<Value> {
    state.log[from..]
        .iter()
        .filter_map(|line| serde_json::from_str::<Value>(line).ok())
        .filter(|line| line.get("dice").is_some() == dice)
        .collect()
}

/// Automatic steps (attrition, bonuses, revenue, events, upkeep) have no
/// decision of their own: summarise what changed when an action ran through them.
fn auto_note(before: &State, after: &State) -> Option<Value> {
    use crate::state::Phase::*;
    let order = [LondonAttrition, Bonuses, Revenue, Events, Upkeep];
    let phases: Vec<_> = order
        .iter()
        .filter(|p| {
            let (a, b) = (before.phase as usize, after.phase as usize);
            let k = **p as usize;
            if before.turn != after.turn || before.turns_played != after.turns_played {
                k > a || k < b
            } else {
                a < k && k < b
            }
        })
        .collect();
    if phases.is_empty() {
        return None;
    }
    let delta = |f: &dyn Fn(&crate::state::Player) -> i64| -> Vec<i64> {
        before.players.iter().zip(&after.players).map(|(x, y)| f(y) - f(x)).collect()
    };
    let lost: Vec<usize> = crate::action::Office::all()
        .filter(|o| before.holder(*o).is_some() && before.holder(*o) != after.holder(*o))
        .map(|o| o.ix())
        .collect();
    let tiles: Vec<u8> = after.tile_discard.iter().skip(before.tile_discard.len()).copied().collect();
    let events: Vec<&str> = tiles
        .iter()
        .map(|t| crate::data::data().tiles[usize::from(*t)].event.as_str())
        .collect();
    Some(json!({
        "phases": phases,
        "cash": delta(&|p| i64::from(p.cash)),
        "vp": delta(&|p| i64::from(p.vp)),
        "balance": after.balance - before.balance,
        "standing": i32::from(after.standing) - i32::from(before.standing),
        "vacated": lost,
        "events": events,
        "newTurn": after.turn != before.turn,
    }))
}

fn position(state: &State, viewer: i32) -> Value {
    let seat = u8::try_from(viewer).unwrap_or(SPECTATOR);
    json!({
        "view": seat_view(state, seat),
        "actor": state.decision.seat,
        "over": state.is_over(),
        "winner": state.winner,
        "passive": if state.is_over() { None } else { passive(state) },
    })
}

/// Replay `log` and describe the result for `viewer` (negative = spectator).
/// Returns `{view, actor, over, winner, passive, lastReveal, lastHandoff}` or `{error}`.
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

    let mut entries = Vec::new();
    let mut revealed = false;
    let mut boundary = false;
    let mut acting = None;
    for action in actions {
        if boundary {
            return Err(json!({"error": "batchBoundary"}));
        }
        let actor = if seat == HOTSEAT {
            giver(&state, &action).ok_or_else(|| json!({"error": "gameOver"}))?
        } else {
            u8::try_from(seat).map_err(|_| json!({"error": "notYourTurn"}))?
        };
        // One batch is one seat's run of choices.
        if acting.is_some_and(|a| a != actor) {
            return Err(json!({"error": "batchBoundary"}));
        }
        acting = Some(actor);
        let (hidden_reveal, handoff) = transition(&mut state, actor, &action)?;
        entries.push((actor, action));
        revealed = hidden_reveal;
        boundary = revealed || state.is_over() || handoff;
    }
    // A reveal (dice, draws) must be saved before anyone sees it. A plain handoff or the game end
    // shows nothing hidden, so its preview may return the view.
    if preview && revealed {
        return Ok(json!({"commitRequired": true}));
    }
    let mut result = position(&state, acting.map_or(-1, i32::from));
    if preview && boundary {
        result["commitRequired"] = json!(true);
        result["handoff"] = json!(true);
    }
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

fn decision_row(state: &State, seat: u8, action: &Action, viewer: u8, time: Option<u64>) -> Value {
    // Blackmail cards change hands facedown: only the two parties see which.
    let private = matches!(action, Action::GiveBlackmail { from, to, .. } if viewer != *from && viewer != *to);
    // Facedown London display cards and private setup-draft cards stay hidden from others.
    let hidden_card = viewer != seat
        && match action {
            Action::TakeCard(c) | Action::DiscardCard(c) => {
                *c < 10 || *c >= crate::state::OPAQUE
            }
            _ => false,
        };
    let hidden_setup = viewer != seat
        && state.decision.kind == crate::action::Kind::SetupDraft
        && matches!(action, Action::Card(_));
    let choice = if matches!(action, Action::Strategy { .. }) && viewer != seat {
        json!("strategy")
    } else if private {
        json!("giveBlackmail")
    } else if hidden_setup {
        json!("setupDraft")
    } else if hidden_card {
        match action {
            Action::TakeCard(_) => json!("takeCard"),
            _ => json!("discardCard"),
        }
    } else {
        json!(action)
    };
    // The bits of the position, as this viewer saw it when choosing, that history labels read
    // (office being filled, dial and law, dice): a few fields instead of the whole replay.
    let mut seen = json!(state.view(Some(viewer)));
    let mut before = json!({"ctx": seen["ctx"].take(), "dial": seen["dial"].take(), "vote": seen["vote"].take(), "decision": seen["decision"].take()});
    if state.decision.kind == crate::action::Kind::DeployExhaust {
        before["deploy"] = json!({"force": state.ctx.cur, "strength": state.empire_strength(state.ctx.target)});
    }
    if matches!(state.decision.kind, crate::action::Kind::MergeDrop | crate::action::Kind::FirmConsent) {
        for field in ["firm_prop", "merge_returns", "merge_excess"] {
            before[field] = seen[field].take();
        }
    }
    json!({"seat": seat, "time": time, "kind": state.decision.kind, "choice": choice, "before": before})
}

fn step_view(state: &State, viewer: i32, finish: &Option<(Option<u8>, &String)>) -> Value {
    let seat = if viewer == HOTSEAT {
        state.decision.seat.unwrap_or(SPECTATOR)
    } else {
        u8::try_from(viewer).unwrap_or(SPECTATOR)
    };
    let mut view = seat_view(state, seat);
    view["options"] = json!([]);
    view["transfers"] = json!([]);
    if let Some((winner, reason)) = finish {
        view["over"] = json!(true);
        view["winner"] = json!(winner);
        view["endReason"] = json!(reason);
        view["publicOptions"] = json!([]);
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
    let mut first_error = None;
    for (legacy_setup, legacy_treasury) in LEGACY_MODES {
        for (mergers, shares) in LEGACY_MODES {
            match timeline_with(config, entries, viewer, admin, all, legacy_setup, legacy_treasury, mergers, shares) {
                Ok(value) => return Ok(value),
                Err(error) => {
                    if first_error.is_none() {
                        first_error = Some(error);
                    }
                }
            }
        }
    }
    Err(first_error.unwrap())
}

fn timeline_with(
    config: &str,
    entries: &[Entry],
    viewer: i32,
    admin: bool,
    all: bool,
    legacy_setup: bool,
    legacy_treasury: bool,
    mergers: bool,
    shares: bool,
) -> Result<Value, Value> {
    let initial = opening_with(config, legacy_setup, legacy_treasury)?;
    let mut state = initial.clone();
    let mut log: Vec<(u8, Action)> = Vec::new();
    let mut log_indices = Vec::new();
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
                let historical = state.config.legacy_rules_timeline_before.is_none_or(|before| index < before);
                set_legacy_rules(&mut state, historical, mergers, shares);
                let pov = if viewer == HOTSEAT {
                    *seat
                } else {
                    u8::try_from(viewer).unwrap_or(SPECTATOR)
                };
                let mut row = decision_row(&state, *seat, action, pov, *time);
                let (before, logged) = (state.clone(), state.log.len());
                apply(&mut state, *seat, action)?;
                let rolls = rolls_since(&state, logged);
                if !rolls.is_empty() {
                    row["rolls"] = json!(rolls);
                }
                let notes = notes_since(&state, logged);
                if !notes.is_empty() {
                    row["notes"] = json!(notes);
                }
                if let Some(note) = auto_note(&before, &state) {
                    row["auto"] = note;
                }
                log.push((*seat, action.clone()));
                log_indices.push(index);
                if state.is_over() {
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
                    log_indices.truncate(*length);
                    state = initial.clone();
                    for (&index, (seat, action)) in log_indices.iter().zip(&log) {
                        let historical = state.config.legacy_rules_timeline_before.is_none_or(|before| index < before);
                        set_legacy_rules(&mut state, historical, mergers, shares);
                        apply(&mut state, *seat, action)?;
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
        set_legacy_rules(&mut state, false, false, false);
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

#[pymodule]
fn jcs_engine(module: &Bound<'_, PyModule>) -> PyResult<()> {
    module.add_function(wrap_pyfunction!(rules_version, module)?)?;
    module.add_function(wrap_pyfunction!(run, module)?)?;
    module.add_function(wrap_pyfunction!(batch, module)?)?;
    module.add_function(wrap_pyfunction!(history, module)?)?;
    module.add_function(wrap_pyfunction!(replay_all, module)?)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::state::ShipLoc;

    const CONFIG: &str = r#"{"players":3,"scenario":"1710","seed":7}"#;

    fn play(state: &mut State, steps: usize) -> Vec<Value> {
        let mut entries = Vec::new();
        for _ in 0..steps {
            let Some(action) = passive(state) else { break };
            let seat = state.decision.seat.unwrap();
            apply(state, seat, &action).unwrap();
            entries.push(json!([seat, action, 1]));
        }
        entries
    }

    #[test]
    fn batches_stop_at_a_handoff_and_hotseat_acts_for_the_decider() {
        let state = opening(CONFIG).unwrap();
        let seat = state.decision.seat.unwrap();
        let first = passive(&state).unwrap();
        let one = choice_batch(CONFIG, "[]", &json!([first]).to_string(), HOTSEAT, false).unwrap();
        assert_eq!(one["entries"][0][0], seat);
        if one["actor"] != json!(seat) {
            let mut next = state.apply(seat, &first).unwrap();
            let second = passive(&next).unwrap();
            assert_eq!(
                choice_batch(CONFIG, "[]", &json!([first, second]).to_string(), HOTSEAT, false),
                Err(json!({"error": "batchBoundary"}))
            );
            next = next.apply(next.decision.seat.unwrap(), &second).unwrap();
            assert!(next.decision.seat.is_some() || next.is_over());
        }
        let other = (seat + 1) % 3;
        assert!(choice_batch(CONFIG, "[]", &json!([first]).to_string(), i32::from(other), false).is_err());
    }

    #[test]
    fn preview_shows_the_view_at_a_handoff_but_not_at_a_reveal() {
        let mut state = opening(CONFIG).unwrap();
        let mut log: Vec<Value> = vec![];
        let (mut saw_handoff, mut saw_reveal) = (false, false);
        for _ in 0..400 {
            if state.is_over() || (saw_handoff && saw_reveal) {
                break;
            }
            let seat = state.decision.seat.unwrap();
            let action = passive(&state).unwrap();
            let mut probe = state.clone();
            let (revealed, handoff) = transition(&mut probe, seat, &action).unwrap();
            let logged = json!(log).to_string();
            let preview = choice_batch(CONFIG, &logged, &json!([action]).to_string(), i32::from(seat), true).unwrap();
            if revealed {
                saw_reveal = true;
                assert_eq!(preview, json!({"commitRequired": true}));
            } else if handoff {
                saw_handoff = true;
                assert_eq!(preview["handoff"], true);
                assert!(preview["view"].is_object());
            }
            log.push(json!([seat, action]));
            state = probe;
        }
        assert!(saw_handoff && saw_reveal);
    }

    #[test]
    fn old_logs_fall_back_to_legacy_setup_when_the_fixed_state_diverges() {
        let config = r#"{"players":4,"scenario":"1710","seed":9060028849154550350,"difficulty":"normal"}"#;
        let log = r#"[
            [2,"done"],[2,"done"],[0,{"family":"officer"}],
            [1,{"family":"writer"}],[1,{"writer":{"presidency":2}}],
            [2,{"family":"officer"}],[3,{"family":"writer"}],[3,{"writer":{"presidency":1}}],
            [0,{"amount":2}],[0,"takeDebt"],[0,{"amount":1}],[0,{"amount":6}],[0,{"amount":6}],
            [0,{"amount":3}],[0,{"amount":3}],[1,{"amount":4}],
            [1,{"move":{"from":2,"piece":{"writer":3},"to":0}}],[1,"done"],
            [2,{"buyCompanyShip":2}],[2,{"leaseShip":2}],[2,"done"],
            [2,{"assign":{"army":0}}],[2,{"assign":{"army":1}}],[0,{"buyAlly":6}]
        ]"#;
        let (state, _, _) = replay(config, log).unwrap();
        assert!(state.ships.iter().all(|ship| ship.loc == ShipLoc::Yard));
        let parsed: Value = serde_json::from_str(log).unwrap();
        let entries: Vec<Value> = parsed
            .as_array()
            .unwrap()
            .iter()
            .map(|pair| json!([pair[0], pair[1], 1]))
            .collect();
        let result: Value = serde_json::from_str(&replay_all(
            config,
            &Value::Array(entries).to_string(),
            -1,
            false,
        ))
        .unwrap();
        assert!(result.get("error").is_none(), "{result}");
    }

    #[test]
    fn old_logs_fall_back_to_legacy_treasury_when_the_military_allocation_shrank() {
        let config = r#"{"players":3,"scenario":"1710","seed":7}"#;
        let mut old = opening_with(config, false, true).unwrap();
        let mut log = Vec::new();
        let mut saw_allocate = false;
        for _ in 0..600 {
            if old.is_over() {
                break;
            }
            if old.decision.kind == crate::action::Kind::ChairmanAllocate {
                saw_allocate = true;
            }
            let Some(action) = passive(&old) else { break };
            let seat = old.decision.seat.unwrap();
            apply(&mut old, seat, &action).unwrap();
            log.push(json!([seat, action]));
            if saw_allocate && old.decision.kind != crate::action::Kind::ChairmanAllocate {
                break;
            }
        }
        assert!(saw_allocate);
        assert_eq!(old.treasury[crate::action::Office::Military.ix()], 3);
        let (state, _, _) = replay(config, &json!(log).to_string()).unwrap();
        assert_eq!(
            serde_json::to_value(old.view(None)).unwrap(),
            serde_json::to_value(state.view(None)).unwrap()
        );
    }

    #[test]
    fn views_hide_the_seed_and_other_seats_have_no_options() {
        let state = opening(CONFIG).unwrap();
        let seat = state.decision.seat.unwrap();
        let mine = position(&state, i32::from(seat));
        assert!(!mine["view"]["options"].as_array().unwrap().is_empty());
        assert_eq!(mine["view"]["config"]["seed"], 0);
        let other = position(&state, i32::from((seat + 1) % 3));
        assert!(other["view"]["options"].as_array().unwrap().is_empty());
        assert!(position(&state, -1)["view"]["transfers"].as_array().unwrap().is_empty());
    }

    #[test]
    fn request_options_are_public_transfers_to_the_viewer_only() {
        let state = opening(CONFIG).unwrap();
        let view = seat_view(&state, 0);
        let options: Vec<Action> = serde_json::from_value(view["requestOptions"].clone()).unwrap();
        assert!(!options.is_empty());
        assert!(options.iter().all(|action| matches!(action,
            Action::GiveCash { from, to: 0, .. }
            | Action::GiveEnterprise { from, to: 0, .. }
            | Action::GiveShare { from, to: 0 }
            | Action::GiveImmatureShare { from, to: 0 }
            | Action::GiveFirmShare { from, to: 0, .. }
            | Action::GivePromise { from, to: 0, .. }
            | Action::GiveCubes { from, to: 0, .. }
            | Action::GiveButton { from, to: 0 } if *from != 0)));
        assert!(seat_view(&state, SPECTATOR)["requestOptions"].as_array().unwrap().is_empty());
    }

    fn firm_strategy_fixture() -> (String, Vec<Entry>) {
        // Two firms with fitted ships, reached entirely through legal first-turn actions.
        let config = r#"{"players":6,"scenario":"1813","seed":1,"version":12,"legacyRulesBefore":0,"legacyRulesTimelineBefore":0}"#.to_owned();
        let actions: Value = serde_json::from_str(include_str!("../tests/fixtures/firm_investments.json")).unwrap();
        let entries = actions.as_array().unwrap().iter()
            .map(|pair| serde_json::from_value(json!([pair[0], pair[1], null])).unwrap())
            .collect();
        (config, entries)
    }

    #[test]
    fn firm_strategy_bids_and_cards_have_distinct_reveal_times() {
        let (config, mut entries) = firm_strategy_fixture();
        let ready = timeline(&config, &entries, -1, false, false).unwrap();
        assert_eq!(ready["view"]["decision"]["kind"], "firmStrategy");
        assert_eq!(ready["view"]["decision"]["seat"], 0);
        entries.push(Entry::Decision(0, Action::Strategy { zone: Some(0), cash: 2 }, None));
        let first = entries.len();
        for viewer in [1, -1] {
            let result = timeline(&config, &entries, viewer, false, false).unwrap();
            let strategy = &result["view"]["firms"][0]["strategy"];
            assert_eq!(strategy["zone"], 255);
            assert_eq!(strategy["cash"], 0);
            assert_eq!(result["view"]["strategyBidsRevealed"], false);
            assert_eq!(result["rows"][first]["choice"], "strategy");
        }
        let owner = timeline(&config, &entries, 0, false, false).unwrap();
        assert_eq!(owner["view"]["firms"][0]["strategy"]["zone"], 0);
        assert_eq!(owner["view"]["firms"][0]["strategy"]["cash"], 2);
        assert_eq!(owner["rows"][first]["choice"]["strategy"]["cash"], 2);
        entries.push(Entry::Decision(1, Action::Strategy { zone: Some(2), cash: 3 }, None));
        let committed = timeline(&config, &entries, -1, false, false).unwrap();
        assert_eq!(committed["view"]["strategyBidsRevealed"], true);
        assert_eq!(committed["view"]["firms"][0]["strategy"]["cash"], 2);
        assert_eq!(committed["view"]["firms"][1]["strategy"]["cash"], 3);
        assert_eq!(committed["view"]["firms"][0]["strategy"]["zone"], 255);
        let log: Vec<(u8, Action)> = entries.iter().filter_map(|entry| match entry {
            Entry::Decision(seat, action, _) => Some((*seat, action.clone())),
            _ => None,
        }).collect();
        let (mut state, _, _) = replay(&config, &json!(log).to_string()).unwrap();
        for _ in 0..200 {
            if state.firms[0].as_ref().unwrap().strategy.unwrap().revealed {
                break;
            }
            let action = passive(&state).expect("game reaches the firms' Presidency");
            let seat = state.decision.seat.unwrap();
            apply(&mut state, seat, &action).unwrap();
            entries.push(Entry::Decision(seat, action, None));
        }
        assert!(state.firms[0].as_ref().unwrap().strategy.unwrap().revealed);
        let full = timeline(&config, &entries, -1, false, true).unwrap();
        assert_eq!(full["view"]["firms"][0]["strategy"]["zone"], 0);
        assert_eq!(full["rows"][first]["choice"], "strategy");
        assert_eq!(full["views"][first]["firms"][0]["strategy"]["cash"], 0);
        assert_eq!(full["views"][first]["firms"][0]["strategy"]["zone"], 255);
        assert_eq!(full["views"][first + 1]["firms"][0]["strategy"]["cash"], 2);
        for prefix in [first, first + 1, entries.len()] {
            let one = timeline(&config, &entries[..prefix], -1, false, false).unwrap();
            assert_eq!(full["views"][prefix], one["view"]);
        }
    }

    #[test]
    fn legacy_merger_replay_stops_at_upgrade_and_survives_rewind() {
        let (config, mut entries) = firm_strategy_fixture();
        entries.truncate(entries.len() - 4);
        let before_merge = entries.len();
        entries.push(Entry::Decision(0, Action::Merge { with: 1 }, None));
        for owner in 1..=4 {
            entries.push(Entry::Decision(owner, Action::Yes, None));
        }
        entries.push(Entry::Decision(0, Action::Seat(3), None));
        entries.push(Entry::Decision(0, Action::Seat(3), None));
        let historical = entries.len();
        let mut config: Value = serde_json::from_str(&config).unwrap();
        config["legacyRulesBefore"] = json!(historical);
        config["legacyRulesTimelineBefore"] = json!(historical);
        let old_log: Vec<(u8, Action)> = entries.iter().filter_map(|entry| match entry {
            Entry::Decision(seat, action, _) => Some((*seat, action.clone())),
            _ => None,
        }).collect();
        let (state, _, _) = replay(&config.to_string(), &json!(old_log).to_string()).unwrap();
        assert_eq!(state.firms[0].as_ref().unwrap().shares.len(), 10);
        assert!(!state.config.legacy_mergers);
        assert!(!state.config.legacy_share_transfers);
        entries.push(Entry::System {
            kind: "rewind".into(), seat: 0, time: 1, to: Some(before_merge),
            finished: false, winner: None,
        });
        entries.push(Entry::Decision(0, Action::Merge { with: 1 }, None));
        entries.push(Entry::Decision(0, Action::Seat(3), None));
        entries.push(Entry::Decision(0, Action::Seat(3), None));
        for owner in 1..=4 {
            entries.push(Entry::Decision(owner, Action::Yes, None));
        }
        config["legacyRulesBefore"] = json!(before_merge);
        let fixed = timeline(&config.to_string(), &entries, -1, false, true).unwrap();
        assert_eq!(fixed["view"]["firms"][0]["shares"].as_array().unwrap().len(), 10);
        assert_eq!(fixed["views"][historical + 2]["decision"]["kind"], "mergeDrop");
        let mut canonical = old_log[..before_merge].to_vec();
        for entry in &entries[historical + 1..] {
            if let Entry::Decision(seat, action, _) = entry {
                canonical.push((*seat, action.clone()));
            }
        }
        let (state, _, _) = replay(&config.to_string(), &json!(canonical).to_string()).unwrap();
        assert_eq!(step_view(&state, -1, &None), fixed["view"]);
    }

    #[test]
    fn replay_positions_equal_history_of_every_prefix() {
        let mut state = opening(CONFIG).unwrap();
        let mut entries = play(&mut state, 60);
        entries.push(json!({"kind": "resign", "seat": 1, "time": 2}));
        for (viewer, admin) in [(0, false), (1, false), (-1, false), (HOTSEAT, false), (1, true)] {
            let all = serde_json::from_value::<Vec<Entry>>(json!(entries)).unwrap();
            let full = timeline(CONFIG, &all, viewer, admin, true).unwrap();
            let views = full["views"].as_array().unwrap();
            assert_eq!(views.len(), entries.len() + 1);
            for k in [0, entries.len() / 2, entries.len()] {
                let prefix = serde_json::from_value::<Vec<Entry>>(json!(entries[..k])).unwrap();
                let one = timeline(CONFIG, &prefix, viewer, admin, false).unwrap();
                assert_eq!(views[k], one["view"], "viewer {viewer} step {k}");
            }
        }
    }

    #[test]
    fn history_rows_carry_dice_and_automatic_phase_notes() {
        let mut state = opening(CONFIG).unwrap();
        let entries = play(&mut state, 400);
        let all = serde_json::from_value::<Vec<Entry>>(json!(entries)).unwrap();
        let rows = timeline(CONFIG, &all, -1, false, false).unwrap()["rows"].clone();
        let rows = rows.as_array().unwrap();
        let mut dice = opening(CONFIG).unwrap();
        dice.roll_check(3, "test");
        let roll = rolls_since(&dice, 0);
        assert_eq!(roll[0]["dice"].as_array().unwrap().len(), 3);
        assert!(roll[0]["result"].is_string());
        assert!(rows.iter().any(|r| r.get("auto").is_some()));
    }

    #[test]
    fn storm_die_roll_is_a_public_note() {
        let mut state = opening(CONFIG).unwrap();
        let regions = state.storm_regions();
        let note = &notes_since(&state, 0)[0];
        assert_eq!(note["note"], "storm");
        assert!(["1", "2e", "2w", "3s", "4"].contains(&note["face"].as_str().unwrap()));
        assert_eq!(regions.is_none(), note["zone"] == -1);
    }

    #[test]
    fn views_show_only_the_top_tiles_region() {
        let state = opening(CONFIG).unwrap();
        let view = seat_view(&state, 0);
        let top = *state.tile_stack.last().unwrap();
        assert_eq!(view["tileTop"], crate::data::data().tile_region[top as usize]);
        assert!(view["tile_stack"].as_array().unwrap().iter().all(|t| t == 255));
    }

    #[test]
    fn views_show_the_ai_card_but_only_the_back_of_the_next_one() {
        let mut state = opening(r#"{"players":2,"scenario":"1710","seed":7}"#).unwrap();
        // card 1 is faceup, card 10 is next: its back reads Bengal, Bombay, Madras, like card 8's
        state.ai_face = Some(0);
        state.ai_deck = vec![3, 9];
        let view = seat_view(&state, 0);
        assert_eq!(view["ai_deck"], json!([255, 255]));
        assert_eq!(view["aiCard"]["back"], 7);
        assert_eq!(view["aiCard"]["presidencies"], json!([2, 1, 0]));
        assert_eq!(view["aiCard"]["clockwise"], false);
    }

    #[test]
    fn flipping_an_ai_card_is_a_reveal() {
        let mut state = opening(r#"{"players":2,"scenario":"1710","seed":7}"#).unwrap();
        let mut flips = 0;
        while !state.is_over() {
            let (face, rng) = (state.ai_face, state.rng);
            let action = passive(&state).unwrap();
            let seat = state.decision.seat.unwrap();
            let (revealed, _) = transition(&mut state, seat, &action).unwrap();
            // no die roll or shuffle came with it
            if state.ai_face != face && state.rng == rng {
                assert!(revealed, "a preview must not show the new card");
                flips += 1;
            }
        }
        assert!(flips > 0);
    }

    #[test]
    fn last_rolls_and_notes_are_only_the_latest_actions() {
        let mut state = opening(CONFIG).unwrap();
        state.roll_check(2, "test");
        state.note(json!({"note": "law", "law": 0, "passed": false}));
        assert_eq!(rolls_since(&state, 0).len(), 1);
        assert_eq!(notes_since(&state, 0).len(), 1);
        let seat = state.decision.seat.unwrap();
        let action = state.legal_actions()[0].clone();
        apply(&mut state, seat, &action).unwrap();
        let view = seat_view(&state, seat);
        assert!(view["lastRolls"].as_array().unwrap().is_empty());
        assert!(view["lastNotes"].as_array().unwrap().is_empty());
    }
}

#[cfg(test)]
mod hidden_tests {
    use super::{decision_row, passive};
    use serde_json::{Value, json};
    use crate::action::*;
    use crate::state::*;

    fn state_for(players: u8) -> State {
        State::new(Config {
            players,
            scenario: Scenario::S1710,
            seed: 7,
            ..Config::default()
        })
        .unwrap()
    }

    #[test]
    fn passive_encodes_hidden_cards_as_opaque_slots() {
        let mut s = state_for(3);
        let c = 3u8;
        s.card_loc[c as usize] = CardLoc::Display;
        s.display = vec![c];
        s.phase = Phase::Prestige;
        s.decision = Decision {
            seat: Some(0),
            kind: Kind::Prestige,
            proxy: None,
        };
        s.ctx = Ctx::default();
        let a = passive(&s).unwrap();
        assert_eq!(a, Action::TakeCard(OPAQUE));
        let next = s.apply(0, &a).unwrap();
        assert_eq!(next.card_loc[c as usize], CardLoc::Hand(0));

        let s = state_for(2);
        assert_eq!(s.decision.kind, Kind::SetupDraft);
        let seat = s.decision.seat.unwrap();
        let a = passive(&s).unwrap();
        assert_eq!(a, Action::Card(OPAQUE));
        let first = s.draft.as_ref().unwrap().drawn[0];
        let next = s.apply(seat, &a).unwrap();
        assert!(next
            .draft
            .as_ref()
            .is_some_and(|d| d.dealt.iter().any(|&(_, card)| card == first)));
    }

    #[test]
    fn public_options_redact_hidden_cards_and_setup_drafts() {
        use super::{redact_public_options, seat_view, SPECTATOR};
        use crate::action::*;
        use crate::state::*;

        let mut s = state_for(3);
        let c = 3u8;
        s.display = vec![c, 22u8];
        s.card_loc[c as usize] = CardLoc::Display;
        s.card_loc[22] = CardLoc::Display;
        s.phase = Phase::Prestige;
        s.decision = Decision { seat: Some(0), kind: Kind::Prestige, proxy: None };
        s.ctx = Ctx::default();
        let actor = seat_view(&s, 0);
        let actor_options: Vec<Action> =
            serde_json::from_value(actor["options"].clone()).unwrap();
        assert!(actor_options.contains(&Action::TakeCard(c)), "actor options unchanged");
        assert!(!actor["options"].as_array().unwrap().is_empty());
        let other = seat_view(&s, 1);
        assert!(other["options"].as_array().unwrap().is_empty());
        let public: Vec<Action> =
            serde_json::from_value(other["publicOptions"].clone()).unwrap();
        assert!(public.contains(&Action::TakeCard(OPAQUE)), "{public:?}");
        assert!(public.contains(&Action::DiscardCard(OPAQUE)), "{public:?}");
        assert!(!public.iter().any(|a| matches!(a, Action::TakeCard(3) | Action::DiscardCard(3))));
        assert!(public.contains(&Action::TakeCard(22)), "faceup cards stay public");
        assert_eq!(other["display"][0], serde_json::json!(OPAQUE));
        for viewer in [1, SPECTATOR] {
            assert!(!seat_view(&s, viewer)["publicOptions"].as_array().unwrap().is_empty());
        }

        // Setup draft cards are hidden from everyone.
        let draft = state_for(2);
        assert_eq!(draft.decision.kind, Kind::SetupDraft);
        let seat = draft.decision.seat.unwrap();
        assert!(redact_public_options(&draft).is_empty());
        for viewer in [seat, 1 - seat, SPECTATOR] {
            assert!(seat_view(&draft, viewer)["publicOptions"].as_array().unwrap().is_empty());
        }

        // Hand blackmail cards are omitted while choosing whether to play one.
        let mut bm = state_for(3);
        let ear = crate::data::data().card_ix("the_prime_ministers_ear") as u8;
        bm.card_loc[ear as usize] = CardLoc::Hand(0);
        bm.phase = Phase::TurnStart;
        bm.bm_seen.clear();
        bm.bm_win = None;
        bm.decision = Decision { seat: Some(0), kind: Kind::BlackmailWindow, proxy: None };
        bm.ctx = Ctx::default();
        let actor = seat_view(&bm, 0);
        let actor_options: Vec<Action> =
            serde_json::from_value(actor["options"].clone()).unwrap();
        assert!(actor_options.contains(&Action::Play(ear)));
        let public: Vec<Action> =
            serde_json::from_value(seat_view(&bm, 1)["publicOptions"].clone()).unwrap();
        assert_eq!(public, vec![Action::Done], "hand blackmail card is not leaked");
        // nor once it is chosen: its targets would tell, and Done still takes it back
        bm.bm_card = Some(ear);
        assert_eq!(seat_view(&bm, 0)["bm_card"], json!(ear));
        let other = seat_view(&bm, 1);
        assert_eq!((&other["bm_card"], &other["publicOptions"]), (&Value::Null, &json!(["done"])));

        // nor by the prizes only Letters of Introduction makes affordable
        let card = |id| crate::data::data().card_ix(id);
        let mut retire = state_for(3);
        retire.phase = Phase::Retire;
        retire.ctx = Ctx::default();
        retire.pensioners = vec![0];
        retire.players[0].cash = 10;
        retire.card_loc[card("letters_of_introduction")] = CardLoc::Hand(0);
        retire.card_loc[card("mr_rochester")] = CardLoc::Hand(1);
        retire.decision = Decision { seat: Some(0), kind: Kind::Retire, proxy: None };
        assert!(seat_view(&retire, 0)["options"].to_string().contains("\"letters\":true"));
        assert!(!seat_view(&retire, 1)["publicOptions"].to_string().contains("\"letters\":true"));
    }

    #[test]
    fn history_hides_blackmail_takes_and_private_setup_drafts() {
        let mut s = state_for(3);
        let c = 3u8;
        s.display = vec![c];
        s.phase = Phase::Prestige;
        s.decision = Decision {
            seat: Some(0),
            kind: Kind::Prestige,
            proxy: None,
        };
        s.ctx = Ctx::default();
        assert_eq!(
            decision_row(&s, 0, &Action::TakeCard(c), 0, None)["choice"],
            serde_json::json!({"takeCard": c})
        );
        for viewer in [1, 2, 255] {
            assert_eq!(
                decision_row(&s, 0, &Action::TakeCard(c), viewer, None)["choice"],
                serde_json::json!("takeCard")
            );
            assert_eq!(
                decision_row(&s, 0, &Action::DiscardCard(c), viewer, None)["choice"],
                serde_json::json!("discardCard")
            );
        }

        let s = state_for(2);
        let seat = s.decision.seat.unwrap();
        let first = s.draft.as_ref().unwrap().drawn[0] as u8;
        assert_eq!(
            decision_row(&s, seat, &Action::Card(first), seat, None)["choice"],
            serde_json::json!({"card": first})
        );
        assert_eq!(
            decision_row(&s, seat, &Action::Card(first), 1 - seat, None)["choice"],
            serde_json::json!("setupDraft")
        );
    }
}


#[cfg(test)]
mod v18_tests {
    use super::*;

    #[test]
    fn history_rows_surface_automatic_crown_decisions_in_notes() {
        let config = r#"{"players":2,"scenario":"1710","seed":7,"version":18}"#;
        let mut state = opening(config).unwrap();
        let mut entries: Vec<Value> = vec![];
        let mut found_at = None;
        for _ in 0..4000 {
            if state.is_over() {
                break;
            }
            let Some(action) = passive(&state) else { break };
            let seat = state.decision.seat.unwrap();
            let before = state.log.len();
            let next = state.apply(seat, &action).unwrap();
            let notes = notes_since(&next, before);
            if notes
                .iter()
                .any(|n| n.get("note").and_then(|v| v.as_str()) == Some("crownDecision"))
            {
                found_at = Some(entries.len() + 1);
            }
            entries.push(json!([seat, action, 1]));
            state = next;
            if found_at.is_some() {
                break;
            }
        }
        let step = found_at.expect("an automatic Crown decision was logged");
        let parsed: Vec<Entry> = serde_json::from_value(Value::Array(entries)).unwrap();
        let result = timeline(config, &parsed, -1, false, false).unwrap();
        let row = &result["rows"][step];
        let notes = row["notes"].as_array().expect("history row notes");
        assert!(
            notes
                .iter()
                .any(|n| n.get("note").and_then(|v| v.as_str()) == Some("crownDecision")),
            "row {step} notes: {notes:?}"
        );
    }
}
