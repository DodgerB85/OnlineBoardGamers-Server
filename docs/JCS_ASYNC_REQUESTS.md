# JCS deals and private chat

## Give

**Give…** hands one thing to another family at once. It is binding and needs no consent. If the saved position
does not offer it (it needs something from your unsaved choices), it joins the unsaved turn and Undo takes it back.

## Deals

**Deals ▼** opens one panel: incoming offers, your pending offers, then the form. The layout and the
propose / accept / reject / cancel steps follow RNB's player trades; nothing is shared in code.

An offer lists what each side gives: cash, Company shares, firm shares, enterprises, promise cards, promise
cubes, the Player Button and the sender's own facedown blackmail. One side may be empty. A private note of up
to 300 characters is optional. The recipient can **Accept**, **Reject** or make a **Counteroffer**, which opens
the form with the same terms from their side and replaces the offer when sent. The sender can **Cancel offer**.

- Accepting commits one engine action, `Deal { from, to, give, take }`, logged under the seat that accepted.
  Every item must be a transfer between those two families and all of them happen or none. An offer is checked
  when it is sent and again when it is accepted.
- An offer that can no longer be fulfilled is removed on acceptance: the acceptor is told why and the sender gets
  a notice. If only the current decision or election is in the way, the offer stays open.
- A client cannot submit a `deal` as a move or a preview (`perform_move` refuses it). Only accepting a stored
  offer commits one.
- Offers reserve nothing. Sending, rejecting and cancelling leave the position version, the kickout clock and the
  player's turn choices alone. Accepting changes the position, so finish or reset your turn first.
- Other offers survive an accepted deal and a rewind. A rewind does not bring an accepted offer back.
- The other player gets a notice until they dismiss it: accepted (with what moved), rejected, cancelled or removed.
  A counteroffer is its own notice. Each player keeps the latest 6 and may have 12 open offers.

Privacy: the server sends an open offer to its two players only, and a notice to the player it is for. An offered
blackmail card reads "a facedown blackmail card" to the other player until the deal is done, and to everyone else
in history always. Asking for a blackmail card by name is refused with the same answer whether or not the family
holds it; its owner can add one in a counteroffer. A counteroffer refers to a facedown card by its place in the
offer (`hidden`). A deal that moves blackmail ends rewinding, because the buyer has seen the card.

Offers live in `transferRequests` of the saved game, outside the replayed log. One-item requests saved before
two-sided deals (`{id, by, option}`) are read as offers that give nothing. Offers involving departed players are
hidden, and finished games show none. Offers send no email or push alert.

A firm's share transfers pause while a merger, takeover or dissolution of that firm is pending. A Company share
created this turn stays unavailable for investment when it changes hands.

## Private chat

The chat panel has two tabs. **Table** is the game chat. **Private** shows the site's direct messages
(`DirectMessage`) with one other player of the game, so the same conversation is in the inbox and is deleted after
90 days. Length, blacklist and send limit are those of the inbox (`Lobby/directMessages.py`). Opening Private marks
only the shown conversation as read. The game poll counts unread messages from this game's players in one query.
Spectators and practice games have no Private tab.

# Blackmail: card pauses and showing a card

The engine still opens a blackmail window at every moment a card may be played, but the
table stops there only at the moments ticked for that card. **Blackmail**, beside Deals, lists the player's
own facedown cards with a tick box per moment; a card with no tick says "No pause set",
to its owner only. A ticked moment stops play every turn until it is unticked. Letters of
Introduction and Hiring Preference have no pause: they come with the holder's own decision.

After each choice the server answers `done`/`no` for a seat without a matching pause and
saves that answer in the log, so replay stays deterministic and older games work as they
are. Exceptions: a scandal just taken from the display may always be played at once; a
question already open (the first one of a game, or in a game saved before pauses) waits for
its answer. Pauses follow neither a traded nor a played card, and survive rewind.

While play is paused the other players see "Waiting for a secret blackmail decision" and, when it is
certain (`nextSeat`), whose turn follows: no name, options or window. Once the kickout clock has run out the seat is revealed (`pausedSeat` in the poll)
so the table can kick out an absent player. Known limits: the lobby still marks the current
player, and the acting player's preview shows that the next step is a pause. The question
for Hiring Preference is asked without a pause and hides its seat in the same way.

Passes never appear in history or replay, for anyone. What one caused (dice, notes, the
automatic phases) joins the row before it, and step numbers, replay links and `maxStep`
count only visible steps. In a game with older passes, a saved replay link can therefore
point at a later position than before.

**Show to…** lets one other player see a held card. Only that player gets the notice, which
stays until dismissed and says in which turn the card was shown, also after it is traded or
played. The sender sees in the same panel whom it was shown to. There is no public trace.
The server keeps the latest 12 per sender.

Pauses and shown cards are saved next to the deals (`blackmailPauses`,
`shownCards`), outside the log. Changing them leaves the position version, the turn and the
kickout clock alone. Pauses cannot change while the player has unsaved choices.

Until its holder chooses, a card has one default pause (`State::pause_default`):

- The Prime Minister's Ear: start of the turn. Company Fraud: start of Revenue. The two
  scandals: end of Revenue. Envoy to the Mughals: before Events in India, its last chance.
- The two Connections: after every successful Trade or Deploy roll. Failed rolls have their own tick.
- Man on the Inside: when another player plays blackmail.

# Simultaneous firm investments (rules v20)

Every player who can act in Firms is current at the same time and plans privately; End turn
seals the plan (an empty one is a pass). Plans are stored in `gameData.firmPlans`, outside the
log, without changing the position version, so other drafts and submissions stay valid. Other
players see only who is still planning. **Redo firm investments** takes a plan back until the
last one is in. That plan logs one `firmPlans` action, which reveals and plays them all.

`JCS/engine/src/firm_plans.rs` plays the plans clockwise from the Prime Minister. Before a step
that would make another player's planned step impossible (tried on a copy of the position), the
manager of the one firm both steps are about, or else the Prime Minister, chooses who goes first
(`firmClash`). Consents pause the plans and then they go on. The loser is told what did not happen;
steps that are still legal go on. A new round follows until every plan is empty, then the Crown acts.
Departed players count as an empty plan, a departed decider as the default order. Gifts
and deals keep the plans, a rewind clears them. Practice and solo games, and games from before v20, go seat by seat.

When another player's move or gift changes the table under an unsaved draft, the client makes the
same choices again on the new position and keeps those that are still legal.
