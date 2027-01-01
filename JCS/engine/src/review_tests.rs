//! Regression tests for rules fixed after review; expected values come from the rulebook.

use crate::action::*;
use crate::data::*;
use crate::scoring::firm_vp_halves;
use crate::state::*;

fn game() -> State {
    let mut s = State::new(Config {
        players: 4,
        scenario: Scenario::S1710,
        seed: 3,
        ..Config::default()
    })
    .unwrap();
    for r in s.regions.iter_mut() {
        r.flag = None;
        r.ctrl = None;
        r.unrest = 0;
        r.tower = 0;
    }
    s.cap = [None; 3];
    s
}

fn firm(shares: Vec<u8>, initiative: Option<i32>) -> Firm {
    Firm {
        shares,
        value: 5,
        london: 0,
        india: 0,
        ships: vec![],
        dividend: None,
        strategy: None,
        initiative,
        has_traded: false,
    }
}

#[test]
fn value_track_vp_per_share() {
    // Rules p.42: -1, 0, 1/2, 1/2, 1, 1, 1, 1 1/2, 1 1/2, 2 under spaces 1..10 (in halves here)
    let printed = [-2, 0, 1, 1, 2, 2, 2, 3, 3, 4];
    for v in 1..=10u8 {
        assert_eq!(firm_vp_halves(v), printed[v as usize - 1]);
    }
}

#[test]
fn elephant_follows_the_printed_border_marks() {
    // Rules p.30-32 example: Mysore circle -> Bombay, triangle -> Hyderabad, square -> Madras
    for (shape, head) in [(0, BOMBAY), (1, HYDERABAD), (2, MADRAS)] {
        let mut s = game();
        s.march(Some(MYSORE), Some(shape));
        assert_eq!(s.elephant.head, Some(head));
    }
    // a neighbour already dominated by the acting region is skipped, going clockwise:
    // Mysore's clockwise order is Bombay, Hyderabad, Madras
    let mut s = game();
    s.regions[MYSORE as usize].flag = Some(0);
    s.cap[0] = Some(MYSORE);
    s.regions[BOMBAY as usize].flag = Some(0);
    s.march(Some(MYSORE), Some(0));
    assert_eq!(s.elephant.head, Some(HYDERABAD));
}

#[test]
fn fully_formed_empire_points_a_neighbour_at_the_capital() {
    // PDF p.30: all Mysore's neighbours dominated: Elephant on the circle border (Bombay),
    // pointing at the capital, so the next Crisis is Bombay's rebellion against Mysore.
    let mut s = game();
    s.cap[0] = Some(MYSORE);
    for r in [MYSORE, BOMBAY, HYDERABAD, MADRAS] {
        s.regions[r as usize].flag = Some(0);
    }
    s.march(Some(MYSORE), Some(0));
    assert_eq!((s.elephant.tail, s.elephant.head), (BOMBAY, Some(MYSORE)));
}

#[test]
fn foreign_invasion_uses_the_circle() {
    // PDF p.33: "perform an Elephant's March using the circle for the shape"
    let t = data()
        .tiles
        .iter()
        .find(|t| t.event == "foreign_invasion")
        .unwrap();
    assert_eq!(t.shape.as_deref(), Some("circle"));
}

#[test]
fn setup_prize_is_named_by_its_vp() {
    // 1813 card "2 Prize": the prize box printed with 2 VP (the £4 box, slot 1)
    let mut seen = false;
    for seed in 0..60 {
        let s = State::new(Config {
            players: 4,
            scenario: Scenario::S1813,
            seed,
            ..Config::default()
        })
        .unwrap();
        assert!(s.prizes[0].is_empty());
        seen |= !s.prizes[1].is_empty();
    }
    assert!(seen);
}

#[test]
fn deploy_loss_check_runs_after_a_failed_attempt() {
    // Rulebook Deploy step 3: roll a die per exhausted officer, a 6 returns it (every attempt)
    let mut s = game();
    s.armies[0].commander = Some(0);
    s.armies[0].officers = vec![(1, true); 60];
    s.ctx.amounts = vec![1; 60];
    s.ctx.target = BOMBAY;
    s.ctx.cur = 0;
    s.deploy_roll(0); // no dice: a catastrophe, not a success
    assert!(s.armies[0].officers.len() < 60);
    assert_eq!(s.armies[0].officers.len(), s.ctx.survivors.len());
}

#[test]
fn second_use_with_an_empty_supply_neither_panics_nor_pays() {
    let mut s = game();
    s.players[0].cash = 10;
    s.lux_owner = [Some(1); LUXURIES];
    s.ws_owner = [Some(1); WORKSHOPS];
    s.sy_owner = [Some(1); SHIPYARDS];
    for act in [FamAct::Luxury, FamAct::Workshop, FamAct::Shipyard] {
        s.fam_use(0, act, false);
    }
    assert_eq!(s.players[0].cash, 10);
}

#[test]
fn industry_subsidy_uses_the_marker_before_placement() {
    // Law text: £3 if your token is not on the workshop space; not for Calico Acts
    let mut s = game();
    s.ws_owner = [None; WORKSHOPS];
    s.passed.push(data().law_ix("industry_subsidy") as u8);
    assert_eq!(s.workshop_cost(false, false), 3);
    assert_eq!(s.workshop_cost(false, true), 5);
    assert_eq!(s.workshop_cost(true, false), 5);
    // the marker already moved to the workshop space; n == 1 means it was elsewhere before
    s.players[0].cash = 10;
    s.ctx.n = 1;
    s.fam_use(0, FamAct::Workshop, false);
    assert_eq!(s.players[0].cash, 7);
}

#[test]
fn ships_can_go_to_china_only_when_its_office_is_in_play() {
    let mut s = game();
    s.treasury[Office::Shipping.ix()] = 2;
    s.extra_ships[0] = 1;
    s.offices[Office::China.ix()].in_play = false;
    let to_china = |s: &State| {
        s.legal_envoy_moves()
            .iter()
            .any(|a| matches!(a, Action::Move { to: 3, .. }))
    };
    assert!(!to_china(&s));
    assert!(!s.legal_shipping().contains(&Action::LeaseShip(3)));
    s.offices[Office::China.ix()].in_play = true;
    assert!(to_china(&s));
    assert!(s.legal_shipping().contains(&Action::LeaseShip(3)));
}

#[test]
fn takeover_needs_a_majority_of_shares_not_everyone() {
    // Rulebook Hostile Takeovers: consent of players holding a majority of the shares
    let mut s = game();
    s.firms = vec![None; 4];
    s.firms[1] = Some(firm(vec![1, 2, 2, 0, 0], None));
    let take = Action::Takeover { manager: 1 };
    s.firm_prop = Some((take.clone(), 0));
    s.firm_ask = vec![1, 2];
    s.firm_yes = 0;
    s.do_firm_consent(Action::No); // the manager refuses, the proposal lives on
    assert!(s.firm_prop.is_some());
    s.do_firm_consent(Action::Yes); // 2 shares + the proposer's 2 of 5
    assert!(s.consents_enough(&take, 0));
    // 1 + the proposer's 1 of 5 is not a majority
    s.firms[1] = Some(firm(vec![1, 1, 2, 3, 0], None));
    s.firm_prop = Some((take.clone(), 0));
    s.firm_ask = vec![1, 2];
    s.firm_yes = 0;
    s.do_firm_consent(Action::No);
    s.do_firm_consent(Action::Yes);
    assert!(!s.consents_enough(&take, 0));
}

#[test]
fn shuffle_with_an_empty_stack_marches_last() {
    // Rulebook Shuffle: "In the rare instance the draw stack is empty, perform the March last"
    let mut s = game();
    s.tile_stack.clear();
    s.tile_discard = vec![0, 1, 2];
    let t = data()
        .tiles
        .iter()
        .position(|t| t.event == "shuffle")
        .unwrap();
    s.event_tile(t as u8);
    let top = *s.tile_stack.last().unwrap();
    assert_eq!(s.elephant.tail, data().tile_region[top as usize]);
}

#[test]
fn firm_ties_break_by_windows_then_clockwise_from_the_pm() {
    let mut s = game();
    s.pm = 0;
    s.lux_owner = [None; LUXURIES];
    s.firms = vec![None; 4];
    s.firms[1] = Some(firm(vec![1], Some(0)));
    s.firms[2] = Some(firm(vec![2], Some(0)));
    s.lux_owner[0] = Some(2); // a luxury is one window
    s.ctx = Ctx::default();
    s.firm_revenue_wait();
    assert_eq!(&s.ctx.list[..2], &[2, 1]);
}

#[test]
fn order_filling_ties_are_decided_by_the_operating_president() {
    let mut s = game();
    s.offices[Office::President(0).ix()].holder = Some(2);
    s.traded[0] = true;
    assert_eq!(s.tie_decider(0), 2);
    // vacant or did not trade: the Chairman marker decides
    s.traded[0] = false;
    assert_eq!(s.tie_decider(0), s.chair_seat());
    s.ctx.queue = vec![(1, 0xFFFF), (1, 3), (2, 1)];
    assert_eq!(
        s.legal_fill_order(),
        vec![Action::Select(255), Action::Select(3)]
    );
}

#[test]
fn violet_effingham_keeps_ships_fitted_on_firms() {
    // Rules: "any fitted ships connected to returned shipyards will still remain in play"
    let mut s = game();
    s.card_loc[data().card_ix("violet_effingham")] = CardLoc::Hand(0);
    s.sy_owner = [None; SHIPYARDS];
    s.sy_owner[0] = Some(0);
    s.ships[0].loc = ShipLoc::Firm(0);
    let mut f = firm(vec![0], None);
    f.ships = vec![0];
    s.firms = vec![None; 4];
    s.firms[0] = Some(f);
    s.comply(0);
    assert_eq!(s.sy_owner[0], None);
    assert_eq!(s.ships[0].loc, ShipLoc::Firm(0));
    assert!(s.firms[0].as_ref().unwrap().ships.contains(&0));
}

#[test]
fn shipyard_bonus_counts_a_ship_fitted_on_a_firm() {
    // "Shipyards provide a £1 bonus each turn if their ship has been fitted"
    let mut s = game();
    s.sy_owner = [None; SHIPYARDS];
    s.ws_owner = [None; WORKSHOPS];
    s.ships[0].loc = ShipLoc::Firm(1);
    s.sy_owner[0] = Some(2);
    s.passed.clear();
    let cash = s.players[2].cash;
    s.ph_bonuses();
    assert_eq!(s.players[2].cash, cash + 1);
}

#[test]
fn nepotism_promise_is_a_consumable_choice_of_the_holder() {
    let mut s = game();
    s.training = vec![0];
    s.ctx.office = Some(Office::Trade);
    s.ctx.cand = Some(Cand {
        owner: 0,
        from: CandFrom::Training,
    });
    s.ctx.list = vec![1];
    s.promises[1][0] = 0; // seat 0 holds seat 1's "My consent for nepotism"
    assert_eq!(s.promise_offered(), Some(0));
    s.do_hire_promise(Action::No); // declining asks the guarantor instead
    assert_eq!(s.promise_offered(), None);
    s.ctx.flag = false;
    s.do_hire_promise(Action::Yes);
    assert_eq!(s.promises[1][0], 1, "the promise is spent");
    assert_eq!(s.holder(Office::Trade), Some(0));
}

#[test]
fn failure_ends_the_game_at_once() {
    let mut s = game();
    s.phase = Phase::Bonuses;
    s.ctx = Ctx::default();
    s.bm_seen.push(Phase::Bonuses);
    s.failed_pending = true;
    s.advance();
    assert_eq!(s.ending, Some(Ending::Failed));
}

#[test]
fn failure_waits_for_the_vote_to_finish_before_ending_the_game() {
    // rulebook "Legislated Company Failure": finish resolving the vote, then perform Final Scoring
    let mut s = game();
    s.phase = Phase::Vote;
    s.ctx = Ctx::default();
    s.ctx.j = 10; // the new Prime Minister's policy move is pending
    s.bm_seen.push(Phase::Vote);
    s.failed_pending = true;
    s.advance();
    assert_eq!(s.ending, None);
    assert_eq!(s.decision.kind, Kind::NewPm);
    // once the vote has returned to Parliament, the failure ends the game at once
    s.phase = Phase::Parliament;
    s.bm_seen.push(Phase::Parliament);
    s.advance();
    assert_eq!(s.ending, Some(Ending::Failed));
}

#[test]
fn losing_the_chairmanship_leaves_the_marker() {
    let mut s = game();
    let h = s.chairman().unwrap();
    s.vacate(Office::Chairman);
    assert_eq!(s.chair_seat(), h);
}

// ---- Elephant rulings (RulesPal FAQ summarising BGG, designer rulings; https://rulespal.com/john-company/faq)

#[test]
fn dominated_region_rebels_instead_of_invading() {
    let mut s = game();
    s.regions[MARATHA as usize].flag = Some(0);
    s.regions[MARATHA as usize].tower = 3;
    s.cap[0] = Some(MARATHA);
    s.regions[BOMBAY as usize].flag = Some(0);
    s.regions[BOMBAY as usize].tower = 1;
    s.elephant = Elephant {
        tail: BOMBAY,
        head: Some(HYDERABAD),
    };
    s.crisis(3, None, &mut [false; REGIONS]); // 1 + 3 > 3: the rebellion succeeds
    assert_eq!(s.regions[BOMBAY as usize].flag, None);
    assert_eq!(s.regions[HYDERABAD as usize].flag, None);
}

#[test]
fn conquest_recentres_an_elephant_in_or_behind_the_region_only() {
    let conquer = |tail, head| {
        let mut s = game();
        s.regions[MYSORE as usize].tower = 1;
        s.regions[MYSORE as usize].dome = true;
        s.elephant = Elephant { tail, head };
        s.deploy_success(0, MYSORE, 0);
        s.elephant
    };
    // tail in the region: Elephant moves to its centre
    assert_eq!(conquer(MYSORE, Some(MADRAS)).head, None);
    // merely facing it: stays
    let e = conquer(MADRAS, Some(MYSORE));
    assert_eq!((e.tail, e.head), (MADRAS, Some(MYSORE)));
}

#[test]
fn board_of_control_reaches_governors_but_not_commanders() {
    // law text: after any office except the Chairman has acted, the PM may remove its officeholder.
    // Commanders have no office card and are not officeholders.
    let mut s = game();
    s.regions[BOMBAY as usize].ctrl = Some(0);
    s.offices[Office::Governor(BOMBAY).ix()].holder = Some(1);
    s.armies[0].commander = Some(2);
    s.ctx.office = Some(Office::President(0));
    let t = s.boc_targets(Office::President(0));
    assert!(t.contains(&Action::Office(Office::Governor(BOMBAY))));
    assert!(!t.contains(&Action::Army(0)));
    assert!(
        !s.boc_targets(Office::Chairman)
            .contains(&Action::Office(Office::Chairman))
    );
    s.do_board_of_control(Action::Army(0));
    assert_eq!(s.armies[0].commander, Some(2), "not a v15 target");
    s.do_board_of_control(Action::Office(Office::Governor(BOMBAY)));
    assert!(s.boc_used);
    assert_eq!(s.holder(Office::Governor(BOMBAY)), None);

    // Older saves keep the old behaviour.
    let mut old = game();
    old.config.version = Some(14);
    old.regions[BOMBAY as usize].ctrl = Some(0);
    old.armies[0].commander = Some(2);
    old.ctx.office = Some(Office::President(0));
    assert!(old.boc_targets(Office::President(0)).contains(&Action::Army(0)));
    old.do_board_of_control(Action::Army(0));
    assert_eq!(old.armies[0].commander, None);
}

#[test]
fn emergency_loan_embarrassment_accumulates_loans_in_one_turn() {
    let mut s = game();
    s.loans_this_turn = 0;
    s.balance = 0;
    let standing = s.standing;
    s.take_loans(5);
    assert_eq!(s.standing, standing - 1);
    s.balance = 0;
    s.take_loans(5);
    assert_eq!(s.standing, standing - 1, "two loans remain one step");
    s.balance = 0;
    s.take_loans(5);
    assert_eq!(s.standing, standing - 2, "third loan makes two steps total");
    s.balance = 0;
    s.take_loans(5);
    assert_eq!(s.standing, standing - 2, "fourth loan does not stack again");

    // Legacy saves applied the penalty once per batch.
    let mut old = game();
    old.config.version = Some(14);
    old.loans_this_turn = 0;
    old.balance = 0;
    let standing = old.standing;
    old.take_loans(5);
    old.balance = 0;
    old.take_loans(5);
    assert_eq!(old.standing, standing - 2);
}

#[test]
fn oversight_appointing_your_own_officer_needs_consent() {
    // law text: "following the rules for hiring and Nepotism"
    for consent in [true, false] {
        let mut s = game();
        s.pm = 0;
        s.armies[0].commander = None;
        s.armies[0].officers = vec![(0, false), (1, false)];
        s.phase = Phase::Operation;
        s.bm_seen.push(Phase::Operation);
        s.ctx = Ctx::default();
        s.ctx.i = 3;
        s.ctx.j = 92;
        s.ctx.k = 1;
        s.ctx.target = 0;
        s.ctx.office = Some(Office::Military);
        s.decide(0, Kind::OversightAppoint);
        let s = s.apply(0, &Action::Seat(0)).unwrap();
        assert_eq!(
            s.decision,
            Decision {
                seat: Some(1),
                kind: Kind::OversightConsent,
                proxy: None,
            }
        );
        let s = s
            .apply(1, if consent { &Action::Yes } else { &Action::No })
            .unwrap();
        if consent {
            assert_eq!(s.armies[0].commander, Some(0));
            assert!(s.phase != Phase::Operation || s.ctx.i > 3, "operations go on past Military Affairs");
        } else {
            assert_eq!(s.decision.kind, Kind::OversightAppoint);
            assert!(!s.legal_actions().contains(&Action::Seat(0)));
            assert_eq!(s.ctx.i, 3, "still Military Affairs");
        }
    }
}

#[test]
fn officeholders_bonus_promise_takes_the_bonus_after_the_office_acts() {
    // card: "Use during the Company phase after an office has acted"; a removed Governor leaves no bonus
    for removed in [false, true] {
        let mut s = game();
        let g = Office::Governor(0);
        s.regions[0].ctrl = Some(0);
        s.offices[g.ix()].holder = if removed { None } else { Some(1) };
        s.bonus_log = vec![(g.ix() as u8, 1, 2)];
        s.promises[1][3] = 2;
        s.players[1].cash = 5;
        s.players[2].cash = 0;
        s.phase = Phase::Operation;
        s.bm_seen.push(Phase::Operation);
        s.ctx = Ctx::default();
        s.ctx.i = 4;
        s.ctx.j = 90;
        s.ctx.office = Some(Office::President(0));
        s.advance();
        if removed {
            assert_ne!(s.decision.kind, Kind::BonusPromise);
            continue;
        }
        assert_eq!(
            s.decision,
            Decision {
                seat: Some(2),
                kind: Kind::BonusPromise,
                proxy: None,
            }
        );
        let s = s.apply(2, &Action::Yes).unwrap();
        assert_eq!((s.players[1].cash, s.players[2].cash), (3, 2));
        assert_eq!(s.promises[1][3], 1);
    }
}

#[test]
fn london_promise_lets_the_holder_pick_in_the_guarantors_slot() {
    // card: "Take my card from the London Season Display"
    let mut s = game();
    let c = 22u8; // a prestige card
    s.card_loc[c as usize] = CardLoc::Display;
    s.display = vec![c];
    s.promises[0][1] = 2;
    s.phase = Phase::Prestige;
    s.ctx = Ctx::default();
    s.ctx.list = vec![0];
    s.bm_seen.push(Phase::Prestige);
    s.advance();
    assert_eq!(
        s.decision,
        Decision {
            seat: Some(2),
            kind: Kind::LondonPromise,
            proxy: None,
        }
    );
    let s = s.apply(2, &Action::Yes).unwrap();
    assert_eq!(
        s.decision,
        Decision {
            seat: Some(2),
            kind: Kind::Prestige,
            proxy: None,
        }
    );
    assert_eq!(s.promises[0][1], 0, "the promise is spent");
    let s = s.apply(2, &Action::TakeCard(c)).unwrap();
    assert_eq!(s.card_loc[c as usize], CardLoc::Hand(2));
}

#[test]
fn governor_generals_tax_puts_unrest_in_a_different_region_each_time() {
    // rulebook "Governor General's Tax": a different region for each choice in a turn
    let mut s = game();
    s.regions[0].ctrl = Some(0);
    s.regions[1].ctrl = Some(1);
    s.ctx = Ctx::default();
    s.ctx.j = 2;
    let bal = s.balance;
    s.do_govern_choose(Action::Tax { to_company: true });
    assert_eq!(s.ctx.j, 3, "two regions: the Governor General chooses");
    assert_eq!(
        s.legal_govern_region(),
        vec![Action::Region(0), Action::Region(1)]
    );
    s.do_govern_region(Action::Region(1));
    assert_eq!((s.regions[1].unrest, s.regions[0].unrest), (1, 0));
    s.do_govern_choose(Action::Tax { to_company: true });
    assert_eq!(
        (s.ctx.j, s.regions[0].unrest),
        (2, 1),
        "one region left: automatic"
    );
    assert_eq!(s.balance, bal + 4);
}

#[test]
fn chairman_allocates_to_the_five_company_treasuries() {
    let mut s = game();
    s.treasury = Default::default();
    s.balance = 10;
    s.ctx = Ctx::default();
    s.ctx.n = 2;
    s.do_allocate(Action::Amount(5));
    assert_eq!(s.treasury[Office::President(0).ix()], 5);
    assert_eq!(s.treasury[Office::Military.ix()], 0);
    assert_eq!(s.ctx.n, 3);
}

#[test]
fn chairman_may_take_debt_between_allocations() {
    // rulebook Chairman: "increase Debt as they allocate"; the first three steps need no consent
    let mut s = game();
    s.debt = 0;
    s.balance = 2;
    s.ctx = Ctx::default();
    s.ctx.j = 2;
    for _ in 0..3 {
        assert!(s.legal_allocate().contains(&Action::TakeDebt));
        s.do_allocate(Action::TakeDebt);
    }
    assert_eq!((s.debt, s.balance, s.ctx.j), (3, 17, 2));
    // the fourth goes to a consent poll and then back to allocating
    s.do_allocate(Action::TakeDebt);
    assert_eq!(s.ctx.j, 1);
    assert!(s.ctx.flag2);
}

#[test]
fn a_failed_trade_may_be_retried_after_the_other_positions() {
    let mut s = game();
    s.ctx = Ctx::default();
    s.ctx.pos = vec![1001]; // the Commander still has to act
    s.resolve_check(
        false,
        0,
        crate::flow::Roll {
            kind: crate::flow::Chk::Failure,
            successes: 0,
        },
    );
    assert_eq!(s.ctx.pos, vec![1001, 1000]);
    assert_eq!(s.ctx.j, 1);
}

#[test]
fn special_envoy_can_continue_after_china_is_created() {
    // rulebook: "The Special Envoy action can be taken multiple times"
    let mut s = game();
    s.ctx = Ctx::default();
    s.offices[Office::China.ix()].in_play = true;
    s.hire_now(Office::China, 0);
    let j = s.stack.last().map_or(s.ctx.j, |c| c.1.j);
    assert_eq!(
        j, 0,
        "back to the Envoy stage, not straight to the transfers"
    );
}

#[test]
fn chairman_election_shares_can_be_split_between_candidates() {
    let mut s = game();
    s.court = vec![1, 1, 2];
    s.ctx = Ctx::default();
    s.ctx.list = vec![1];
    s.ctx.amounts = vec![0; 4];
    s.decide(1, Kind::ChairmanSupport);
    s.do_chairman_support(Action::Seat(0));
    assert_eq!(s.ctx.i, 0, "one share still to place");
    s.do_chairman_support(Action::Seat(2));
    assert_eq!((s.ctx.i, s.ctx.amounts.clone()), (1, vec![1, 0, 1, 0]));
}

#[test]
fn mercantile_connection_applies_to_a_firms_strategy_roll() {
    // card: "force a President or firm to reroll any Trade roll with half as many dice"
    let mut s = game();
    let mut f = firm(vec![0], None);
    f.london = 4;
    f.ships = vec![0, 1];
    f.strategy = Some(Strat {
        zone: Some(0),
        cash: 4,
        revealed: false,
    });
    s.firms = vec![Some(f), None, None, None];
    s.card_loc[data().card_ix("mercantile_connection")] = CardLoc::Hand(2);
    assert!(s.firms_reveal(0));
    let c = s.pending_roll.unwrap();
    assert_eq!((c.firm, c.dice), (Some(0), 4));
    assert_eq!(s.firms[0].as_ref().unwrap().london, 0);
    // the roll that stands: 2 successes with 2 ships give initiative 0
    s.firm_rolled(
        0,
        crate::flow::Roll {
            kind: crate::flow::Chk::Success,
            successes: 2,
        },
    );
    let f = s.firms[0].as_ref().unwrap();
    assert_eq!((f.has_traded, f.initiative), (true, Some(0)));
}

#[test]
fn out_of_pieces_the_owner_picks_the_prize_box() {
    // rulebook "Out of Family Pieces?": the piece comes from a prize; with two boxes the owner chooses
    let mut s = game();
    for p in s.prizes.iter_mut() {
        p.clear();
    }
    s.prizes[1] = vec![0];
    s.prizes[3] = vec![0];
    s.prison.clear();
    s.prison = vec![0; (FAMILY - s.pieces_out(0)) as usize];
    assert_eq!(s.supply(0), 0);
    let vp = s.players[0].vp;
    assert!(s.take_piece(0));
    s.advance();
    assert_eq!(
        s.decision,
        Decision {
            seat: Some(0),
            kind: Kind::TakePiece,
            proxy: None,
        }
    );
    assert_eq!(
        s.legal_actions(),
        vec![Action::FromPrize(1), Action::FromPrize(3)]
    );
    let s = s.apply(0, &Action::FromPrize(3)).unwrap();
    assert_eq!((s.prizes[1].len(), s.prizes[3].len()), (1, 0));
    assert_eq!(s.players[0].vp, vp - 8);
    // a single box stays automatic
    let mut t = game();
    for p in t.prizes.iter_mut() {
        p.clear();
    }
    t.prizes[2] = vec![0];
    t.prison.clear();
    t.prison = vec![0; (FAMILY - t.pieces_out(0)) as usize];
    assert_eq!(t.supply(0), 0);
    assert!(t.take_piece(0) && t.pending_take.is_empty());
}

#[test]
fn the_commander_picks_the_allies_before_the_defence() {
    // rulebook "Mounting Defense": the Commander exhausts pieces equal to the strength
    let mut s = game();
    s.phase = Phase::Events;
    s.regions[BOMBAY as usize].ctrl = Some(0);
    let a = (0..7)
        .find(|&i| s.ally_army(i) == 0 && data().allies[i].strength >= 2)
        .unwrap();
    s.ally_active[a] = 1;
    s.armies[0].regiments = 1;
    s.armies[0].exhausted_regiments = 0;
    s.armies[0].officers = vec![(0, false)];
    s.armies[0].commander = Some(3);
    let atk = crate::events::Atk {
        region: BOMBAY,
        strength: 2,
        attacker: None,
        tower: None,
    };
    // the units alone or the ally alone: the Commander is asked, nothing is exhausted yet
    let backup = s.clone();
    s.attack_company(atk, &mut [false; REGIONS]);
    let q = s.defence_ask.clone().unwrap();
    assert_eq!((q.seat, q.order, q.options.clone()), (3, false, vec![0, 1]));
    // replay from the snapshot with the answer "the ally"
    let mut s = backup;
    s.defence_answers = vec![1];
    let lost = s.attack_company(atk, &mut [false; REGIONS]);
    assert!(!lost && s.defence_ask.is_none());
    assert_eq!(
        (
            s.armies[0].regiments,
            s.armies[0].officers[0].1,
            s.ally_active[a]
        ),
        (1, false, 2)
    );
    // and "no ally": both units
    let mut s = game();
    s.phase = Phase::Events;
    s.regions[BOMBAY as usize].ctrl = Some(0);
    s.ally_active[a] = 1;
    s.armies[0].regiments = 1;
    s.armies[0].officers = vec![(0, false)];
    s.defence_answers = vec![0];
    s.attack_company(atk, &mut [false; REGIONS]);
    assert_eq!(
        (
            s.armies[0].regiments,
            s.armies[0].officers[0].1,
            s.ally_active[a]
        ),
        (0, true, 1)
    );
}

#[test]
fn a_vacant_commander_is_replaced_by_military_affairs_then_the_chairman() {
    let mut s = game();
    s.armies[0].commander = None;
    s.offices[Office::Military.ix()].holder = Some(2);
    assert_eq!(s.acting_commander(0), 2);
    s.offices[Office::Military.ix()].holder = None;
    s.offices[Office::Chairman.ix()].holder = Some(1);
    assert_eq!(s.acting_commander(0), 1);
}

#[test]
fn a_commander_orders_the_secondary_rebellions_of_the_presidency() {
    // rulebook "Order of Resolution": each Commander resolves attacks in any order
    let mut s = game();
    s.phase = Phase::Events;
    s.armies[0].commander = Some(1);
    for r in [BOMBAY, MARATHA, HYDERABAD] {
        s.regions[r as usize].ctrl = Some(0);
    }
    s.regions[MARATHA as usize].unrest = 1;
    s.regions[HYDERABAD as usize].unrest = 1;
    let atk = crate::events::Atk {
        region: BOMBAY,
        strength: 0,
        attacker: None,
        tower: None,
    };
    s.attack_company(atk, &mut [false; REGIONS]);
    let q = s.defence_ask.clone().unwrap();
    assert_eq!((q.seat, q.order), (1, true));
    assert_eq!(q.options, vec![MARATHA as u32, HYDERABAD as u32]);
}

#[test]
fn the_london_promise_holder_may_peek_at_the_display() {
    // back text: "You may peek at blackmails in the display"
    let mut s = game();
    let c = 3u8; // a blackmail card
    s.card_loc[c as usize] = CardLoc::Display;
    s.display = vec![c];
    s.promises[0][1] = 2;
    s.phase = Phase::Prestige;
    s.ctx = Ctx::default();
    s.ctx.list = vec![0];
    s.bm_seen.push(Phase::Prestige);
    s.advance();
    assert_eq!(s.decision.kind, Kind::LondonPromise);
    assert_eq!(s.view(Some(2)).display, vec![c]);
    assert_ne!(s.view(Some(1)).display, vec![c]);
    let s = s.apply(2, &Action::Yes).unwrap();
    assert_eq!(s.view(Some(2)).display, vec![c]);
}

/// The Operation steps from Bombay on that ask for a decision: 4 to 6 are the Presidencies, 7 is China.
fn steps_that_act(config: Config) -> Vec<usize> {
    let mut s = State::new(config).unwrap();
    for p in 0..3 {
        s.offices[Office::President(p).ix()].holder = Some(p);
        s.treasury[Office::President(p).ix()] = 3;
    }
    s.offices[Office::China.ix()].in_play = true;
    s.offices[Office::China.ix()].holder = Some(3);
    s.company_ships[CHINA as usize] = 1;
    s.phase = Phase::Operation;
    s.ctx = Ctx::default();
    s.ctx.i = 4;
    s.advance();
    let mut steps = vec![];
    while s.phase == Phase::Operation {
        steps.push(s.ctx.i);
        let options = s.legal_actions();
        let pass = options
            .iter()
            .find(|a| matches!(a, Action::Done | Action::No))
            .unwrap_or(&options[0]);
        s = s.apply(s.decision.seat.unwrap(), pass).unwrap();
    }
    steps.dedup();
    steps
}

#[test]
fn madras_and_china_act_in_turn() {
    // rulebook "Company Operation": each Company office acts in order, and China acts after Bengal
    let started_now = Config {
        scenario: Scenario::S1813,
        ..Config::default()
    };
    assert_eq!(steps_that_act(started_now), [4, 5, 6, 7]);
    // a save without a version was played with Madras and China skipped, and replays that way
    let old_save = serde_json::from_str(r#"{"players":4,"scenario":"1813","seed":1}"#).unwrap();
    assert_eq!(steps_that_act(old_save), [4, 6]);
    // once migrated, the same old save takes the fixed order from its saved point
    let migrated = serde_json::from_str(r#"{"players":4,"scenario":"1813","seed":1,"legacySkipBefore":0}"#).unwrap();
    assert_eq!(steps_that_act(migrated), [4, 5, 6, 7]);
}

#[test]
fn old_save_legacy_skip_stops_after_its_switch_index() {
    let config: Config =
        serde_json::from_str(r#"{"players":3,"scenario":"1710","seed":1,"legacySkipBefore":2}"#).unwrap();
    let mut s = State::new(config).unwrap();
    assert!(s.legacy_skip);
    for still_legacy in [true, false] {
        let options = s.legal_actions();
        let action = options
            .iter()
            .find(|a| matches!(a, Action::Done | Action::Yes | Action::No))
            .cloned()
            .unwrap_or_else(|| options[0].clone());
        s = s.apply(s.decision.seat.unwrap(), &action).unwrap();
        assert_eq!(s.legacy_skip, still_legacy);
    }
}

// ---- Front-half rules fixes (2026-12-29 review)

fn empty_seat(s: &mut State, seat: u8) {
    for o in s.offices.iter_mut() {
        if o.holder == Some(seat) {
            o.holder = None;
        }
    }
    for a in s.armies.iter_mut() {
        a.officers.retain(|&(w, _)| w != seat);
        if a.commander == Some(seat) {
            a.commander = None;
        }
    }
    for w in s.writers.iter_mut() {
        w.retain(|&x| x != seat);
    }
    s.training.retain(|&x| x != seat);
    s.pensioners.retain(|&x| x != seat);
    for p in s.prizes.iter_mut() {
        p.retain(|&x| x != seat);
    }
    for x in s.exchange.iter_mut() {
        if *x == Some(seat) {
            *x = None;
        }
    }
    for o in s.orders.iter_mut() {
        if matches!(o.writer, Some((w, _)) if w == seat) {
            o.writer = None;
        }
    }
    s.prison.retain(|&x| x != seat);
    for f in s.firms.iter_mut() {
        if let Some(firm) = f {
            firm.shares.retain(|&x| x != seat);
            if firm.shares.is_empty() {
                *f = None;
            }
        }
    }
    s.court.retain(|&x| x != seat);
}

#[test]
fn firms_fill_orders_when_the_president_is_vacant_or_does_not_trade() {
    for vacant in [true, false] {
        let mut s = State::new(Config {
            players: 3,
            scenario: Scenario::S1813,
            seed: 1,
            ..Config::default()
        })
        .unwrap();
        s.offices[Office::President(0).ix()].holder = if vacant { None } else { Some(0) };
        s.arms_clear_for_presidency(0);
        s.ctx = Ctx::default();
        s.ctx.i = 4; // Bombay
        s.phase = Phase::Operation;
        s.bm_seen.push(Phase::Operation);
        s.firms = vec![None; 3];
        let mut f = firm(vec![0], Some(0));
        f.value = 1;
        f.ships = vec![0];
        f.has_traded = true;
        f.strategy = Some(crate::state::Strat {
            zone: Some(0),
            cash: 0,
            revealed: true,
        });
        s.firms[0] = Some(f);
        s.treasury[Office::President(0).ix()] = 0; // a present President cannot Trade
        s.advance();
        assert_eq!(
            (s.decision.kind, s.decision.seat),
            (Kind::FirmFill, Some(0)),
            "vacant={vacant}: firms must fill after the non-trading Presidency"
        );
        // Fill the allowed orders and see the India treasury grow.
        for _ in 0..4 {
            if s.decision.kind != Kind::FirmFill {
                break;
            }
            let fill = s.legal_actions().into_iter().find(|a| matches!(a, Action::Fill(_)));
            let Some(fill) = fill else { break };
            s = s.apply(0, &fill).unwrap();
        }
        assert!(
            s.firms[0].as_ref().unwrap().india > 0,
            "vacant={vacant}: the firm actually filled an order"
        );
    }
}

trait ArmsClear {
    fn arms_clear_for_presidency(&mut self, p: u8);
}

impl ArmsClear for State {
    fn arms_clear_for_presidency(&mut self, p: u8) {
        self.armies[p as usize].commander = None;
        for r in 0..REGIONS as u8 {
            if self.regions[r as usize].ctrl == Some(p) {
                self.offices[Office::Governor(r).ix()].holder = None;
            }
        }
    }
}

#[test]
fn family_repeat_action_is_optional() {
    let mut s = State::new(Config {
        players: 4,
        scenario: Scenario::S1710,
        seed: 3,
        ..Config::default()
    })
    .unwrap();
    s.phase = Phase::Family;
    s.ctx = Ctx::default();
    s.bm_family_done = true;
    s.bm_seen.push(Phase::Family);
    s.offices[Office::Chairman.ix()].holder = Some(0);
    s.chair_marker_seat = Some(0);
    for p in s.players.iter_mut() {
        p.marker = None;
    }
    s.players[0].marker = Some(FamAct::Luxury);
    s.players[0].cash = 8;
    s.lux_owner = [None; LUXURIES];
    s.advance();
    assert_eq!((s.decision.seat, s.decision.kind), (Some(0), Kind::FamilyPick));
    let chosen = s.apply(0, &Action::Family(FamAct::Luxury)).unwrap();
    assert_eq!(
        (chosen.decision.seat, chosen.decision.kind),
        (Some(0), Kind::FamilyExtra),
        "the repeat must be offered, not forced"
    );
    let once = chosen.clone().apply(0, &Action::No).unwrap();
    assert_eq!(
        once.lux_owner.iter().filter(|&&o| o == Some(0)).count(),
        1,
        "declining the repeat takes the action once"
    );
    assert_eq!(once.players[0].cash, 4);
    let twice = chosen.apply(0, &Action::Yes).unwrap();
    assert_eq!(twice.lux_owner.iter().filter(|&&o| o == Some(0)).count(), 2);
    assert_eq!(twice.players[0].cash, 0);
}

#[test]
fn family_extra_writer_with_four_vacancies_is_optional() {
    let mut s = State::new(Config {
        players: 4,
        scenario: Scenario::S1710,
        seed: 3,
        ..Config::default()
    })
    .unwrap();
    s.phase = Phase::Family;
    s.ctx = Ctx::default();
    s.bm_family_done = true;
    s.bm_seen.push(Phase::Family);
    s.offices[Office::Chairman.ix()].holder = Some(0);
    s.chair_marker_seat = Some(0);
    for p in s.players.iter_mut() {
        p.marker = None;
    }
    for o in [Office::Trade, Office::Shipping, Office::Military, Office::President(0)] {
        s.offices[o.ix()].holder = None;
    }
    let before = s.writers.iter().flatten().filter(|&&x| x == 0).count();
    s.advance();
    assert_eq!((s.decision.seat, s.decision.kind), (Some(0), Kind::FamilyPick));
    let buy1 = s.apply(0, &Action::Family(FamAct::Writer)).unwrap();
    assert_eq!(buy1.decision.kind, Kind::FamilyBuy);
    let placed = buy1.apply(0, &Action::Writer { presidency: 0 }).unwrap();
    assert_eq!(
        (placed.decision.seat, placed.decision.kind),
        (Some(0), Kind::FamilyExtra),
        "the 4+-vacancy extra writer must be offered, not forced"
    );
    let declined = placed.clone().apply(0, &Action::No).unwrap();
    assert_eq!(
        declined.writers.iter().flatten().filter(|&&x| x == 0).count(),
        before + 1
    );
    let accepted = placed.apply(0, &Action::Yes).unwrap();
    assert_eq!(
        (accepted.decision.seat, accepted.decision.kind),
        (Some(0), Kind::FamilyBuy),
        "accepting the extra writer opens one writer placement"
    );
    let placed2 = accepted.apply(0, &Action::Writer { presidency: 1 }).unwrap();
    assert_eq!(
        placed2.writers.iter().flatten().filter(|&&x| x == 0).count(),
        before + 2
    );
}

#[test]
fn company_ships_wait_for_ships_on_bought_shipyards_only() {
    let mut s = game();
    s.sy_owner = [None; SHIPYARDS];
    for ship in s.ships.iter_mut() {
        ship.loc = ShipLoc::Yard;
    }
    s.treasury[Office::Shipping.ix()] = 5;
    assert!(s.legal_shipping().iter().any(|a| matches!(a, Action::BuyCompanyShip(_))));
    s.sy_owner[0] = Some(1);
    assert!(!s.legal_shipping().iter().any(|a| matches!(a, Action::BuyCompanyShip(_))));
    s.ships[0].loc = ShipLoc::Zone(0);
    assert!(s.legal_shipping().iter().any(|a| matches!(a, Action::BuyCompanyShip(_))));
}

#[test]
fn firm_filling_does_not_offer_done_while_orders_remain() {
    let mut s = game();
    s.firms = vec![None; 4];
    let mut f = firm(vec![0], None);
    f.ships = vec![0];
    f.strategy = Some(crate::state::Strat {
        zone: Some(0),
        cash: 0,
        revealed: true,
    });
    s.firms[0] = Some(f);
    s.offices[Office::President(0).ix()].holder = None;
    s.armies[0].commander = None;
    s.ctx = Ctx::default();
    s.ctx.i = 4;
    s.ctx.amounts = vec![0];
    s.phase = Phase::Operation;
    assert!(s.firm_fill_wait(0));
    let legal = s.legal_actions();
    assert!(!legal.contains(&Action::Done));
    assert!(legal.iter().any(|a| matches!(a, Action::Fill(_))));
}

#[test]
fn forming_a_firm_requires_a_family_piece() {
    let mut s = State::new(Config {
        players: 3,
        scenario: Scenario::S1813,
        seed: 1,
        ..Config::default()
    })
    .unwrap();
    s.deregulated = true;
    for seat in 0..3u8 {
        empty_seat(&mut s, seat);
    }
    s.court = vec![0; FAMILY as usize];
    s.ws_owner = [None; WORKSHOPS];
    s.ws_invested = [false; WORKSHOPS];
    s.ws_owner[0] = Some(0);
    let form = Action::FormFirm { with: Source::Workshop(0) };
    assert_eq!(s.supply(0), 0);
    assert!(!s.legal_firms_act(0).contains(&form));
    s.court.pop();
    assert!(s.legal_firms_act(0).contains(&form));
}

#[test]
fn man_on_the_inside_may_cancel_letters_in_the_london_season() {
    let base = || {
        let mut s = State::new(Config {
            players: 3,
            scenario: Scenario::S1710,
            seed: 3,
            ..Config::default()
        })
        .unwrap();
        s.phase = Phase::Retire;
        s.ctx = Ctx::default();
        s.ctx.i = 0;
        s.bm_seen.push(Phase::Retire);
        let order = s.clockwise(s.chair_seat());
        let seat = order[0];
        let other = order[1];
        let man_holder = order[2];
        s.pensioners = vec![seat];
        s.players[seat as usize].cash = 10;
        s.card_loc[data().card_ix("letters_of_introduction")] = CardLoc::Hand(seat);
        s.card_loc[data().card_ix("mr_rochester")] = CardLoc::Hand(other);
        s.card_loc[data().card_ix("man_on_the_inside")] = CardLoc::Hand(man_holder);
        s.decide(seat, Kind::Retire);
        let action = s
            .legal_retire()
            .into_iter()
            .filter(|a| matches!(a, Action::Retire { letters: true, .. }))
            .max_by_key(|a| match a {
                Action::Retire { prize, .. } => PRIZES[*prize as usize].0,
                _ => 0,
            })
            .expect("Letters available");
        s.do_retire(action);
        (s, seat, man_holder)
    };
    let (s, seat, man_holder) = base();
    assert!(s.bm_attempt.is_some() && s.ctx.a.is_some());
    let mut asked = s.clone();
    asked.advance();
    assert_eq!(asked.decision.kind, Kind::BlackmailCancel);
    assert_eq!(asked.decision.seat, Some(man_holder));
    // Cancel: Letters and Man end face up in the canceller's area; the pensioner stays.
    let canceled = asked.clone().apply(man_holder, &Action::Yes).unwrap();
    assert_eq!(canceled.card_loc[data().card_ix("letters_of_introduction")], CardLoc::Played(man_holder));
    assert_eq!(canceled.card_loc[data().card_ix("man_on_the_inside")], CardLoc::Played(man_holder));
    assert!(canceled.pensioners.contains(&seat));
    assert!(canceled.prizes.iter().flatten().all(|&x| x != seat));
    // While it is being played the card cannot be given away, and cash given away in the meantime
    // takes the retirement back instead of driving the cash below zero.
    let letters = data().card_ix("letters_of_introduction");
    let give = Action::GiveBlackmail { from: seat, to: man_holder, card: letters as u8 };
    assert!(asked.apply(seat, &give).is_err());
    assert!(!asked.legal_transfers(seat).contains(&give));
    let cash = asked.players[seat as usize].cash;
    let broke = asked.apply(seat, &Action::GiveCash { from: seat, to: man_holder, amount: cash }).unwrap();
    let broke = broke.apply(man_holder, &Action::No).unwrap();
    assert_eq!(broke.players[seat as usize].cash, 0);
    assert_eq!(broke.card_loc[letters], CardLoc::Hand(seat));
    assert!(broke.pensioners.contains(&seat));
    // Let it stand: Letters applies and the retirement happens.
    let stood = asked.apply(man_holder, &Action::No).unwrap();
    assert_eq!(stood.card_loc[data().card_ix("letters_of_introduction")], CardLoc::Played(seat));
    assert_eq!(stood.card_loc[data().card_ix("man_on_the_inside")], CardLoc::Hand(man_holder));
    assert!(!stood.pensioners.contains(&seat));
    assert!(stood.prizes.iter().flatten().any(|&x| x == seat));
}

#[test]
fn man_on_the_inside_may_cancel_hiring_preference() {
    let base = || {
        let mut s = State::new(Config {
            players: 3,
            scenario: Scenario::S1710,
            seed: 3,
            ..Config::default()
        })
        .unwrap();
        s.phase = Phase::Hiring;
        s.ctx = Ctx::default();
        s.bm_seen.push(Phase::Hiring);
        let cand_seat = 1u8;
        let man_holder = 2u8;
        s.offices[Office::Shipping.ix()].holder = None;
        s.ctx.office = Some(Office::Shipping);
        s.ctx.list = vec![cand_seat as u32];
        s.ctx.i = 0;
        s.ctx.k = 1;
        s.card_loc[data().card_ix("hiring_preference")] = CardLoc::Hand(cand_seat);
        s.card_loc[data().card_ix("man_on_the_inside")] = CardLoc::Hand(man_holder);
        s.writers = Default::default();
        s.writers[0] = vec![cand_seat];
        s.decide(cand_seat, Kind::HirePreference);
        let from = Cand { owner: cand_seat, from: CandFrom::Writer(0) };
        s.do_hire_preference(Action::PlayHiringPreference { from });
        (s, cand_seat, man_holder)
    };
    let (s, cand_seat, man_holder) = base();
    let mut asked = s.clone();
    asked.advance();
    assert_eq!(asked.decision.kind, Kind::BlackmailCancel);
    assert_eq!(asked.decision.seat, Some(man_holder));
    let canceled = asked.clone().apply(man_holder, &Action::Yes).unwrap();
    assert_eq!(canceled.holder(Office::Shipping), None);
    assert_eq!(canceled.card_loc[data().card_ix("hiring_preference")], CardLoc::Played(man_holder));
    assert_eq!(canceled.card_loc[data().card_ix("man_on_the_inside")], CardLoc::Played(man_holder));
    assert!(canceled.writers[0].contains(&cand_seat));
    let stood = asked.apply(man_holder, &Action::No).unwrap();
    assert_eq!(stood.holder(Office::Shipping), Some(cand_seat));
    assert_eq!(stood.card_loc[data().card_ix("hiring_preference")], CardLoc::Played(cand_seat));
    assert_eq!(stood.card_loc[data().card_ix("man_on_the_inside")], CardLoc::Hand(man_holder));
    assert!(!stood.writers[0].contains(&cand_seat));
}

#[test]
fn equal_value_merger_lets_the_players_pick_primary() {
    let mut s = State::new(Config {
        players: 3,
        scenario: Scenario::S1813,
        seed: 1,
        ..Config::default()
    })
    .unwrap();
    s.deregulated = true;
    s.phase = Phase::Firms;
    s.ctx = Ctx::default();
    s.firms = vec![None; 3];
    s.firms[0] = Some(firm(vec![0], None));
    s.firms[1] = Some(firm(vec![1], None));
    s.decide(0, Kind::FirmsAct);
    s.do_firms_act(Action::Merge { with: 1 });
    s.advance();
    assert_eq!((s.decision.kind, s.decision.seat), (Kind::MergePrimary, Some(0)));
    let s = s.apply(0, &Action::Seat(1)).unwrap();
    // Next the other shareholder consents, then the chosen primary (seat 1) survives.
    assert_eq!((s.decision.kind, s.decision.seat), (Kind::FirmConsent, Some(1)));
    let s = s.apply(1, &Action::Yes).unwrap();
    assert!(s.firms[1].is_some());
    assert!(s.firms[0].is_none());
}

#[test]
fn trade_declaration_respects_ship_count() {
    let mut s = State::new(Config {
        players: 3,
        scenario: Scenario::S1813,
        seed: 1,
        ..Config::default()
    })
    .unwrap();
    s.offices[Office::President(0).ix()].holder = Some(0);
    s.treasury[Office::President(0).ix()] = 10;
    for ship in s.ships.iter_mut() {
        ship.loc = ShipLoc::Yard;
        ship.fatigued = false;
    }
    s.extra_ships = [0; 4];
    s.company_ships = [1, 0, 0, 0];
    s.orders.iter_mut().for_each(|o| {
        o.closed = false;
        o.writer = None;
        o.filled = 0;
    });
    s.ctx = Ctx::default();
    s.ctx.i = 4;
    let regions: Vec<u8> = s
        .legal_trade_declare()
        .into_iter()
        .filter_map(|a| match a {
            Action::Region(r) => Some(r),
            _ => None,
        })
        .collect();
    assert!(regions.is_empty(), "one ship cannot reach a non-home region: {regions:?}");
    s.company_ships[0] = 2;
    assert!(s.legal_trade_declare().iter().any(|a| matches!(a, Action::Region(_))));
}

#[test]
fn governor_general_tax_does_not_offer_military_affairs() {
    let mut s = game();
    s.offices[Office::GovernorGeneral.ix()].in_play = true;
    s.offices[Office::GovernorGeneral.ix()].holder = Some(0);
    s.offices[Office::Trade.ix()].in_play = false;
    s.regions[BOMBAY as usize].ctrl = Some(0);
    s.treasury[Office::Trade.ix()] = 5;
    s.ctx = Ctx::default();
    let legal = s.legal_govern_choose();
    assert!(!legal.contains(&Action::Office(Office::Military)));
    assert!(legal.contains(&Action::Office(Office::Shipping)));
    assert!(legal.contains(&Action::Tax { to_company: true }));
}

#[test]
fn john_thorpe_and_the_supply_keep_invested_workshops_invested() {
    let mut s = game();
    s.card_loc[data().card_ix("john_thorpe")] = CardLoc::Hand(0);
    s.ws_owner = [Some(2); WORKSHOPS];
    s.ws_invested = [false; WORKSHOPS];
    s.ws_owner[0] = Some(0);
    s.ws_invested[0] = true;
    s.comply(0);
    assert_eq!(s.ws_owner[0], None);
    assert!(s.ws_invested[0], "John Thorpe must not un-invest a permanent workshop");
    // An invested workshop in the supply is not a normal workshop purchase.
    s.players[1].cash = 5;
    assert!(!s.fam_act_ok(1, FamAct::Workshop, false));
    s.ws_invested[0] = false;
    assert!(s.fam_act_ok(1, FamAct::Workshop, false));
}

#[test]
fn lady_newcome_removes_the_vote_promise_from_the_game() {
    let mut s = game();
    let n = data().card_ix("lady_newcome");
    s.promises[0][4] = 1; // held by another player
    s.give_london_card(0, n as u8);
    assert_eq!(s.promises[0][4], 0);
    assert!(s.removed_promises.contains(&(0, 4)));
    assert!(!s.legal_transfers(0).iter().any(|a| matches!(a, Action::GivePromise { guarantor: 0, kind: 4, .. })));
}

#[test]
fn final_scoring_uses_a_spouse_discount_once_and_only_one_firm_special_retirement() {
    let mut s = State::new(Config {
        players: 3,
        scenario: Scenario::S1813,
        seed: 1,
        ..Config::default()
    })
    .unwrap();
    s.ending = Some(Ending::Survived);
    s.phase = Phase::FinalScoring;
    s.ctx = Ctx::default();
    s.turn = 8;
    s.pm = 0;
    s.chair_marker_seat = Some(0);
    s.bm_seen = vec![Phase::Retire];
    for o in s.offices.iter_mut() {
        o.holder = None;
        o.in_play = true;
    }
    // An officeholder guaranteed to retire in final attrition and become a pensioner.
    s.offices[Office::Shipping.ix()].holder = Some(0);
    s.offices[Office::Shipping.ix()].fatigue = 10;
    s.card_loc[data().card_ix("mr_rochester")] = CardLoc::Hand(0); // -£2 retirement discount
    s.players[0].cash = 20;
    s.firms = vec![None; 3];
    let mut f = firm(vec![0], None);
    f.value = 1;
    f.dividend = Some(10);
    s.firms[0] = Some(f);
    s.advance();
    // Special retirement step: the firm special retirement is offered.
    assert_eq!((s.decision.kind, s.decision.seat), (Kind::Retire, Some(0)));
    let special = s
        .legal_retire()
        .into_iter()
        .find(|a| matches!(a, Action::Retire { from: RetireFrom::Firm, .. }))
        .expect("firm special retirement offered");
    s = s.apply(0, &special).unwrap();
    // Regular final retirement after attrition: only pensioner retirement remains, and the
    // spouse discount used on the special retirement has not been reset.
    assert_eq!((s.decision.kind, s.decision.seat), (Kind::Retire, Some(0)));
    assert!(s.legal_retire().iter().all(|a| !matches!(a, Action::Retire { from: RetireFrom::Firm, .. })));
    assert_eq!(s.discount_left[0], 0, "the £2 discount was spent at Final Scoring");
    assert!(s.pensioners.contains(&0));
}


#[test]
fn joseph_sedley_chairman_moves_the_family_piece_to_the_court_first() {
    // Card: "If you are Chairman, move your family member back into the Court as a share and vacate the office."
    let mut s = game();
    let c = data().card_ix("joseph_sedley") as u8;
    s.offices[Office::Chairman.ix()].holder = Some(0);
    s.court = vec![1];
    s.ctx = Ctx::default();
    s.give_london_card(0, c);
    assert_eq!(s.chairman(), None);
    assert!(s.court.contains(&0));
    assert_eq!((s.ctx.flag, s.ctx.seat), (true, 0));
    // Done removes remaining Joseph shares after any transfers in the compliance window
    s.comply(0);
    assert!(!s.court.contains(&0));
    assert_eq!(s.court, vec![1]);
}

#[test]
fn prestige_actor_sees_display_but_other_views_hide_card_and_cursor() {
    let mut s = game();
    let c = 4u8; // a blackmail card
    s.card_loc[c as usize] = CardLoc::Display;
    s.display = vec![c];
    s.phase = Phase::Prestige;
    s.decision = Decision {
        seat: Some(0),
        kind: Kind::Prestige,
        proxy: None,
    };
    s.ctx = Ctx::default();
    s.ctx.k = c as u32 + 1;
    assert_eq!(s.view(Some(0)).display, vec![c]);
    assert_eq!(s.view(Some(1)).display, vec![OPAQUE]);
    assert_eq!(s.view(Some(0)).ctx.k, c as u32 + 1);
    assert_eq!(s.view(Some(1)).ctx.k, 0);
    assert_eq!(s.view(None).ctx.k, 0);
}

#[test]
fn the_prime_ministers_ear_is_offered_at_the_end_of_prestige() {
    let mut s = game();
    let ear = data().card_ix("the_prime_ministers_ear") as u8;
    s.card_loc[ear as usize] = CardLoc::Hand(0);
    s.display.clear();
    s.phase = Phase::Prestige;
    s.pm = 0;
    s.ctx = Ctx::default();
    s.bm_family_done = false;
    s.advance();
    assert_eq!(
        (s.decision.seat, s.decision.kind),
        (Some(0), Kind::BlackmailWindow)
    );
}


fn family_share_state(players: u8, cash: u32, holder: Option<u8>) -> State {
    let mut s = State::new(Config {
        players,
        scenario: Scenario::S1710,
        seed: 3,
        ..Config::default()
    })
    .unwrap();
    s.phase = Phase::Family;
    s.ctx = Ctx::default();
    s.bm_seen.clear();
    s.bm_seen.push(Phase::Family);
    s.offices[Office::Chairman.ix()].holder = Some(0);
    s.chair_marker_seat = Some(0);
    for p in s.players.iter_mut() {
        p.marker = None;
    }
    s.players[0].cash = cash;
    s.exchange = [None; 5];
    s.card_loc = [CardLoc::Deck; LONDON_CARDS];
    if let Some(h) = holder {
        s.card_loc[data().card_ix("stock_broker")] = CardLoc::Hand(h);
    }
    s
}

#[test]
fn stock_broker_holder_seeking_shares_pays_one_pound_herself() {
    let mut s = family_share_state(3, 1, Some(0));
    s.advance();
    assert_eq!((s.decision.seat, s.decision.kind), (Some(0), Kind::FamilyPick));
    assert!(s.legal_actions().contains(&Action::Family(FamAct::Share)));
    let s = s.apply(0, &Action::Family(FamAct::Share)).unwrap();
    assert_eq!((s.decision.seat, s.decision.kind), (Some(0), Kind::FamilyBuy));
    assert!(s.legal_actions().contains(&Action::ShareSlot(4)));
    let s = s.apply(0, &Action::ShareSlot(4)).unwrap();
    assert_eq!(s.exchange[4], Some(0));
    assert_eq!(s.players[0].cash, 0);
    assert!(s.stock_broker.is_none());
}

#[test]
fn stock_broker_permission_allows_one_purchase_at_one_pound() {
    let mut s = family_share_state(3, 2, Some(1));
    s.advance();
    assert!(s.legal_actions().contains(&Action::Family(FamAct::Share)));
    let s = s.apply(0, &Action::Family(FamAct::Share)).unwrap();
    assert_eq!(
        (s.decision.seat, s.decision.kind),
        (Some(1), Kind::StockBrokerConsent)
    );
    assert_eq!(s.stock_broker.unwrap().requester, 0);
    let s = s.apply(1, &Action::Yes).unwrap();
    assert_eq!((s.decision.seat, s.decision.kind), (Some(0), Kind::FamilyBuy));
    assert!(s.legal_actions().contains(&Action::ShareSlot(4)));
    let s = s.apply(0, &Action::ShareSlot(4)).unwrap();
    assert_eq!(s.exchange[4], Some(0));
    assert_eq!(s.players[0].cash, 1);
    assert!(s.stock_broker.is_none());
}

#[test]
fn stock_broker_refusal_falls_back_to_exchange_prices() {
    let mut s = family_share_state(3, 3, Some(1));
    s.advance();
    let s = s.apply(0, &Action::Family(FamAct::Share)).unwrap();
    assert_eq!(
        (s.decision.seat, s.decision.kind),
        (Some(1), Kind::StockBrokerConsent)
    );
    let s = s.apply(1, &Action::No).unwrap();
    assert_eq!((s.decision.seat, s.decision.kind), (Some(0), Kind::FamilyBuy));
    let legal = s.legal_actions();
    assert!(!legal.contains(&Action::ShareSlot(4)), "£5 is unaffordable");
    assert!(legal.contains(&Action::ShareSlot(1)), "£3 exchange price");
    assert!(s.stock_broker_denied.contains(&0));
    let s = s.apply(0, &Action::ShareSlot(1)).unwrap();
    assert_eq!(s.exchange[1], Some(0));
    assert_eq!(s.players[0].cash, 0);
}

#[test]
fn a_repeat_share_use_nobody_can_pay_for_does_not_give_the_family_action_back() {
    // marker already on Share: two uses. Broke after the first, or refused on the second.
    for cash in [1, 2] {
        let mut s = family_share_state(3, cash, Some(1));
        s.players[0].marker = Some(FamAct::Share);
        s.advance();
        let s = s.apply(0, &Action::Family(FamAct::Share)).unwrap();
        assert_eq!(s.decision.kind, Kind::FamilyExtra);
        let s = s.apply(0, &Action::Yes).unwrap();
        let s = s.apply(1, &Action::Yes).unwrap();
        let mut s = s.apply(0, &Action::ShareSlot(4)).unwrap();
        if cash == 2 {
            assert_eq!((s.decision.seat, s.decision.kind), (Some(1), Kind::StockBrokerConsent));
            s = s.apply(1, &Action::No).unwrap();
        }
        assert_ne!(s.decision.kind, Kind::StockBrokerConsent, "nothing left to consent to");
        assert_ne!(s.decision.seat, Some(0), "the family action is spent");
        assert_eq!(s.exchange[4], Some(0));
    }
}

#[test]
fn stock_broker_refusal_without_an_affordable_slot_returns_to_family_pick() {
    let mut s = family_share_state(3, 1, Some(1));
    s.advance();
    assert!(s.legal_actions().contains(&Action::Family(FamAct::Share)));
    let s = s.apply(0, &Action::Family(FamAct::Share)).unwrap();
    assert_eq!(
        (s.decision.seat, s.decision.kind),
        (Some(1), Kind::StockBrokerConsent)
    );
    let s = s.apply(1, &Action::No).unwrap();
    assert_eq!((s.decision.seat, s.decision.kind), (Some(0), Kind::FamilyPick));
    let legal = s.legal_actions();
    assert!(!legal.contains(&Action::Family(FamAct::Share)));
    assert!(!legal.is_empty());
    assert_eq!(s.players[0].marker, None, "the family action was not consumed");
    let s = s.apply(0, &Action::Family(FamAct::Officer)).unwrap();
    assert_eq!(s.players[0].marker, Some(FamAct::Officer));
    assert_ne!(s.decision.seat, Some(0), "the action was then consumed once");
}

#[test]
fn crown_holding_stock_broker_refuses_permission() {
    let mut s = State::new(Config {
        players: 2,
        scenario: Scenario::S1710,
        seed: 3,
        ..Config::default()
    })
    .unwrap();
    while s.phase == Phase::Setup {
        let action = s.legal_actions()[0].clone();
        let seat = s.decision.seat.unwrap();
        s = s.apply(seat, &action).unwrap();
    }
    let crown = s.crown.unwrap();
    s.phase = Phase::Family;
    s.ctx = Ctx::default();
    s.bm_seen.clear();
    s.bm_seen.push(Phase::Family);
    s.offices[Office::Chairman.ix()].holder = Some(0);
    s.chair_marker_seat = Some(0);
    for p in s.players.iter_mut() {
        p.marker = None;
    }
    s.exchange = [None; 5];
    s.card_loc = [CardLoc::Deck; LONDON_CARDS];
    s.card_loc[data().card_ix("stock_broker")] = CardLoc::Hand(crown);

    // £1 is not enough without a permission-capable holder (the Crown always refuses).
    s.players[0].cash = 1;
    s.advance();
    assert_eq!((s.decision.seat, s.decision.kind), (Some(0), Kind::FamilyPick));
    assert!(!s.legal_actions().contains(&Action::Family(FamAct::Share)));

    // With £2 the normal Exchange price applies, and the Crown automatically refuses.
    s.players[0].cash = 2;
    s = s.apply(0, &Action::Family(FamAct::Share)).unwrap();
    assert_eq!((s.decision.seat, s.decision.kind), (Some(0), Kind::FamilyBuy));
    assert_eq!(s.stock_broker.unwrap().granted, Some(false));
    let legal = s.legal_actions();
    assert_eq!(legal, vec![Action::ShareSlot(0)]);
    let s = s.apply(0, &Action::ShareSlot(0)).unwrap();
    assert_eq!(s.exchange[0], Some(0));
    assert_eq!(s.players[0].cash, 0);
}

#[test]
fn stock_broker_permission_is_off_v15() {
    let mut s = family_share_state(3, 3, Some(1));
    s.config.version = Some(15);
    s.advance();
    assert!(s.legal_actions().contains(&Action::Family(FamAct::Share)));
    let s = s.apply(0, &Action::Family(FamAct::Share)).unwrap();
    assert_eq!(
        (s.decision.seat, s.decision.kind),
        (Some(0), Kind::FamilyBuy),
        "v15 never asks the Stock Broker holder"
    );
    let legal = s.legal_actions();
    assert_eq!(
        legal,
        vec![Action::ShareSlot(0), Action::ShareSlot(1), Action::ShareSlot(2)]
    );
    let s = s.apply(0, &Action::ShareSlot(1)).unwrap();
    assert_eq!(s.players[0].cash, 0, "normal £3 Exchange price");
    assert!(s.exchange[1].is_some());
    assert!(s.stock_broker.is_none());

    let mut poor = family_share_state(3, 1, Some(1));
    poor.config.version = Some(15);
    poor.advance();
    assert!(!poor.legal_actions().contains(&Action::Family(FamAct::Share)));
}

#[test]
fn war_against_france_officers_exclude_commanders() {
    // Rulebook p.451: Commanders are not officers. War Against France removes 3 officers/regiments.
    let mut s = game();
    for a in s.armies.iter_mut() {
        a.officers.clear();
        a.regiments = 0;
        a.exhausted_regiments = 0;
        a.commander = None;
    }
    s.armies[0].commander = Some(0);
    assert!(s.legal_war_pieces().is_empty(), "a Commander alone is not a loss choice");
    s.armies[0].officers.push((1, false));
    s.armies[0].commander = Some(2);
    let legal = s.legal_war_pieces();
    assert_eq!(
        legal,
        vec![Action::Appoint { army: 0, seat: 1 }],
        "officers are offered, Commanders are not"
    );
    s.armies[0].regiments = 1;
    let legal = s.legal_war_pieces();
    assert!(legal.contains(&Action::Army(0)));
    assert!(!legal.contains(&Action::Appoint { army: 0, seat: 2 }));
    s.do_war_pieces(Action::Appoint { army: 0, seat: 1 });
    assert_eq!(s.armies[0].commander, Some(2), "the Commander stays");
}

#[test]
fn version_11_saves_keep_the_shipping_deploy_and_merger_rules_they_were_played_under() {
    let at = |version| {
        let mut s = State::new(Config {
            players: 3,
            scenario: Scenario::S1813,
            seed: 1,
            ..Config::default()
        })
        .unwrap();
        s.config.version = Some(version);
        s
    };
    for (version, legacy) in [(11, true), (18, false)] {
        // a player's unfitted ship blocks buying Company ships
        let mut s = at(version);
        s.treasury[2] = 20;
        s.sy_owner[0] = Some(0);
        s.ships[0].loc = ShipLoc::Yard;
        assert!(!s.legal_shipping().iter().any(|a| matches!(a, Action::BuyCompanyShip(_))));
        // stopping a Deploy leaves its counters, which later decisions of old saves depend on
        let mut s = at(version);
        s.stack.push((Phase::Operation, Ctx::default()));
        s.ctx.i = 4; // the first Presidency
        s.ctx.cur = 2;
        s.do_deploy_exhaust(Action::Done);
        assert_eq!(s.ctx.cur, if legacy { 2 } else { 0 });
        // a merger nobody else had to consent to could be proposed again
        let mut s = at(version);
        s.decide(0, Kind::FirmsAct);
        let firm = Firm {
            shares: vec![0],
            value: 1,
            london: 0,
            india: 0,
            ships: vec![],
            dividend: None,
            strategy: None,
            initiative: None,
            has_traded: false,
        };
        s.firms = vec![Some(firm.clone()), Some(firm), None];
        s.do_firms_act(Action::Merge { with: 1 });
        assert_eq!(s.ctx.tried.is_empty(), legacy);
    }
}

/// Who `s` waits for, and with which question.
fn asked(s: &State) -> (Option<u8>, Kind) {
    (s.decision.seat, s.decision.kind)
}

#[test]
fn a_prize_box_choice_does_not_swallow_the_next_purchase() {
    let mut s = game();
    s.prizes = Default::default();
    s.prizes[1] = vec![0];
    s.prizes[3] = vec![0];
    s.prison = vec![0; (FAMILY - s.pieces_out(0)) as usize];
    s.pending_take = vec![(0, 1)];
    s.phase = Phase::Family;
    s.bm_seen.push(Phase::Family);
    s.ctx = Ctx::default();
    s.ctx.i = s.family_order().iter().position(|&seat| seat == 0).unwrap();
    s.ctx.j = 1;
    s.ctx.n = 1; // a second writer is still to be bought
    s.ctx.cards = vec![0];
    s.ctx.a = Some(Action::Family(FamAct::Writer));
    s.advance();
    assert_eq!(asked(&s), (Some(0), Kind::TakePiece));
    let s = s.apply(0, &Action::FromPrize(1)).unwrap();
    assert_eq!(asked(&s), (Some(0), Kind::FamilyBuy));
}

#[test]
fn a_position_with_nothing_to_do_yet_keeps_its_turn() {
    // rulebook: "The Trade action can be taken anytime during a Presidency's operations"
    let mut s = game();
    s.regions[BOMBAY as usize].ctrl = Some(0);
    s.offices[Office::Governor(BOMBAY).ix()].holder = Some(2);
    s.offices[Office::President(0).ix()].holder = Some(1);
    s.treasury[Office::President(0).ix()] = 0; // no trade until the Governor brings in a Tax
    s.ctx = Ctx::default();
    s.ctx.j = 1;
    s.ctx.pos = vec![1000, BOMBAY as u32];
    assert!(s.op_presidency(0));
    assert_eq!(asked(&s), (Some(2), Kind::Administer));
    assert_eq!(s.ctx.pos, vec![1000]);
}

#[test]
fn a_deploy_given_up_before_the_roll_readies_its_pieces() {
    let mut s = game();
    s.phase = Phase::Operation;
    s.ctx = Ctx::default();
    s.ctx.i = 4;
    s.armies[0].officers = vec![(1, false)];
    s.armies[0].regiments = 1;
    s.do_deploy_target(Action::Region(BOMBAY));
    s.do_deploy_exhaust(Action::Exhaust(Unit::Officer(1)));
    s.do_deploy_exhaust(Action::Exhaust(Unit::Regiment));
    assert_eq!(s.ready_units(0), vec![]);
    s.do_deploy_exhaust(Action::Done);
    assert_eq!(s.ready_units(0).len(), 2);
    assert_eq!(s.ctx.j, 22, "the Commander may pick another region");
}

#[test]
fn the_last_two_pounds_of_shipping_are_optional() {
    // rulebook: "spend funds in your treasury until it has at most £2 remaining"
    let mut s = game();
    s.offices[Office::Shipping.ix()].holder = Some(1);
    s.decide(1, Kind::Shipping);
    s.treasury[Office::Shipping.ix()] = 3;
    assert!(!s.legal_shipping().contains(&Action::Done));
    s.treasury[Office::Shipping.ix()] = 2;
    assert!(s.legal_shipping().contains(&Action::Done));
    assert!(s.op_shipping(), "a lease costs £2: the Manager is asked");
}

#[test]
fn a_debt_vote_ends_with_the_majority() {
    let mut s = game();
    s.offices[Office::Chairman.ix()].holder = Some(0);
    s.court = vec![0, 0, 1, 2, 3]; // the Chairman's own 3 shares of 6 are no majority yet
    s.ctx = Ctx::default();
    s.decide(0, Kind::DebtConsent);
    s.do_debt_consent(Action::Yes);
    assert_eq!(s.ctx.list, vec![1, 2, 3]);
    s.do_debt_consent(Action::Yes);
    assert!(s.ctx.list.is_empty(), "4 of 6 agree: nobody else is asked");
}

#[test]
fn a_takeover_is_settled_by_the_majority_and_a_refusal_is_no_pass() {
    let mut s = game();
    s.deregulated = true;
    s.firms = vec![Some(firm(vec![0, 1, 1, 2, 3], None)), None, None, None];
    s.pm = 1;
    s.phase = Phase::Firms;
    s.bm_seen.push(Phase::Firms);
    s.ctx = Ctx::default();
    s.decide(1, Kind::FirmsAct);
    s.do_firms_act(Action::Takeover { manager: 0 });
    s.advance();
    assert_eq!(asked(&s), (Some(0), Kind::FirmConsent));
    let agreed = s.apply(0, &Action::Yes).unwrap();
    assert!(agreed.manager_of(1).is_some(), "3 of 5 shares agree");
    let mut refused = s;
    for seat in [0, 2, 3] {
        refused = refused.apply(seat, &Action::No).unwrap();
    }
    assert!(refused.manager_of(1).is_none());
    assert_eq!((asked(&refused), refused.ctx.k), ((Some(1), Kind::FirmsAct), 0));
}

#[test]
fn an_automatic_defence_exhausts_no_more_than_it_needs() {
    // rulebook "Mounting Defense": exhaust pieces "equal to the strength"
    let mut s = game();
    let ally = (0..7)
        .find(|&i| s.ally_army(i) == 0 && data().allies[i].strength == 2)
        .unwrap();
    s.regions[BOMBAY as usize].ctrl = Some(0);
    s.ally_active[ally] = 1;
    s.armies[0].regiments = 1;
    s.armies[0].exhausted_regiments = 0;
    s.armies[0].officers.clear();
    let attack = crate::events::Atk {
        region: BOMBAY,
        strength: 2, // the regiment alone is too weak, the ally alone is enough
        attacker: None,
        tower: None,
    };
    assert!(!s.attack_company(attack, &mut [false; REGIONS]));
    assert_eq!((s.ally_active[ally], s.armies[0].regiments), (2, 1));
}

#[test]
fn the_elephant_leaves_a_region_freed_by_a_secondary_rebellion() {
    // rulebook "Elephant Redirect": it stays fully within a region only while the Company controls it
    let mut s = game();
    s.regions[BOMBAY as usize].ctrl = Some(0);
    s.regions[MADRAS as usize].ctrl = Some(1);
    s.regions[MADRAS as usize].unrest = 9;
    s.elephant = Elephant { tail: MADRAS, head: None };
    s.foreign_in(vec![BOMBAY], Some(0), &mut [false; REGIONS]);
    assert!(s.regions[MADRAS as usize].ctrl.is_none());
    assert!(s.elephant.head.is_some());
}
