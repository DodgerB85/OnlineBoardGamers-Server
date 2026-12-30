# JCS transfer requests

Use **Give / ask…**, choose **Ask for**, choose another family, then choose the cash,
Company share, firm share, enterprise, promise card, promise cubes or Player Button
to request. The choices come from the same engine rules as giving. Newly created
Company shares have a separate choice marked as unavailable for investment this
turn; that restriction follows the share when it changes hands. Firm shares identify
their manager, whose role stays unchanged after a transfer. Other families' hidden
blackmail cards are not listed or requestable.

A firm's share transfers pause while a merger, takeover or dissolution proposal
involving that firm is pending, so its shareholder consent cannot change underneath
the deal. Merger proposals disclose all planned excess-share returns before consent.
Requests remain single transfers; they do not form conditional multi-asset exchanges.

A request stays visible to its sender and recipient after reload. It is private from
other players and spectators. The recipient can **Give now** or **Decline**; the sender
can **Cancel request**. **Give now** immediately commits the transfer, using the engine's
current legality checks. If the resource is no longer available, decline or cancel the
request. A request reserves nothing and never blocks the normal game turn.

Sending, declining or cancelling a request leaves the current player, position version,
kickout clock and pending turn choices unchanged. Incoming requests continue updating
while a player is choosing their turn; finish or reset those choices before responding.
Accepting a request changes the position like any other binding transfer. Requests survive
rewind, but acceptance always checks the current position. Requests involving departed
players are hidden, and finished games display no pending requests.

There are at most 12 outstanding requests per sender; identical outstanding requests
are deduplicated. Requests have an in-game indicator and do not send email or push alerts;
existing external notifications remain tied to turns. Negotiating requests is not part of
the gameplay replay; accepted transfers appear in history and replay normally.
