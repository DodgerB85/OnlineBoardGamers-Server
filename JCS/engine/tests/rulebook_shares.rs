use jcs_engine::*;

fn game() -> State {
    let mut s = State::new(Config {
        players: 3,
        scenario: Scenario::S1758,
        seed: 3,
        ..Config::default()
    })
    .unwrap();
    s.phase = Phase::Firms;
    s.ctx = Ctx::default();
    s.deregulated = true;
    s.standing = 7;
    s.debt = 0;
    s.immature.fill(0);
    s.court = vec![0, 0];
    s.decide(1, Kind::FirmsAct);
    s
}

fn firm(shares: Vec<u8>) -> Firm {
    Firm {
        shares,
        value: 3,
        london: 10,
        india: 0,
        ships: vec![],
        dividend: None,
        strategy: None,
        initiative: None,
        has_traded: false,
    }
}

#[test]
fn immature_share_gifts_keep_the_restriction_through_repeated_trades() {
    let mut s = game();
    s.court = vec![0];
    s.immature[0] = 1;
    let give = Action::GiveImmatureShare { from: 0, to: 1 };
    assert!(s.legal_transfers(0).contains(&give));
    assert!(
        !s.legal_transfers(0)
            .contains(&Action::GiveShare { from: 0, to: 1 })
    );
    assert!(s.apply(0, &Action::GiveShare { from: 0, to: 1 }).is_err());
    s = s.apply(0, &give).unwrap();
    assert_eq!(s.immature, vec![0, 1, 0]);
    assert!(!s.legal_actions().contains(&Action::FormFirm {
        with: Source::CompanyShare
    }));
    s = s
        .apply(1, &Action::GiveImmatureShare { from: 1, to: 2 })
        .unwrap();
    assert_eq!(s.immature, vec![0, 0, 1]);
    s.decide(2, Kind::FirmsAct);
    assert!(!s.legal_actions().contains(&Action::FormFirm {
        with: Source::CompanyShare
    }));
    s.immature.fill(0); // At the next turn the transferred share matures normally.
    assert!(s.legal_actions().contains(&Action::FormFirm {
        with: Source::CompanyShare
    }));
}

#[test]
fn mixed_company_shares_offer_a_choice_of_maturity() {
    let mut s = game();
    s.immature[0] = 1;
    let mature = Action::GiveShare { from: 0, to: 1 };
    let immature = Action::GiveImmatureShare { from: 0, to: 1 };
    assert!(s.legal_transfers(0).contains(&mature));
    assert!(s.legal_transfers(0).contains(&immature));
    let mut t = s.apply(0, &mature).unwrap();
    assert_eq!(t.immature, vec![1, 0, 0]);
    t.decide(1, Kind::FirmsAct);
    assert!(t.legal_actions().contains(&Action::FormFirm {
        with: Source::CompanyShare
    }));
    let mut t = s.apply(0, &immature).unwrap();
    assert_eq!(t.immature, vec![0, 1, 0]);
    t.decide(1, Kind::FirmsAct);
    assert!(!t.legal_actions().contains(&Action::FormFirm {
        with: Source::CompanyShare
    }));
}

#[test]
fn crown_share_trades_preserve_maturity_in_both_directions() {
    let mut s = game();
    s.crown = Some(2);
    s.phase = Phase::Hiring;
    s.decide(0, Kind::DeregCall);
    s.cubes = vec![6, 0, 6];
    s.climate = 0; // Bull: the Crown pays two cubes for a Company share.
    s.court = vec![0, 0, 2, 2];
    s.immature = vec![1, 0, 1];
    for (trade, cubes, expected) in [
        (Trade::GiveShare, 2, vec![1, 0, 1]),
        (Trade::GiveImmatureShare, 2, vec![0, 0, 2]),
        (Trade::TakeShare, -6, vec![1, 0, 1]),
        (Trade::TakeImmatureShare, -6, vec![2, 0, 0]),
    ] {
        let action = Action::CrownTrade {
            seat: 0,
            trade,
            cubes,
        };
        assert!(s.legal_transfers(0).contains(&action));
        let t = s.apply(0, &action).unwrap();
        assert_eq!(t.immature, expected, "{trade:?}");
    }
}

#[test]
fn legacy_share_gifts_retain_the_old_bookkeeping_for_replay() {
    let mut s = game();
    s.config.legacy_share_transfers = true;
    s.court = vec![0];
    s.immature[0] = 1;
    let t = s.apply(0, &Action::GiveShare { from: 0, to: 1 }).unwrap();
    assert_eq!(t.immature, vec![1, 0, 0]);
    let t = s
        .apply(0, &Action::GiveImmatureShare { from: 0, to: 1 })
        .unwrap();
    assert_eq!(t.immature, vec![0, 1, 0]);
}

#[test]
fn firm_share_gifts_replace_the_piece_and_keep_the_manager() {
    let mut s = game();
    s.firms[0] = Some(firm(vec![0, 0]));
    let gift = Action::GiveFirmShare {
        from: 0,
        to: 1,
        manager: 0,
    };
    let before = [s.supply(0), s.supply(1)];
    assert!(s.legal_transfers(0).contains(&gift));
    assert!(s.apply(1, &gift).is_err());
    let t = s.apply(0, &gift).unwrap();
    assert_eq!(t.firms[0].as_ref().unwrap().shares, vec![1, 0]);
    assert!(t.firms[1].is_none());
    assert_eq!([t.supply(0), t.supply(1)], [before[0] + 1, before[1] - 1]);
    let t = t.apply(0, &gift).unwrap();
    assert_eq!(t.firms[0].as_ref().unwrap().shares, vec![1, 1]);
    assert!(!t.legal_transfers(0).contains(&gift));
    assert!(t.apply(0, &gift).is_err());
}

#[test]
fn firm_share_gifts_cannot_change_owners_during_shareholder_consent() {
    let mut s = game();
    s.firms[0] = Some(firm(vec![0, 1]));
    s.firms[2] = Some(firm(vec![2]));
    let gift = Action::GiveFirmShare {
        from: 0,
        to: 1,
        manager: 0,
    };
    for proposal in [
        Action::Merge { with: 2 },
        Action::Takeover { manager: 0 },
        Action::Dissolve { manager: 0 },
    ] {
        s.firm_prop = Some((proposal, 0));
        assert!(!s.legal_transfers(0).contains(&gift));
        assert!(s.apply(0, &gift).is_err());
    }
    s.firm_prop = None;
    assert!(s.legal_transfers(0).contains(&gift));
}
