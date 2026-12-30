# JCS rulebook review

Reviewed 2026-12-29 against `JCS/John Company Rules.pdf`, its text transcription
`JCS/rulebook.md`, the Rust engine, Django projection/history adapter, and transfer
UI. PDF text was checked directly for the Deregulation findings below; the older
`JCS/engine/DATA_AUDIT.md` warns that the Markdown loses printed symbols.

All four confirmed defects below are fixed in this change. Each entry retains the
rule and original reproduction, followed by the implemented behavior. This is a
focused review, not verification of every rule or Crown Handbook decision. Initial
blackmail turn notices and Chairman family-action order already had fixes; this
change adds regression coverage. The async request interface is documented in
[JCS transfer requests](JCS_ASYNC_REQUESTS.md).

## Fixed defects

### High: firm strategies revealed information before the permitted time — fixed

- Rule: **Firm Strategy**, PDF p.40 / `JCS/rulebook.md:1067`. Both trading zone
  and bid are secret until every manager commits; then bids become public, while
  zone cards remain secret until the associated Presidency operates.
- Original defect: `State::view` hid another manager's zone but exposed their
  `strategy.cash` during sequential commitments. `decision_row` also copied the
  complete `Action::Strategy` into every viewer's history and replay.
- Original reproduction: commit the first firm's zone/bid, then inspect the next
  manager's position and history before committing. The position exposed the bid;
  the history exposed both bid and zone, including during Hiring before reveal.
- Fixed behavior: other managers' bids remain hidden until all managers have
  committed, and their zones remain hidden until their Presidency reveals them.
  Non-owner strategy action rows stay generic; history and replay use projected
  positions to show only what was public at the corresponding step. A manager can
  still see their own commitment. Spectators receive the same public restrictions.
- Code: `JCS/engine/src/engine.rs::State::view` and
  `JCS/engine/src/python.rs::{seat_view,decision_row,timeline_with}`.

### High: trading a newly created Company share bypassed its investment restriction — fixed

- Rule: **Firm Investments — Immature Company Shares**, PDF p.38 /
  `JCS/rulebook.md:1028`. A share created this turn cannot form or invest in a
  firm, including after trading it to another player.
- Original defect: `spendable_share` subtracted the owner's `immature` count,
  while `give_share` changed Court ownership without moving that count.
- Original reproduction: transfer a player's only Court share, created this turn,
  to someone with no Court shares. The recipient could invest it immediately;
  the giver retained an immaturity count for a share they no longer held.
- Fixed behavior: mature and newly created Company shares are distinct transfer
  choices (`GiveShare` and `GiveImmatureShare`). New-share restrictions follow
  ownership through repeated gifts and Crown share trades. A player holding both
  kinds can choose which to give; newly created shares remain ineligible for
  investment until they mature normally.
- Code: `JCS/engine/src/blackmail.rs` share-transfer helpers and legal transfers,
  `JCS/engine/src/crown.rs` Crown trades, and the transfer UI/action labels.

### Medium: firm shares could not be transferred — fixed

- Rule: **Court and Workshop Investment**, PDF p.38 /
  `JCS/rulebook.md:1036`, explicitly permits trading firm shares. **Mergers**,
  PDF p.39, also allows negotiated transfers of firm shares.
- Original defect: `GiveShare` only replaced Court ownership, and neither
  `legal_transfers` nor the UI offered a firm-share action.
- Original reproduction: own a firm share but no Court share, then open transfers.
  No share gift was available; crafting `GiveShare` failed with no Court share.
- Fixed behavior: `GiveFirmShare { from, to, manager }` transfers one share in
  the identified firm. It is available for giving and async requests, without
  changing the firm's manager. Transfers of that firm's shares pause while its
  merger, takeover or dissolution proposal is awaiting completion, preserving the
  shareholder consent already being requested.
- Code: `JCS/engine/src/{action,blackmail,engine,python}.rs` and
  `JCS/vueJCS/src/components/TransferPanel.vue`.

### Medium: a merger could discard another shareholder's shares without consent to that loss — fixed

- Rule: **Mergers**, PDF p.39 / `JCS/rulebook.md:1061`. Excess shares above ten
  must be returned with their owner's consent, as part of the binding merger deal.
- Original defect: the engine obtained general merger consent, consolidated the
  firms, then let the surviving manager remove any owner's excess shares through
  `MergeDrop`, without consent to that specific loss.
- Original reproduction: merge firms totaling twelve shares. After everyone
  consented, the surviving manager could remove two minority-owned shares.
- Fixed behavior: the proposer first selects the owner of each excess share to
  return. The complete plan is disclosed before every other shareholder answers
  the merger consent. Refusal or cancellation leaves both firms and their
  treasuries unchanged; agreement consolidates the firms and executes exactly the
  approved returns. Firm-share transfers cannot change either firm's holdings
  during the proposal. The same planning and consent precede emergency-merger
  expense payments. The Crown follows its existing handbook consent policy.
- Code: `JCS/engine/src/firms.rs::{merger_plan_pending,legal_merge_drop,
  do_merge_drop,do_firm_consent,merge}` and public `State::merge_returns`.

## Saved-game compatibility

New games use the corrected rules from their first action. On loading an older
save, the adapter records the historical action/timeline boundary in
`legacyRulesBefore` and `legacyRulesTimelineBefore`. Legacy share-transfer and
merger behavior is available only within that historical prefix when needed to
reconstruct old choices. Appending moves does not extend the boundary; rewinding
recomputes the surviving historical prefix from the original timeline boundary.

Future decisions use the corrected rules. A legacy merger already consolidated
and awaiting excess-share choices can finish those pending choices. Historical
outcomes are preserved rather than rewritten. Privacy projections and strategy
history redaction also apply when viewing older logs.

## Remaining documented limitations

- **Solo play** and the optional **Setup draft variant** are not implemented;
  `JCS/engine/README.md` lists both. The normal two-player Crown setup draft is a
  different procedure and is implemented.
- Crown behavior has documented shortcuts for retirement-card eligibility,
  opportunity/extra-action order, Governor order, and route valuation/selection.
  See `JCS/engine/README.md` and the `shortcut:` comments in
  `JCS/engine/src/crown_policy.rs`. These were not revalidated against every
  Crown Handbook chart in this pass.
- Immediate exchanges consist of individual transfers. The rules make immediate
  negotiated exchanges binding, but the client has no atomic bundled exchange
  interface. A request for a single gift improves async coordination without
  implementing conditional multi-asset deals.

## Reported setup cards

The setup code already places starting fitted ships from their sea-zone data,
treats the Chairman's piece as its Company share, and maps prize labels to their
printed VP. `legacy_setup` retains compatibility for older saved timelines. No
additional setup-card defect was confirmed; this is not an exhaustive visual audit
of every setup card.

## Verification limits

Focused regressions cover staged strategy visibility in views/history/replay,
share maturity and firm-share transfers, binding merger consent including
emergency/Crown/legacy cases, async requests, and saved-game rule boundaries.
Desktop and phone browser checks cover Give/Ask resource choices, request acceptance,
merger planning/refusal/agreement, and strategy secrecy through commitment, history,
replay and Presidency reveal. No full repository suite or complete game was played.
