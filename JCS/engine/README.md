# jcs-engine

Rust rules engine for John Company, 2nd edition (1-6 players; 1 solo against the Crown). Same shape as `PPF/engine`:
`State::new(config)`, `legal_actions()`, `apply(seat, &action)` (returns a new state or an error,
never mutates; only the deciding seat, or the `from` of a transfer, may act), `view(seat)` (hides the
RNG seed, deck orders and facedown blackmail: others' hands show as `bm_counts`, a facedown display
card is `OPAQUE + slot` and `apply` accepts that id), optional `wasm` feature. Every Python view also
carries `publicOptions`: the deciding seat's legal actions redacted for read-only off-turn target
highlighting (facedown display cards as `OPAQUE + slot`, no setup-draft cards, nothing during a
blackmail pause, whose seat is hidden too); `options` stays deciding-seat only. The wasm API is
stateless over views: `legalActions(viewJson)`, `legalTransfers(viewJson, seat)`; the server applies
actions to the full state. Seeded splitmix64 RNG; the engine rolls dice and shuffles.

Django uses the `python` feature (`build_native.sh` → `JCS/jcs_engine.so`; `src/python.rs`), the same
`run`/`batch`/`history`/`replay` API as PPF: a saved game is its config plus a `[seat, action]` log.
The config keeps the `RULES_VERSION` the game started with. Games from before it was kept have none:
their saved moves, rewound ones included, replay with Madras and China skipped; the fixed order applies after them.
For pre-version-12 saves, the adapter records `legacyRulesBefore` and
`legacyRulesTimelineBefore`: only that historical prefix may replay the old share-transfer
or merger rules when needed. Later moves use the corrected rules, and appending moves never
extends the boundary. Rewind derives the surviving historical prefix from the original
timeline boundary. A legacy merger already awaiting post-merger share returns may finish
those pending choices. Historical outcomes are preserved rather than rewritten.
Version 16 gates the optional dividend chain, Stock Broker permission, the broader
any-time blackmail phase windows and multi-firm mergers; older saves keep their v15 rules.
Version 17 adds solo mode (one human against the Crown, Crown seat 1), the 3-6 player setup
draft variant (`Config.setupDraft`, `new_state(..., setup_draft=True)`), and the solo Crown
favors and scoring below; older saves keep their previous rules.
Version 18 gates the remaining Crown Handbook fixes: 0-cube gains are not offered, Governorship
formation order, connected trade-route valuation and look-ahead declarations, the extra-action
chart swap, £2 retirement ranking, automatic `crownDecision` history notes, Tax Collectors'
proposed-policy window tax clearing on failure, emergency-investment value timing, emergency
merger dividend timing and DebtConsent share polling. Older saves keep their previous rules.
Version 19 makes Crown order placement follow its highest-value complete route and gives the
Player Button holder the Crown Commander's Crisis exhaustion choices on the army's pieces.
Older saves keep their previous placement and defence behavior.
Version 21 gates these fixes; older saves keep their previous rules:
- Deploy: a region's neighbours are targets only while the Company controls that region, the home region
  included. At the start of 1710 each Commander can therefore reach only the home region.
- A Presidency position that can do nothing yet keeps its turn: a Governor's Tax may pay for a Trade.
- A Deploy given up before the roll readies its pieces, and the Commander may pick another region.
- Chairman elections, Debt votes and takeovers end as soon as a majority agrees.
- A player's refused firm proposal is no pass, and a prize box named in a sealed firm plan is used.
- Two firm plans that block each other are ruled on once per pair of steps.
- The Manager of Shipping may spend or keep the last £2.
- A defence without a choice exhausts no more than it needs, and the Elephant marches on when a secondary
  Rebellion frees the region it stands in.
From version 22, after a refused emergency merger everyone may invest again, and the firm may ask each
other partner once. Older saves dissolve the firm at the first refusal.
`batch` also passes for every seat asked about blackmail without an armed pause (its `pauses` argument)
and returns those answers in `entries`; `history`/`replay` fold them into the row before
(`docs/JCS_ASYNC_REQUESTS.md`). `src/python.rs` tests need `cargo test --features python --lib`.
A batch ends at a die roll, shuffle or draw (the RNG moved), a handoff, or the end of the game.

Scenarios: 1710, 1758, 1813, Long 1710. Binding transfers are explicit actions any seat may take.

## Status

All phases are implemented: setup, London Season, Family, Firms, Hiring, Company Operation,
Bonuses, Revenue, Events in India, Parliament (laws, dilemmas, policy dial, voting,
opposition, Deregulation vote), Upkeep, Final Scoring (power award, Court and workshops,
final retirement or failure card, tie-breaks), binding transfers and blackmail windows.

Cards and gaps:
- Blackmail: the Mercantile Connection applies to a President's Trade check and a firm's strategy roll;
  the Diplomatic Connection to a Deploy check. From v16, The Prime Minister's Ear is offered before
  Family and the Envoy to the Mughals before Events in every applicable phase (including London
  Attrition, New Shares, Firms, Firm Strategy, Hiring, Operation, Bonuses and Revenue); the scandals
  are offered after Revenue in Events, Parliament and Upkeep as well as when taken from the display
  and at the end of Revenue. Windows stay once per phase (`bm_seen`), and declining in one phase
  still offers the card later in the turn. Older saves keep the narrower v15 gates.
- Promise cards: "consent to nepotism" (`HirePromise`), "take 2 pounds or less" (`CallPromise`, any
  time, any seat) and "vote with my enterprises" (against only, spent after the vote) are wired.
  "Take my London card" is asked of its holder at the guarantor's slot in the last London step
  (the holder's view shows the display blackmail faces); "vote with my enterprises" must be used
  before any vote is cast; "take my officeholder's bonus" claims the cash the guarantor's office
  just earned (President order bonus, Governor Administer, Governor General, China), never loot.
  Coalition votes: against only, for a seat that has not voted for (it is then locked to against), and it must consent.
- Mergers: firm managers can merge any number of firms (`MergeMany` for two or more other firms,
  while `Merge` remains for pairwise proposals and replay). The highest-value firm is primary; a tie
  asks the proposer to choose among all tied highest-value firms (`MergePrimary`). The proposer plans
  all excess-share returns across the combined firms (`MergeDrop`, total over ten) before every other
  shareholder and every partner manager consents (a partner manager is asked even with no shares;
  the proposer consents by proposing); the full plan is visible in the consent decision. Refusal or
  cancellation leaves all firms untouched. Consolidation moves every secondary firm's treasury,
  ships and shares into the primary and flips the secondary firms back. In an emergency merger, only
  one other firm merges and the same agreement precedes payments: the partner pays its own expenses
  first, then the failing firm's outstanding expenses, before the firms consolidate.
- Firm dividends (v16): the manager chooses `Dividend` or `Done`; each distinct shareholder is then
  asked in ascending seat order how many shares to forgo (`FirmDividendForgo`, `Amount(n)` = shares
  forgone); every distinct shareholder is asked, even when there is only one, because the manager
  may also want to forgo their own shares. A non-manager shareholder forgoing anything needs the manager's consent
  (`FirmDividendConsent`, Yes/No); the manager's own forgoing needs no separate consent. The firm
  pays only actual shares paid plus £1 manager per dividend, and the dividend cube records that
  actual cash. A forgo that would leave even the normal dividend unaffordable is not legal; when the
  manager refuses and the normal dividend cannot be afforded, only Yes is legal. Older saves keep
  the v15 full-dividend action without prompts.
- Stock Broker (v16): when a seat without the card seeks shares and another (non-Crown) seat holds
  it, the holder is asked (`StockBrokerConsent`, Yes/No) for that one purchase. Yes makes every
  Exchange space cost £1 for the purchase; No uses the normal Exchange prices. The Share family
  action is offered if a slot is affordable normally or at £1 with a permission-capable holder; if
  permission is refused and no slot is affordable at normal prices, the game returns to `FamilyPick`
  without consuming the family action (and restores the opportunity marker). A refusal also stops
  re-asking that holder this turn. The Crown always refuses permissions (`crown_policy.rs`). Older
  saves keep the v15 rule where only the holder uses the card's £1 price.
  Views expose the pending decisions as `dividend` (`manager`, `holders`, `forgo` as `[seat, count]`
  pairs, `consent`) and `stock_broker` (`requester`, `holder`, `granted`).
- Firm strategy privacy: other managers' bids stay sealed until every manager commits, and their
  strategy cards stay hidden until the associated Presidency reveals them. Non-owner strategy action
  rows remain generic; live views, history and replay preserve the public information at each step.
- Solo games (`Config.players == 1`, v17) add the Crown as seat 1 (36 family pieces, no
  opportunity marker, Player Button always with the soloist, AI deck and climate). Cubes are 6/6
  on Easy/Normal and 2/10 on Hard/Expert. Expert gives the Crown 3 unused setup extras. With
  `setupDraft` false the setup cards are dealt randomly (4 to the soloist, 8 to the Crown); with
  `setupDraft` true the soloist drafts 4 rounds of 3 cards, keeping 1 and giving 2 to the Crown
  (`Action::Card(c)` names the kept card in solo, while in 2-player it still names the card given
  to the Crown). In solo the Crown takes two chart family actions per turn before its
  extra-action law, and its free writer enlistment still comes first. Solo-only favors: Deny the
  Crown's investment (cost = firm value in cubes; an investment not denied cannot be refused), +2
  for consenting to the Crown's nepotism, and the Upkeep `+1` for writers in a
  Crown Presidency with none returning from an order in that Presidency. Solo nepotism consent:
  the soloist must say Yes to the Crown hiring its own family when the Crown has 2 or more
  promise cubes. Final Scoring in solo awards only first place in the Power Award (a tie for most
  gives no power award) and, when the Company failed, adjusts seat 0 by the handbook table (1710
  1-8: -5..0; 1758 3-7: -5..-1; 1813 5-8: -4..-1), logged as `score_log` kind `soloFailure`.
  The winner is still the highest VP (the Crown can win solo). Solo games are not 2-player games:
  2P-only favors (support when the Crown lacks a majority, hostile takeover consent for the
  Button holder, both-candidates nepotism) are not offered.
- 3-6 player setup draft (`Config.setupDraft`, v17): the normal setup cards (including the 5/6
  player extras) are dealt into private hands; each player in clockwise seat order from seat 0
  picks one card, and after every full round the remaining hands pass to the player on their left
  (clockwise in the ring) until no cards remain. Views expose `draft.hands` (each seat's remaining
  hand, 255 for other viewers), `draft.drawn` (the current picker's hand, 255 for others),
  `draft.pool` (255) and `draft.dealt` (cards kept so far, other seats 255); the deciding seat's
  `options` are `{card: id}` from that hand and `publicOptions` stays empty for `SetupDraft`.
- 2-player games add the Crown as seat 2 (setup draft, cubes, Player Button, AI deck, climate). The Crown
  decides by the Crown Handbook (`crown_policy.rs`); tied options, and decisions the handbook has no rule for,
  go to the Player Button holder (`Decision.proxy`, limited to `crown_tie`). Handbook sections done: London
  Season, Family, Firms, Hiring, Chairman, Director of Trade, Governor General, Manager of Shipping,
  Military Affairs, Presidency operations (Governors, Commanders, Presidents), Superintendent of China,
  Revenue, Parliament (Voting Plan, Prime Minister, Climate Shift), the Vote to Deregulate, Royal
  Privilege, Upkeep. Players trade promise cubes and the Player Button, and make the favors on the Crown's
  family board. The engine makes the handbook's automatic favors (`Favor` in `crown.rs`), and offers the
  favors players buy (`PaidFavor`). Solo play and the 3-6 player setup draft variant are implemented
  in v17 (see above).

Tests (`cargo test`): rulebook worked examples (Region Loss, Mysore Invades, Dividing Loot,
Firm Expenses and Dividends), power award ties, Upkeep, policy dial, voting, transfers,
blackmail (including v16 phase coverage and legacy v15 gates), optional dividends with consent/
refusal/legacy replay, Stock Broker permissions and refusal fallback, multi-firm mergers with tied
primary and share-return plans, War Against France excluding Commanders, publicOptions redaction,
plus random playouts for all scenarios, 2-6 players and solo, setup draft privacy and determinism,
and solo scoring/favors that check component limits,
illegal-action immutability and determinism. Focused regressions also cover sealed strategies through
history/replay, mature and immature share gifts, firm-share gifts, pre-consent merger return plans,
and bounded legacy replay. See [the review](../../docs/JCS_RULEBOOK_REVIEW.md) and
[async requests](../../docs/JCS_ASYNC_REQUESTS.md) for behavior and remaining limitations.

The game screen uses the underlying law card, army, office, sea or dial for Crown favors.
Spending stays at the office; follow-up choices and cube prices use local popovers.
Latest automatic actions and dice checks open from Results beside Give / ask… without
resizing the board. Solo Rewind runs directly from the menu and retains the private-reveal boundary.
Solo resignation awards the Crown the win in live views, history and replay. BG Stats
exports human seats only; the Crown remains in the on-screen standings.

## Rule interpretations

- **Company ships.** They may be bought when no *bought* shipyard still holds its ship: rulebook setup and "Purchase
  Shipyard" put a ship on its shipyard only when a family takes it. v13 to v19 counted unbought shipyards too.
- Crown (2 players): the Player Button passes after every answer given for the Crown, not only after a
  choice between players, but not after a decision a player bought. An empty AI deck reshuffles every card
  except the faceup one. "Fitted Ships" counts ships out of the Shipyard. Expert gives the Crown 3 unused
  setup extras before the draft (shortcut).
  The Crown's £2 retirement "earns a card" in v18 when, ranking the Crown among seats already retired
  this season (cash spent, windows, Prime Minister order) with the projected £2 retirement cost, it
  would be within the number of display cards; seats that will retire later are unknown and not
  counted. Older saves keep the seat-count shortcut. In v18, when the Crown takes the
  latest passed extra action from its chart, it counts as the extra action, on top of the chart
  actions (2P one becomes two, solo two becomes three); otherwise that action follows the chart. The Crown backs itself
  in a Chairman election; with no viable chart action, the Button holder picks.
  The Crown ignores spouse text (it keeps their VP and discounts) and has no opportunity marker. In the
  firms round its turn is skipped, without counting as a pass, until every player has passed in a row;
  then it acts, wherever it sits in the order.
  The Crown Chairman flips the AI deck before acting, any other Chairman after acting. The Crown allocates
  its budget, makes its Director of Trade and Military Affairs transfers, and fits, buys and leases ships
  directly, with no decisions to answer. A transfer leaves the best place with a piece to move, and goes to
  the place its list prints or not at all; "most" needs at least one.
  Where the Crown's equally ranked options pick out both players (a family member to hire, a writer
  to place, a writer, officer or ship to transfer, a ship to fit, an officer to exhaust, a firm to invest
  in, a ship or officer to lose to the War Against France, an office or Army for Board of Control or
  Military Oversight), it selects the Button holder's, and the Button passes (rulebook "Player Button"), so
  a run of such choices alternates; the holder picks among their own. A "majority of pieces" in an Army
  counts officers and the Commander, not regiments. The Crown places all the ships of one Shipping turn in
  the same sea zone, unless players pay for another. In v18 Crown Presidents run Governors in
  governorship formation order (earliest first; setup scenario-controlled regions use setup order and
  Deploy appends newly formed ones; legacy v17 keeps region order). A Crown President values a trade
  route in v18 as the best connected set of open/empty orders from the home port within its ships
  (half value for firm-filled orders), and declares regions with look-ahead over all subsets of the
  declarable regions (at most 8) that remain affordable, preferring the highest route value, fewer
  declared regions, then AI-card region priority; legacy v17 keeps the unconnected, greedy
  shortcut. From v19, each placed writer follows the best complete continuation within the remaining
  trade successes; v18 retains greedy order placement. Among equally good orders, "most southerly"
  still compares orders within a region only. A Crown Governor's Tax goes to its Presidency when the Crown is President there,
  otherwise to the Company Balance. Bull, stag and lion Crown Commanders roll one Deploy a turn; bear and
  peacock keep deploying while they can roll the required dice, and pick the region again after a failed
  roll. The Crown exhausts a Local Alliance stronger than the dice it still needs only when its other pieces
  are too few. A bear or peacock Crown President consents to a player's Local Alliance for free.
  The Crown votes without a decision. On a law it votes first, everything at once (its treasury votes are
  free and need no cash), and players may still play vote promises after it. On Deregulation it votes last
  in every round and spends at most once. From v15, a Crown Prime Minister's "keep voting" choice goes
  to the Player Button holder (older saves still never call another round). Climate Shift happens in
  every 2-player game, whoever is Prime Minister. "Choose randomly" (Old Ideas, an all-Crown impeachment)
  uses the game's dice. In a Policy choice, a space's affected entities are those its target taxes or pays,
  plus windows for a window tax. In v18 "Relief Demanded for Indian Famine" votes by the Crown count those
  same affected entities including window-tax windows (and any proposed Tax Collectors extra window).
  "Presidencies with >=2 Crown Writers" counts writers in the Presidency box and on its orders in v18;
  "Seas with >=2 Ships" still counts only the three sea zones, not China (its ships count as Eastern for
  storms, expenses, events and laws, not climate). Royal Privilege covers the Crown's taxes, window taxes and upkeep from the
  Company Balance, with emergency loans (as for Company expenses) when the Balance is short. The Crown
  Governor General's lion zones and bear/peacock armies are tied: the Button holder picks.
- Empty Court: the "former Chairman" who must fill the Chairman slot is the Chairman marker holder, or the
  Prime Minister if no one has held it yet (the rules do not cover this case).
- Prize-space policy targets: none. A Power consequence moves a Power marker and prizes have none, so every
  dial space targets an enterprise type or Company shares; Window Tax is the only prize policy.
- Tenure Limits: the Chairman retires with no die roll at the start of the London Season and at Final Retirement.
- Chairman setup card gives one Chairman slot piece (no extra court share); "2 Prize" is one piece on prize slot 2.
- "Commander ... in X Presidency" on a setup card means a commander plus a writer there.
- Out of family pieces: the piece comes from the lowest-VP prize box at once; if the owner has pieces in
  several boxes they are asked (`TakePiece`) before play goes on, and the piece is moved from the box they pick.
- Letters of Introduction is a flag on `Retire`; spouse discounts apply automatically once per season.
- Upkeep: a player who cannot pay for every prize chooses which to pay or return (`UpkeepPay`).
- Military Oversight: appointing the Prime Minister's own officer needs every other officer owner's consent (no promise cards). Board of Control is offered after a Presidency for the President, its Governors and its Commander.
- Local alliances: once per turn; every alliance returns to its Army box at Upkeep.
- Sepoy Recruitment: regiments are free of expenses, and each unrest counts twice in attacks (confirmed by owner).
- A repeat family action with nothing left to buy is skipped.
- War Against France: Commanders are not officers (rulebook p.451), so its three
  officers/regiments exclude Commanders.
- Events: the event location is the region on the back of the new top tile; if the stack is empty
  the discards are reshuffled. Before each attack on the Company in Events, the acting Commander (vacant: Military Affairs, then the
  Chairman) is asked (`DefenceChoice`, a bitmask of allies) when more than one ally set would meet the
  strength, and in which order to resolve the secondary rebellions of their Presidency. From v19, a
  Crown Commander instead lets the Button holder choose which ready officers, regiments or alliances to
  exhaust (`DefenceChoice` with `Exhaust(Unit)`). Its `defence_ask` includes `army`, remaining `need`,
  legal `pieces` and the pieces already `selected` in this Crisis. The board remains the pre-tile snapshot
  until resolution. Other Commanders and legacy Crown saves automatically exhaust strength-1 units
  after the alliance choice; an attack that cannot be met exhausts everything.
  (The tile is replayed from a snapshot with the answers; outside Events, e.g. a War against France, it is automatic.)
  A region loss always closes the region's orders.
  The flag of a new empire is any flag not in use (star marks are not in the data).
  A Foreign Invasion rolls its own storm die. In a fully-formed empire the Elephant goes on the
  capital's border for the march shape (circle when none), its tail across it, head at the capital.
- Policy: the dial stops at the first space strictly after the marker that shows the law's icon
  as consequence or target. A failed law's new Prime Minister moves the policy one space either way.
  An unpaid tax item is chosen by its owner (a share: a Court share or the Chairman slot).
  The Opposition Leader marker stays until a law fails (a tie keeps the previous holder); Lady Newcome's
  holder has no vote icons, and enterprises she transfers cannot vote that turn; a scandal taken from the
  display may be played at once; Standing on the leftmost space ends the game even mid-decision.
  Votes: passes at 0 or more; the Prime Minister may oppose only the Deregulation vote;
  Rotten Boroughs are 1 vote and votes cost 2 after Masses Demand Franchise.
  Old Ideas Made New puts discards, this turn's cards and itself back into the deck after the vote.
- Final Scoring: workshops score 1 each only when the Company failed (invested ones never);
  the failure card is drawn first so Industry's Greed can cancel firm scoring;
  Debtor's Prison pieces are -1 VP each; a power tie for most gives the lower award to each tied player.
- Firms: a takeover needs the consent of holders of a majority (the proposer's own shares count);
  dissolving moves shares to the Debtor's Prison (-1 VP each), as for a firm that cannot pay.
  The manager chooses how much of the expenses come from the London treasury. A proposer may
  make a given takeover, merger or dissolution proposal once per Firms phase (this ends consent
  loops); investment and firm ship fits may repeat, each asking consent again. For a merger over
  ten shares, `MergeDrop` first builds the proposer's return plan in `merge_returns`; every other
  shareholder then consents to that exact plan before consolidation or share removal. Pending
  historical post-merger `MergeDrop` decisions retain their old completion flow.
- Transfers cannot happen once the game has ended (Final Scoring); a luxury carries its 2 VP. A transfer that
  would leave the pending decision with no options (the cash a share purchase needs, the enterprise a tax
  would take) is refused. A Chairman candidate needs a Court share when the support is counted.
  Company share gifts distinguish mature shares from shares created this turn; immaturity follows the
  share through player and Crown trades (`GiveShare` / `GiveImmatureShare`, and matching Crown
  trade variants). `GiveFirmShare { from, to, manager }` identifies the firm whose share changes
  hands. Firm shares may also be given or requested without changing
  the manager; shareholder gifts pause while that firm's merger, takeover or dissolution consent is pending.
  A player who has declared support cannot give a share away until every player has declared. The
  others vote with the shares they hold on their turn.
- Solo (v17): the Crown's seat is 1 and the soloist's Button always stays with seat 0; a Crown tie
  or free choice goes to the soloist. Solo setup's `setupDraft=false` is the rulebook's random-deal
  variant and `setupDraft=true` is the rulebook's 4-round draft (the flag selects the draft
  procedure). The family chart is read once, left to right: the second action continues after the
  first one's box (v18). The Upkeep favor is
  checked before writers return: a Crown Presidency where the soloist has a writer in its box and
  no soloist writer returning from an order of that Presidency. Solo Power Award ties get nothing;
  solo failure adjustment is logged even though the winner is still highest VP.
- Crown (2 players): nothing is transferred to or from the Crown; players deal with it only through favors.
  Those on its family board run from the Firms phase to the end of Revenue. A gain is capped by the cubes the
  Crown has left, a payment is made in full, and a prestige enterprise cannot be taken back. In v18 a
  positive-gain trade is not offered when the Crown has 0 cubes (older saves keep the 0-gain offer).
  In v18 an automatic Crown decision (Retire, Prestige, Policy, allocation and other non-trivial choices)
  is recorded in `State.log` as `{"note":"crownDecision","kind":"<camelCase Kind>","seat":<crown>,
  "action":<Action JSON or summary>}` (facedown blackmail take/discard is `"takeBlackmail"`/
  `"discardBlackmail"`; allocation uses `{"office":<index>,"amount":<pounds>}` and kind
  `"chairmanAllocate"`); it surfaces through `lastResults` (dice and notes in the order they happened) and history row `notes`. Trivial Done/Yes/No
  answers are not noted. Automatic results are noted the same way, for the client's Results strip and History:
  `cash` (per seat, with `why`), `standing`, `expenses`, `loans`, `expectations`, `attrition`, `ships`, `event`,
  `dismissed`, `elected`, `newPm`, `trade`, `noTrade`, `china`, `officerLost`, `commanderLost`,
  `returned` (lost to an unpaid tax), `unretired`, `governorIncome`, `phase` (a phase began); a roll's `by`
  names the office, army or firm that rolled. Automatic favors keep their existing `favor` note. On Easy, the
  promise card a player removes may be any card they hold, their own or the other player's; it returns to
  its guarantor, out of play. The Player Button may be given at any time: a choice its holder is answering
  for the Crown goes with it, and the Button then passes on from whoever answers.
- Crown favors made by the engine: a blue box's cubes are credited when the act happens, capped by the
  Crown's cubes; a dark red box is paid at once, with all the player has if short. A dark blue box ("always
  applies, even if you have no choice") is a credit, not a duty: a player Military Affairs or President
  still chooses freely. "If you are Chairman −1" costs a player Chairman one cube each turn, before acting.
  Allocating earns a cube for every full £3/£4/£5 a Crown office gets, the Balance's remainder included. Firm dividends count once per firm
  each Revenue phase. A Governor's Tax or Regiment favor is made once per turn per Presidency, whichever
  Governor makes it. A Deploy uses Crown officers when one is exhausted for the successful roll. The Crown is
  elected by the player with a Court majority, or by the pick of a former Chairman with at least half the
  Court. When the Crown fits a player's ship, its owner pays one cube if able. If the Crown has one cube for
  two consenting players, the Button holder gets it and passes the Button.
- Crown favors players buy: a `CrownFavor` decision just before the Crown acts at the favor's step, listing
  only what the player can fully pay and what would change something. The Button holder is asked first. The
  Button passes when its holder buys the last of a favor the other player could also have bought and had not
  passed on (cash, a card, a ship, the Chairman vote), or makes one of the Crown's decisions that the other
  could have made (a hire, an Envoy's money, an order, a transfer, an officer's Army): both are taken to want
  it. A buyer goes on until they pass, then the other player may answer. A bought choice, consent, investment
  or bribe makes the Crown answer at once; a bought hiring decision gives the player
  every legal candidate until the office is filled. In a Chairman election the Crown sells its whole vote (3
  cubes, 12 under Deregulation) when it would elect itself: with a majority, or with an equality as the
  former Chairman who picks. Otherwise each of its shares that supports the buyer costs 1 cube, and the rest
  back the Crown. Further Debt costs the climate's price for the first advance above 3, then 1 cube for each
  Crown share the majority lacks. The Crown is asked for Nepotism consent after the other player, whose
  refusal would waste the cubes. London Season's £1 for 1 cube comes right after the Crown's retirements; the
  prestige and blackmail purchases come at the end of the Prestige step. A bought investment still needs the
  Crown's Company-share majority and must not give it the firm's majority. The £3 or less for an office is
  offered before each numbered allocation step that pays something, and always before the first. Each Debt
  advance bought above the 3 free ones is put to the other shareholders; the cubes stay spent if they refuse.
  Takeover consent is sold only when the Crown's shares decide the vote. `SkipFavors` stops the offers to a
  player until the next phase (the London Season counts as one), except for consent to their own proposals.
- Crown favors in Company Operation: a player who paid for the money of one Special Envoy ends the next ones
  free. The Crown opens trade with China only as a favor. Players are asked before each of the Crown's two
  transfers; a prevented one uses up its step of the Director of Trade's priority list. Only a player's
  Director of Trade transfer is barred from undoing an earlier one; the Crown never undoes an Army transfer.
  Bought Govern dice last the Governor General's whole turn, and a bought result applies to every region. "Fit
  a specific ship" is for the buyer's own ship, before any other. The Crown sends one ship to each zone
  bought, in the order it fits, buys and leases them. The £2 left unspent limits only leasing.
- Crown favors from Presidency Operations to Parliament: a change in the order of operations picks the
  position that acts next. Bought dice last that Governor's or Commander's whole turn, or one attempt to
  trade. "Take no Administer actions" is sold before the first roll, and a bought Tax goes where the Crown's
  own would. An additional Local Alliance is sold once the Crown is done with its own; if the other player is
  President and refuses it, the cubes stay spent. A President who paid for one of the Crown's alliances is not
  asked for consent again, and earns no cube for it. A chosen region must be one the Crown has the dice for.
  "Exchange X value pieces" is sold one piece at a time, for any others of the same value. "The Crown places
  your writer" is asked before each writer, for the order the Crown fills next. Dividends are added or removed
  before the first one, down to none. Only the manager buys an emergency investment. "The alternative policy"
  is also sold when a Crown that becomes Prime Minister moves the policy one space.
- Crown trades in the Hiring phase (£1, giving or taking a Company share): made while a decision of that phase
  is pending. When the Crown votes first for Chairman, players who could trade are asked before it does.
- v18 firm/parliament fixes: Tax Collectors' extra window tax on a proposed policy is cleared when that
  law fails (the new Prime Minister's Tax Collectors card may add its own); a firm receiving emergency
  investments has its value lowered only after expenses are checked and paid; an emergency merger whose
  surviving firm already took its Revenue turn skips a second dividend phase and keeps its dividend cube;
  a DebtConsent poll counts the current shares of the Chairman and Yes voters once each, even when shares
  move mid-poll.

## Data TODOs
- Elephant tail/head reading of the setup art.
- Policy dial and northernmost-order ranks were read from images, not data files.
