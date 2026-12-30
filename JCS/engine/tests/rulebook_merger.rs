use jcs_engine::*;

fn firm(shares: Vec<u8>, value: u8, london: u32) -> Firm {
    Firm {
        shares,
        value,
        london,
        india: 0,
        ships: vec![],
        dividend: None,
        strategy: None,
        initiative: None,
        has_traded: false,
    }
}

fn merger(players: u8) -> State {
    let mut state = State::new(Config {
        players,
        scenario: Scenario::S1813,
        seed: 1,
        ..Config::default()
    }).unwrap();
    state.phase = Phase::Firms;
    state.deregulated = true;
    state.pm = 0;
    state.ctx = Ctx::default();
    state.firms = vec![
        Some(firm(vec![0, 0, 0, 0, 1, 1], 6, 8)),
        Some(firm(vec![1, 2, 2, 2, 2, 2], 5, 9)),
        None,
    ];
    state.decision = Decision { seat: Some(0), kind: Kind::FirmsAct, proxy: None };
    state
}

fn planned(state: State) -> State {
    let state = state.apply(0, &Action::Merge { with: 1 }).unwrap();
    assert_eq!(state.decision.kind, Kind::MergeDrop);
    assert!(state.firms[0].is_some() && state.firms[1].is_some());
    let state = state.apply(0, &Action::Seat(2)).unwrap();
    assert_eq!(state.decision.kind, Kind::MergeDrop);
    let state = state.apply(0, &Action::Seat(2)).unwrap();
    assert_eq!(state.merge_returns, vec![2, 2]);
    assert_eq!(state.decision.kind, Kind::FirmConsent);
    state
}

#[test]
fn excess_returns_are_fixed_before_every_shareholder_agrees() {
    let state = planned(merger(3));
    let state = state.apply(1, &Action::Yes).unwrap();
    assert_eq!(state.decision.seat, Some(2));
    assert_eq!(state.decision.kind, Kind::FirmConsent);
    assert_eq!(state.firms[0].as_ref().unwrap().shares.len(), 6);
    let state = state.apply(2, &Action::Yes).unwrap();
    let firm = state.firms[0].as_ref().unwrap();
    assert_eq!(firm.shares.len(), 10);
    assert_eq!(firm.shares.iter().filter(|&&owner| owner == 2).count(), 3);
    assert_eq!(firm.london, 17);
    assert!(state.firms[1].is_none());
    assert!(state.merge_returns.is_empty());
    assert_eq!(state.merge_excess, None);
}

#[test]
fn refusing_share_returns_keeps_both_firms_unchanged() {
    let original = merger(3);
    let before = serde_json::to_value(&original.firms).unwrap();
    let state = planned(original).apply(1, &Action::Yes).unwrap();
    let state = state.apply(2, &Action::No).unwrap();
    assert_eq!(serde_json::to_value(&state.firms).unwrap(), before);
    assert!(state.firm_prop.is_none());
    assert!(state.merge_returns.is_empty());
    assert!(state.ctx.tried.contains(&(0, Action::Merge { with: 1 })));
}

#[test]
fn merger_planner_can_cancel_without_returning_any_shares() {
    let state = merger(3).apply(0, &Action::Merge { with: 1 }).unwrap();
    let state = state.apply(0, &Action::Seat(2)).unwrap();
    let state = state.apply(0, &Action::Done).unwrap();
    assert!(state.firms[0].is_some() && state.firms[1].is_some());
    assert!(state.firm_prop.is_none());
    assert!(state.merge_returns.is_empty());
}

#[test]
fn crown_consents_to_the_disclosed_return_plan() {
    let state = planned(merger(2));
    let state = state.apply(1, &Action::Yes).unwrap();
    assert!(state.firms[1].is_none());
    assert_eq!(state.firms[0].as_ref().unwrap().shares.len(), 10);
    assert!(state.merge_returns.is_empty());
}

#[test]
fn legacy_mergers_keep_their_post_merger_share_choices() {
    let mut state = merger(3);
    state.config.legacy_mergers = true;
    let state = state.apply(0, &Action::Merge { with: 1 }).unwrap();
    assert_eq!(state.decision.kind, Kind::FirmConsent);
    let state = state.apply(1, &Action::Yes).unwrap();
    let mut state = state.apply(2, &Action::Yes).unwrap();
    assert_eq!(state.decision.kind, Kind::MergeDrop);
    assert!(state.firms[1].is_none());
    assert_eq!(state.firms[0].as_ref().unwrap().shares.len(), 12);
    state.config.legacy_mergers = false;
    let state = state.apply(0, &Action::Seat(2)).unwrap();
    let state = state.apply(0, &Action::Seat(2)).unwrap();
    assert_eq!(state.firms[0].as_ref().unwrap().shares.len(), 10);
}

fn merger3() -> State {
    let mut state = State::new(Config {
        players: 3,
        scenario: Scenario::S1813,
        seed: 1,
        ..Config::default()
    })
    .unwrap();
    state.phase = Phase::Firms;
    state.deregulated = true;
    state.pm = 0;
    state.ctx = Ctx::default();
    state.firms = vec![
        Some(firm(vec![0, 0, 0, 0], 5, 8)),
        Some(firm(vec![1, 1, 1, 1], 5, 9)),
        Some(firm(vec![2, 2, 2, 2], 5, 10)),
    ];
    state.decision = Decision { seat: Some(0), kind: Kind::FirmsAct, proxy: None };
    state
}

#[test]
fn three_firm_merger_picks_primary_plans_returns_and_consolidates() {
    let state = merger3();
    let action = Action::MergeMany { with: vec![1, 2] };
    assert!(state.legal_actions().contains(&action));
    let state = state.apply(0, &action).unwrap();
    assert_eq!((state.decision.seat, state.decision.kind), (Some(0), Kind::MergePrimary));
    assert_eq!(
        state.legal_actions(),
        vec![Action::Seat(0), Action::Seat(1), Action::Seat(2)]
    );
    let state = state.apply(0, &Action::Seat(2)).unwrap();
    assert_eq!(state.merge_primary, Some(2));
    assert_eq!((state.decision.seat, state.decision.kind), (Some(0), Kind::MergeDrop));
    assert_eq!(state.firms[0].as_ref().unwrap().shares.len(), 4);
    let state = state.apply(0, &Action::Seat(1)).unwrap();
    assert_eq!(state.decision.kind, Kind::MergeDrop);
    let state = state.apply(0, &Action::Seat(1)).unwrap();
    assert_eq!(state.merge_returns, vec![1, 1]);
    assert_eq!((state.decision.seat, state.decision.kind), (Some(1), Kind::FirmConsent));
    let state = state.apply(1, &Action::Yes).unwrap();
    assert_eq!((state.decision.seat, state.decision.kind), (Some(2), Kind::FirmConsent));
    assert!(state.firms[0].is_some() && state.firms[1].is_some() && state.firms[2].is_some());
    let state = state.apply(2, &Action::Yes).unwrap();
    assert!(state.firms[0].is_none());
    assert!(state.firms[1].is_none());
    let f = state.firms[2].as_ref().unwrap();
    assert_eq!(f.london, 27);
    assert_eq!(f.shares.len(), 10);
    assert_eq!(f.shares.iter().filter(|&&x| x == 0).count(), 4);
    assert_eq!(f.shares.iter().filter(|&&x| x == 1).count(), 2);
    assert_eq!(f.shares.iter().filter(|&&x| x == 2).count(), 4);
    assert!(state.merge_returns.is_empty());
    assert_eq!(state.merge_primary, None);
}

#[test]
fn refusing_a_multi_firm_merger_consent_keeps_every_firm() {
    let state = merger3();
    let before = serde_json::to_value(&state.firms).unwrap();
    let state = state.apply(0, &Action::MergeMany { with: vec![1, 2] }).unwrap();
    let state = state.apply(0, &Action::Seat(0)).unwrap();
    let state = state.apply(0, &Action::Seat(1)).unwrap();
    let state = state.apply(0, &Action::Seat(1)).unwrap();
    assert_eq!(state.decision.kind, Kind::FirmConsent);
    let state = state.apply(1, &Action::No).unwrap();
    assert_eq!(serde_json::to_value(&state.firms).unwrap(), before);
    assert!(state.firm_prop.is_none());
    assert!(state.merge_returns.is_empty());
}

#[test]
fn a_multi_firm_merger_asks_a_partner_manager_with_no_shares() {
    let mut state = merger3();
    state.firms[1] = Some(firm(vec![2, 2, 2], 5, 9));
    let state = state.apply(0, &Action::MergeMany { with: vec![1, 2] }).unwrap();
    let state = state.apply(0, &Action::Seat(0)).unwrap();
    let state = state.apply(0, &Action::Seat(0)).unwrap();
    assert_eq!(state.decision.kind, Kind::FirmConsent);
    assert_eq!(state.decision.seat, Some(1));
}
