# JCS compared with jc2e.larnth.dev

Playtest started 2026-12-30: one 3-player 1710 game on each site, all three seats
driven by script. The rulebook (`JCS/rulebook.md` and the PDF) decides any
disagreement, not the other site. Dice and cards differ between the games, so this
compares how situations are handled, not move by move.

Status: **playtest finished**. Larnth: two full games (1710; 1758 with a card draft,
Deregulation, firms and a Governor), ending in Company failure in rounds 3 and 4. Ours:
1710 (failed in turn 3), 1758 (turn 5), and 1813 twice (turns 5 and 7, with China and
firms), plus a further 1758 game left unfinished in turn 5. Moves were near-random, so
the early failures say nothing about balance. Tags: `seen` = observed in play, `code` = read in our source,
`check` = suspected, not yet confirmed.

## Rules

| # | Topic | Finding | Status |
|---|---|---|---|
| R1 | Local alliances | Same. The President approves when they are not the Commander (`presidency.rs::do_ally_buy`). | code, no change |
| R2 | Company debt | Same limits: three free advances, then a majority of Company shares for each further one. | seen, no change |
| R3 | Trade dice text | Our rule is right but the spend prompt is wrong: "Each declared region costs £1". Only regions *outside* the home region cost a die. `labels.js`, `tradeSpend`; the declare prompt has it right. | code, fixed |
| R4 | Royal Protection, loans, Expectations | Same: discarding cancels loans and expenses, and Standing still drops when the Balance is below Expectations. | seen + code, no change |
| R5 | Hiring and nepotism | Same candidate pools; consent is needed from other candidates (`rulebook.md:392`). | seen, no change |
| R6 | Office wording | "Hire the Military Affairs" reads wrong; larnth says "Appoint to Military Affairs". | seen, fixed |
| R7 | Final scoring | Same structure and the same turn-3 power awards (+3 / +1). | seen, no change |
| R8 | Firm actions | Same costs and consents: buyback £3, or £2 when fatigued, paid to the Shipping treasury; takeover and merger consent; coalitions in the vote. | seen + code, no change |
| R9 | Order of firm investments | The rulebook has no set order. Larnth lets everyone propose at the same time and ends when all press "finished"; ours (rules v20) plans in simultaneous sealed rounds until a round is empty; clashes go to the manager or the Prime Minister. Older games still go player by player. | changed |

No engine rule error of ours is confirmed so far.

## Where larnth is nicer

Ordered by how much I expect each to improve our game.

1. **Blackmail pauses are opt-in.** Ours stops a holder at every phase in which a card
   is playable. One Envoy to the Mughals caused 7 "Play a blackmail card?" stops in
   turn 1 before Operations started, and more in Bonuses, Revenue and Events (`seen`).
   Larnth has "Request card pause": the holder queues a pause, for example "After the
   next Trade or Deploy roll", and play stops only then.
   The roll shows as "Provisional failure" while the pause is open, and the other
   players see only "Waiting for a secret blackmail decision", with no name.
   Any change here must keep the holder able to play in every legal window.
   Done: see "card pauses" in `JCS_ASYNC_REQUESTS.md`.
2. **Two-sided deals.** One offer can hold cash, shares, enterprises and promise cards
   from both families plus a private non-binding note. The other player accepts,
   declines or counteroffers; everything moves at once, with an "Exchange complete"
   receipt. Ours has the same assets and promise cards, but one item in one direction
   per request, with no counteroffer or note. Offer, counteroffer, decline and withdraw all
   work (`seen`), but a refusal and a withdrawal both read "Deal cancelled.", so do not
   copy that wording. This is the limitation already listed in
   `JCS_RULEBOOK_REVIEW.md`.
3. **Chairman allocation on one screen.** Every office treasury with -/+, a running
   "£ to allocate", then one confirm. Done: `AllocationForm.vue`.
4. **Odds before a roll.** Success, failure and catastrophe percentages for the chosen
   spend. Done: `Odds.vue`.
5. **Context on the decision itself.** "Office brief", "Presidency trade outlook",
   "treasury after approval", and why a button is disabled ("Every target's defense
   cancels the army's only die").
6. **Debt choices say who must agree.** Larger loans read "your shares approve" when the
   Chairman controls the majority. Done: `labels.js::debtNote`.
7. **Automatic handoff notice.** An office with nothing left to do finishes by itself and
   says so.
8. **Family desk.** A movable panel with a menu for family, cards and deals, Company,
   London Season, holdings and army roster. It also has a playback speed setting.
9. **History grouped by round, phase and office**, with search, "Recent"/"All actions", and
   a "Replay turn" button that replays that turn on the live board. Done by
   turn and phase, with search and "Replay this turn" (`HistoryPanel.vue`).
10. **Phase track across the top.** Finished phases are ticked, and each office shows its
    holder's portrait, treasury and fatigue. "Choose on board" tucks the desk away so the
    player can click the map, then the desk returns.
11. **Voting table.** For, Against and "Votes left" (cash plus face-up holdings) per
    family, the law's "If passed / If failed" effects beside the ballot, and one ballot
    for stance, cash and enterprises. Done: `VoteForm.vue`.
12. **Consequences on emergency loans.** "Keep Royal Protection: 1 emergency loan, Debt 1,
    Standing above £6", and in round 2 "Debt 3, Company fails". Done, also for a firm's
    emergency: `Consequences.vue`, computed by `outlook.rs`.
13. **Family action hints.** The repeatable action is tagged "Last action, up to twice",
    and unaffordable ones say "Not enough cash".
14. **Scorecard detail.** The failure card is named ("The British Despots of India!") and
    each player's power is broken down by shipyards, luxuries, laws, blackmail and Prime
    Minister. Done: `GameOverPanel.vue`, from `scoring.rs::power_parts`.
15. **Joining.** Players choose their own family when they take a seat, and joining marks
    them ready. The table form offers "One sitting" or "Over several days" (no timers,
    turn reminders only), a random deal or a starting card draft, and an optional
    password.
16. **Phone layout.** At 390 px larnth fits the board to the width and opens the desk as a
    full-width sheet with large buttons. Ours sets `width=1440` in `showJCSgame.html:10`,
    so a phone shows the whole desktop page shrunk to about a quarter size.
17. **Private chat.** One tab for the whole table and one per opponent, which suits a
    negotiation game (`seen`; no messages were sent).

## Their Crown (solo) mode

One larnth solo game next to ours. Taken over: solo and 2 players on the create page with a difficulty and a setup
card draft, words on the setup cards, prices and a reason on the family actions, cash, cubes and Company state
beside the question, prices on favor targets, and a Results strip for what the Crown and each phase did. Not taken over:

- **A stop before the Crown acts.** Larnth waits on "Let the Crown act" and names the coming step with every
  favor as a sentence. Ours stops only when a favor can be bought.
- **Unavailable favors with the reason** in the list of anytime favors. Ours lists only what is possible.
- **The Crown's reason in History** (climate, AI card, family chart row) beside its choice.
- **The printed Crown board** as a fold-out picture.
- **The Crown's next step in advance**: the price, dice and favors to come, and the sum behind its policy move.
- **Why the Crown passed**, for example that it cannot roll the dice it wants.
- **Forced favors and their cube cost** announced before they apply. Ours names them in Results afterwards.
- **Events in India one at a time**, with the strengths compared and a replay on the board.

## Where ours is nicer

- Undo steps back through every choice before End turn, plus Reset turn. Larnth confirms
  each action first and shows an Undo after a family action (`seen`; its limits are not
  tested yet).
- An ask is settled by the recipient's single click. On larnth the sender must also
  accept their own offer after sending it.
- Fewer clicks for bookkeeping. Larnth needs "Choose next position" and then "Start
  Commander" inside a Presidency, and "Prepare outcome" and then "Apply result" after the
  Deregulation vote; ours takes one click or none.
- Most choices are made on the board and player cards rather than in forms.
- Firm decisions stay in the game view. On larnth they are on a separate plain page
  ("Firm and Deregulation decisions"), away from the board and the desk.

## Our issues found on the way

- **Blackmail stops reveal the secret card.** Facedown blackmail is the only hidden
  information in the game (`rulebook.md:159`). Every player's header shows
  "user2: Play a blackmail card?" and each pass adds a public "user2 chose: Done" row
  (`seen`). `blackmail.rs::BmWindow::cards` stops play in the Envoy window only for Envoy
  to the Mughals, so a stop in Family, Hiring or Operation tells everyone exactly which
  card user2 holds; the Revenue window likewise means Company Fraud (`code`). Opt-in
  pauses (item 1 above) would fix this as well as the extra stops. Done, except for the
  Hiring Preference question, which still names its seat.
- **Lost draft.** `App.vue::applyPosition` discards the active player's uncommitted
  choices whenever the position changes. Reproduced (`seen`): user3 had chosen "Take a
  writer" but not ended the turn, user1 gave user3 £1, and user3 was put back to "Pick a
  family action" with no message. Larnth keeps unsubmitted choices, says so in its help,
  and shows "The table changed" before the player submits.
- **Refused debt can be asked again.** After a refusal the Chairman was offered the same
  extra debt step again, with no limit seen. Allowed by the rules, but it can nag (`seen`).
- **Raw parser error shown to players (fixed).** `protocol.js` called `response.json()` before
  it checked the status, so a server error that returned an HTML page showed
  "Unexpected token '<', "<!DOCTYPE "... is not valid JSON" in the prompt. The friendly
  "The server could not complete the request." was never reached in that case (`seen`:
  a 500 from the local database being locked; `code`).
- **No way to show a blackmail card.** `rulebook.md:224` says a player may let others
  peek at their facedown blackmail cards. Ours can trade the card but not show it: no
  such action exists in the engine or the client (`code`). Larnth: `check`. Done: "Show to…".

## Not covered

- Playing or cancelling a blackmail card on larnth (its pause was used, no card played).
  On ours, Company Fraud and Scandal in India were chosen; their results were not
  checked against the card text.
- Calling in a promise card, and accepting a deal that contains one.
- Spectating, larnth's history on a finished game, 1813 and China on larnth.
- Final scores were compared by structure, not recomputed.
