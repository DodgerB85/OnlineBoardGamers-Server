// NTRui.js - What the board and panels show, derived from the engine. No Vue, no store.
// Legality always comes from the engine (a dry run of the real action); nothing here re-implements a rule.

import { ActionType, applyActionDetailed, Game, MachineState } from './engine/index.js'
import { AUSTERLITZ } from './engine/austerlitz.js'
import { CommandKind, ResultTermKind } from './engine/attackTypes.js'
import { threatenAttack, canDefend, eligibleReserveDefenders, eligibleReserveCommanders, checkDefenseLeaders, canPressAttack } from './engine/attackThreat.js'
import { resolveAttackOrders, rideOnAttackOrder, roadAttackOrder, roadAttackOrders, corpsRoadAttackHalt } from './engine/attackOrders.js'
import { counterAttackCandidates } from './engine/attackResolution.js'
import { retreatingUnits, retreatLossGroups, retreatRoom } from './engine/retreat.js'
import { roadWake, sameRoadWake, validateMove } from './engine/movement.js'
import { hasUsableCommand, corpsCommandsLeft, independentCommandsLeft } from './engine/orders.js'
import { validateAttach } from './engine/attach.js'
import { UnitType, commandersOf, commanderDefinition, Side, MAX_CORPS_UNITS, STARTING_MORALE } from './engine/pieces.js'
import { validateDetachedPosition, MAX_FRENCH_DETACHMENTS } from './engine/setup.js'
import { suggestedDeployment } from './engine/suggestedDeployment.js'
import { inReserve } from './engine/units.js'
import { Scenario, ROUNDS, roundLabel, frenchArrivalRound } from './engine/timeTrack.js'
import { canSeatCommandCommander, canSeatCommandUnit, isFullTeam } from './engine/teamRules.js'

export { CommandKind }

const ok = (check) => {
  try {
    check()
    return true
  } catch {
    return false
  }
}

export const emptySelection = () => ({ kind: CommandKind.Corps, commanderId: null, units: [], threat: null, route: null })

/** A seat's army comes from the engine position, not its seat number (a side choice or auction can swap them). */
export function sideOfPlayer(state, playerId) {
  return state?.players?.find((player) => player.playerId === String(playerId))?.side
}
/** In team play the first half of the seats commands the Allies, the second half the French. */
export function sideOfSeat(state, seat) {
  const size = state?.teamSize ?? 1
  if (size > 1) return Number(seat) < size ? Side.Allied : Side.French
  return sideOfPlayer(state, seat)
}
/** The engine's side-owner player id used for a seat's actions and hidden faces. */
export function enginePlayerIdForSeat(state, seat) {
  const size = state?.teamSize ?? 1
  if (size > 1) {
    const side = Number(seat) < size ? Side.Allied : Side.French
    return state?.players?.find((player) => player.side === side)?.playerId ?? (side === Side.Allied ? '0' : '1')
  }
  return String(seat)
}
export const sideKey = (side) => (side === Side.Allied ? 'allied' : side === Side.French ? 'french' : undefined)
export const playerOfSide = (state, side) => state?.players?.find((player) => player.side === side)
export const startingMoraleOf = (state, seat) => {
  const size = state?.teamSize ?? 1
  const player =
    size > 1
      ? playerOfSide(state, sideOfSeat(state, seat))
      : state?.players?.find((candidate) => candidate.playerId === String(seat))
  return player?.startingMorale || (player?.side ? STARTING_MORALE[player.side] : 0)
}

// ---------------------------------------------------------------------------------------------
// One title for the status banner and the action panel: the i18n key of the step being played.
// ---------------------------------------------------------------------------------------------
export function stepKey(state) {
  if (state.machineState === MachineState.ResolvingAttack) return `step.decision.${state.attack?.pending[0]?.kind ?? 'Advance'}`
  return `step.${state.machineState}`
}

/** One-line detail for a history or replay row. */
export function actionDetail(raw, translate) {
  if (!raw) return ''
  if (raw.type === 'Move' && raw.to?.locale !== undefined) return `→ ${localeName(Number(raw.to.locale))}`
  if (raw.type === 'ThreatenAttack' && raw.approach !== undefined) return `→ ${approachName(Number(raw.approach))}`
  if (raw.type === 'PlaceBid' && raw.amount !== undefined) return `→ ${raw.amount}`
  if (raw.type === 'ChooseSide' && raw.side) return `→ ${translate('map.' + sideKey(raw.side))}`
  return ''
}

/** Tag pre-game, setup and numbered player turns on oldest-first history rows. */
export function phaseHistoryRows(rows) {
  let setupSeen = false
  let inTurns = false
  let turn = 1
  const pregameActions = ['PlaceBid', 'PassBid', 'ChooseSide']
  return rows.map((row) => {
    if (row.action === 'DeployArmy') {
      setupSeen = true
      return { ...row, phase: 'setup' }
    }
    if (!inTurns && !setupSeen && pregameActions.includes(row.action)) {
      return { ...row, phase: 'pregame' }
    }
    inTurns = true
    const tagged = { ...row, phase: 'turn', turnNumber: turn }
    if (row.action === 'EndTurn') turn += 1
    return tagged
  })
}

/** Mark the first row of each phase/turn in whatever order the rows are shown. */
export function markHistoryHeaders(entries) {
  let previousKey
  return entries.map((entry) => {
    if (entry.phase === undefined) return entry
    const key = entry.phase === 'turn' ? `turn-${entry.turnNumber}` : entry.phase
    const showHeader = key !== previousKey
    previousKey = key
    return { ...entry, historyHeaderKey: key, showHeader }
  })
}

export function historyPhaseLabel(entry, translate) {
  if (entry?.phase === 'pregame') return translate('history.pregameHeader')
  if (entry?.phase === 'setup') return translate('history.setupHeader')
  if (entry?.phase === 'turn') return translate('history.turnHeader', { number: entry.turnNumber })
  return ''
}

/** The 0-based replay index a spoiler-free URL asks for; otherwise the live end. */
export function replayStartIndex(initData, last) {
  const requested = initData?.spoilerFree ? Math.floor(Number(initData.replayStep)) : NaN
  return Number.isFinite(requested) ? Math.min(Math.max(requested, 0), last) : last
}

// ---------------------------------------------------------------------------------------------
// Engine refusals, in the viewer's language. The engine words its reasons in English; the common ones are
// matched here, the rest are shown after a translated prefix. shortcut: ~25 patterns of ~220 reasons; add patterns when players report English refusals.
// ---------------------------------------------------------------------------------------------
const REASONS = [
  [/chosen at a bid|No side choice|Choose the Allies or the French/, 'err.sideChoice'],
  [/bid|auction/i, 'err.bid'],
  [/Santon/, 'err.santon'],
  [/Too many (attack|defense) leading units/, 'err.leadersTooMany'],
  [/Paired leading units must be of the same type/, 'err.leadersSameType'],
  [/Guard infantry cannot be paired/, 'err.leadersGuardPair'],
  [/only be paired when they belong to the same corps/, 'err.leadersSameCorps'],
  [/one-strength unit/, 'err.leadersTooWeak'],
  [/Cavalry cannot (lead|counter-attack)/, 'err.leadersObstructed'],
  [/Corps Move attack cannot be led by artillery/, 'err.leadersCorpsArtillery'],
  [/Artillery leads an attack only from/, 'err.leadersArtilleryPosition'],
  [/Artillery may not lead an attack here now/, 'err.leadersArtilleryResting'],
  [/A Guard Attack (is led by|needs a) Guard/, 'err.leadersGuardAttack'],
  [/Infantry counter-attacks only/, 'err.counterInfantry'],
  [/Artillery cannot counter-attack/, 'err.counterArtillery'],
  [/cannot give another command|command limit|No independent commands|Not enough (independent|corps) commands/i, 'err.noCommands'],
  [/cannot hold that many|is full and cannot|could not hold/i, 'err.full'],
  [/last unit|just a commander/i, 'err.lastUnit'],
  [/fixed battery/i, 'err.fixedBattery'],
  [/cannot be moved again|already moved|can no longer be commanded/i, 'err.alreadyMoved'],
  [/not connected|cannot be entered|enters another locale|can only cross/i, 'err.notReachable'],
  [/road/i, 'err.road'],
  [/enemy/i, 'err.enemy'],
  [/not arrived|enter by road|entry/i, 'err.reinforcement'],
  [/night/i, 'err.night'],
  [/Guard/i, 'err.guard'],
  [/artillery|battery|batteries/i, 'err.artillery'],
  [/lead(ing|er)?/i, 'err.leaders'],
  [/Every (commander|unit)|leads between|Two Allied corps|at most six|detach/i, 'err.deployment'],
  [/Losses|steps|loss/i, 'err.losses'],
  [/retreat|Retreat/i, 'err.retreat'],
]

export function errorText(message, t) {
  const hit = REASONS.find(([pattern]) => pattern.test(message))
  return hit ? t(hit[1]) : t('err.other', { reason: message })
}

/**
 * Dry run: {ok, error} or {ok, moraleDelta: [change per seat], penalties, initialResult} of playing the action now.
 * The engine knows every face, so what the enemy would pay is left out: it can give away hidden heavy cavalry, Guard or strengths.
 */
export function previewAction(state, action) {
  try {
    const { state: next, actions } = applyActionDetailed(state, action)
    const metadata = actions[0].metadata ?? {}
    const losses = (metadata.losses ?? [])
      .filter((loss) => state.units.find((unit) => unit.id === loss.unitId)?.playerId === action.playerId)
      .map(({ face, steps }) => ({ face, steps }))
    return {
      ok: true,
      moraleDelta: next.players.map((player, seat) => (player.playerId === action.playerId ? player.morale - state.players[seat].morale : 0)),
      penalties: (metadata.penalties ?? []).filter((penalty) => penalty.playerId === action.playerId),
      losses,
      initialResult: metadata.initialResult,
      account: metadata.account,
      finalResult: metadata.finalResult,
      attackerWon: metadata.attackerWon,
    }
  } catch (error) {
    return { ok: false, error: error.message }
  }
}

// ---------------------------------------------------------------------------------------------
// The combat record kept with a played action, for both players' history. Everything in it was turned face up or announced.
// ---------------------------------------------------------------------------------------------
export function combatReport(before, { state: after, actions }) {
  const metadata = actions[0].metadata
  if (!metadata?.losses) return undefined
  const seatOf = (playerId) => before.players.findIndex((player) => player.playerId === playerId)
  const facesOf = (kind) => (metadata.account ?? []).filter((term) => term.kind === kind).flatMap((term) => term.faces)
  return {
    attacker: seatOf(before.attack.attackerId),
    leaders: facesOf(ResultTermKind.AttackLeaders),
    counter: facesOf(ResultTermKind.CounterAttack),
    initialResult: metadata.initialResult,
    finalResult: metadata.finalResult,
    attackerWon: metadata.attackerWon,
    account: metadata.account,
    losses: metadata.losses.map(({ unitId, face, steps }) => ({ seat: seatOf(before.units.find((unit) => unit.id === unitId).playerId), face, steps })),
    morale: after.players.map((player, seat) => player.morale - before.players[seat].morale),
  }
}

export function reportLines(report, t, state) {
  if (!report) return []
  const side = (seat) => {
    const key = state ? sideKey(state.players?.[seat]?.side) : undefined
    return t('map.' + (key ?? (seat === 0 ? 'allied' : 'french')))
  }
  const glyphs = (faces) => faces.map(faceGlyph).join(' ')
  const lines = []
  if (report.leaders.length) lines.push(t('history.report.leaders', { units: glyphs(report.leaders) }))
  if (report.counter.length) lines.push(t('history.report.counter', { units: glyphs(report.counter) }))
  if (report.finalResult !== undefined) lines.push(t('history.report.final', { result: report.finalResult, side: side(report.attackerWon ? report.attacker : 1 - report.attacker) }))
  else if (report.initialResult !== undefined) lines.push(`${t('cost.initial')}: ${report.initialResult}`)
  for (const seat of [0, 1]) {
    const losses = report.losses.filter((loss) => loss.seat === seat)
    if (losses.length) lines.push(t('history.report.losses', { side: side(seat), units: losses.map((loss) => `${faceGlyph(loss.face)} −${loss.steps}`).join(', ') }))
    if (report.morale[seat] !== 0) lines.push(t('history.report.morale', { side: side(seat), change: report.morale[seat] }))
  }
  return lines
}

// ---------------------------------------------------------------------------------------------
// Commanding: which destinations the engine accepts for the selected pieces.
// ---------------------------------------------------------------------------------------------
const sameIds = (a, b) => a.length === b.length && a.every((id) => b.includes(id))

/** While cavalry must end its ride the pieces are fixed: it is that group that moves. */
export function effectiveSelection(state, selection) {
  const march = state.roadMarch
  if (state.machineState === MachineState.EndingRide && march) {
    return { ...selection, kind: march.kind, commanderId: march.commanderId ?? null, units: [...march.unitIds] }
  }
  return selection
}

export function orderOf(state, selection) {
  if (selection.units.length === 0) return undefined
  const order = { kind: selection.kind, unitIds: [...selection.units] }
  if (selection.kind !== CommandKind.Unit) order.commanderId = selection.commanderId
  const march = state.roadMarch
  if (march && march.kind === order.kind && march.commanderId === order.commanderId && sameIds(march.unitIds, order.unitIds)) {
    order.road = []
    order.continues = true
  }
  return order
}

const targetKey = (to) => `${to.locale}/${to.approach ?? ''}`

/**
 * {order, targets: Map(key -> {to, order, road, routes?})}; steps and approaches first, then road marches (shortest first).
 * routes: the road orders to that place that leave different things behind (rule 10), for the player to choose from.
 */
export function moveTargets(state, playerId, selection) {
  const sel = effectiveSelection(state, selection)
  const order = orderOf(state, sel)
  const targets = new Map()
  if (!order) return { order, targets }
  const game = new Game(state)
  const map = AUSTERLITZ
  const march = state.roadMarch && order.continues ? state.roadMarch : undefined
  const piece = order.commanderId ? game.commander(order.commanderId) : game.unit(order.unitIds[0])
  const start = march ? { locale: march.path.at(-1) } : piece.position
  const cavalry = order.unitIds.every((id) => game.unit(id).face?.type === UnitType.Cavalry)
  const add = (to, withOrder, road) => {
    const key = targetKey(to)
    const known = targets.get(key)
    if (known && !known.road) return
    let resolved
    try {
      resolved = validateMove(game, playerId, withOrder, to)
    } catch {
      return
    }
    if (!road) {
      targets.set(key, { to, order: withOrder })
      return
    }
    const route = { order: withOrder, wake: roadWake(game, resolved, withOrder.road) }
    if (!known) targets.set(key, { to, order: withOrder, road, routes: [route] })
    else if (!known.routes.some((other) => sameRoadWake(other.wake, route.wake))) known.routes.push(route)
  }
  const here = start?.locale
  if (here !== undefined) {
    if (!march) add({ locale: here }, order)
    for (const approach of map.passableApproachesOf(here)) {
      add({ locale: here, approach: approach.id }, order)
      if (!march) add({ locale: approach.neighbour }, order)
    }
  }
  if (order.kind !== CommandKind.Detach && (march || !start || inReserve(start))) {
    const onward = (from) => map.roadPathsFrom(from)
    const roads = march
      ? onward(here).map((road) => ({ road }))
      : start
        ? onward(here).map((road) => ({ road }))
        : map.entries(game.sideOf(playerId)).flatMap((entry) =>
            [[entry.locale], ...onward(entry.locale).map((road) => [entry.locale, ...road])].map((road) => ({ road, entryId: entry.id })),
          )
    for (const { road, entryId } of roads.toSorted((a, b) => a.road.length - b.road.length)) {
      const via = { ...order, road, ...(entryId ? { entryId } : {}) }
      const end = road.at(-1)
      add({ locale: end }, via, true)
      if (cavalry) for (const approach of map.passableApproachesOf(end)) add({ locale: end, approach: approach.id }, via, true)
    }
  }
  return { order, targets }
}

/** The locales a road order enters; a march that halts where it comes on names the locales its entry road leads to. */
export function routeLabel({ road, entryId }) {
  const place = (id) => ['#' + id, AUSTERLITZ.locale(id).name].filter(Boolean).join(' ') // two locales can share a name
  const path = road.map(place).join(' → ')
  const entry = AUSTERLITZ.findEntry(entryId)
  if (!entry || road.length > 1) return path
  const beyond = AUSTERLITZ.roadLinksFrom(entry.locale).filter((link) => link.fromGroup === entry.group).map((link) => place(link.to))
  return `${path} (→ ${beyond.join(', ')})`
}

/** Approaches the selected pieces (or, with none selected, anyone) may threaten an attack across. */
export function threatTargets(state, playerId, selection) {
  const order = orderOf(state, effectiveSelection(state, selection))
  const game = new Game(state)
  return AUSTERLITZ.allApproaches
    .filter((approach) => !approach.impassable && game.isEnemyOccupied(approach.neighbour, playerId))
    .filter((approach) => ok(() => threatenAttack(new Game(state), playerId, approach.id)))
    .filter((approach) => !order || ok(() => resolveAttackOrders(game, { attackerId: playerId, attackApproach: approach.id }, [order])))
    .map((approach) => approach.id)
}

/** Own Guard infantry that could make a Guard Attack across the approach. */
export function guardCandidates(state, playerId, approachId, seat) {
  return state.units
    .filter((unit) => unit.playerId === playerId && unit.face?.guard)
    .filter((unit) => seatCommandable(state, seat, unit))
    .filter((unit) => ok(() => threatenAttack(new Game(state), playerId, approachId, unit.id)))
    .map((unit) => unit.id)
}

// ---------------------------------------------------------------------------------------------
// The attack: who can be picked, under which commands (ported from the donor's attackCommands).
// ---------------------------------------------------------------------------------------------
export function attackerGroups(state, mayRide, seat) {
  const game = new Game(state)
  const attack = game.attack
  const locale = game.map.approach(attack.attackApproach).locale
  const riders = game.riders()
  const ridersListed = (mayRide && rideOnAttackOrder(game, attack, riders) ? riders : []).filter((unit) => seatCommandable(state, seat, unit))
  const commandable = (units) =>
    units.filter((unit) => seatCommandable(state, seat, unit) && hasUsableCommand(game, unit) && !ridersListed.includes(unit))
  const byRoad = game
    .unitsOf(attack.attackerId)
    .filter(
      (unit) =>
        seatCommandable(state, seat, unit) &&
        unit.position?.locale !== locale &&
        unit.face?.type === UnitType.Cavalry &&
        roadAttackOrder(game, attack, [unit]) !== undefined
    )
  return [
    { label: 'approach', unitIds: commandable(game.blockers(attack.attackApproach, attack.attackerId)).map((unit) => unit.id) },
    { label: 'reserve', unitIds: commandable(game.reserveUnits(locale, attack.attackerId)).map((unit) => unit.id) },
    { label: 'riding', unitIds: ridersListed.map((unit) => unit.id) },
    { label: 'road', unitIds: byRoad.map((unit) => unit.id) },
  ].filter((group) => group.unitIds.length > 0)
}

function inPlaceKinds(picked, wide) {
  const commanderIds = new Set(picked.map((unit) => unit.commanderId))
  const allInCorps = !commanderIds.has(undefined)
  const gunsAlone = picked.every((unit) => unit.face?.type === UnitType.Artillery)
  const kinds = [
    ...(allInCorps ? [CommandKind.Corps] : []),
    ...(allInCorps && commanderIds.size === 1 ? [CommandKind.Detach] : []),
    ...(picked.length === 1 || (picked.length === 2 && gunsAlone && wide) ? [CommandKind.Unit] : []),
  ]
  return gunsAlone ? kinds.toSorted((a, b) => Number(a === CommandKind.Corps) - Number(b === CommandKind.Corps)) : kinds
}

function inPlaceOrders(picked, kind) {
  if (kind === CommandKind.Unit) return picked.map((unit) => ({ kind, unitIds: [unit.id] }))
  return [...new Set(picked.flatMap((unit) => unit.commanderId ?? []))].map((commanderId) => ({
    kind,
    commanderId,
    unitIds: picked.filter((unit) => unit.commanderId === commanderId).map((unit) => unit.id),
  }))
}

/** {options: kinds, chosen, orders?, roadHalt?} for the units picked to attack, feint or occupy with. */
export function attackCommand(state, pickedIds, wanted, mayRide) {
  const game = new Game(state)
  const attack = game.attack
  const picked = pickedIds.map((id) => game.unit(id))
  if (picked.length === 0) return { options: [] }
  const locale = game.map.approach(attack.attackApproach).locale
  if (picked.some((unit) => unit.position?.locale !== locale)) {
    const byRoad = roadAttackOrders(game, attack, picked)
    const order = byRoad.find((candidate) => candidate.kind === wanted) ?? byRoad[0]
    return { options: byRoad.map((candidate) => candidate.kind), chosen: order?.kind, orders: order && [order], roadHalt: corpsRoadAttackHalt(game, attack, picked) }
  }
  const together = picked.every((unit) => unit.position && inReserve(unit.position) === inReserve(picked[0].position))
  const options = together
    ? inPlaceKinds(picked, game.map.approach(attack.attackApproach).wide).filter((kind) => ok(() => resolveAttackOrders(game, attack, inPlaceOrders(picked, kind))))
    : []
  const ride = mayRide ? rideOnAttackOrder(game, attack, picked) : undefined
  if (ride) return { options: [ride.kind], chosen: ride.kind, orders: [ride] }
  const chosen = options.includes(wanted) ? wanted : options[0]
  return { options, chosen, orders: chosen && inPlaceOrders(picked, chosen) }
}

/** Own units that may lead the defense / counter-attack, tested by the engine one by one. */
export function defenseLeaderCandidates(state) {
  return state.attack.defendingUnitIds.filter((id) => ok(() => checkDefenseLeaders(new Game(state), [id])))
}

export const counterCandidates = (state) => counterAttackCandidates(new Game(state)).map((unit) => unit.id)

/** What the defender can name against the incoming attack. */
export function defenseChoices(state) {
  const game = new Game(state)
  return {
    canDefend: canDefend(game),
    unitIds: eligibleReserveDefenders(game).map((unit) => unit.id),
    commanderIds: eligibleReserveCommanders(game).map((commander) => commander.id),
  }
}

export const mayPress = (state) => canPressAttack(new Game(state))

// ---------------------------------------------------------------------------------------------
// Retreat: engine facts plus a default plan the player edits.
// ---------------------------------------------------------------------------------------------
export function retreatFacts(state) {
  const game = new Game(state)
  const unitIds = retreatingUnits(game).map((unit) => unit.id)
  return {
    unitIds,
    walkers: unitIds.filter((id) => state.units.find((unit) => unit.id === id)?.face?.type !== UnitType.Artillery),
    groups: retreatLossGroups(game),
    room: [...retreatRoom(game)].map(([locale, free]) => ({ locale, free })),
  }
}

/** What each retreating piece loses and where it goes; artillery cannot walk and is lost, and a piece with no destination is lost. */
export function retreatSummary(state, plan) {
  const facts = retreatFacts(state)
  const rows = facts.unitIds.map((id) => {
    const face = state.units.find((unit) => unit.id === id)?.face
    if (face?.type === UnitType.Artillery) return { id, steps: face.strength, destination: undefined, destroyed: true }
    const destination = plan.destinations?.[id]
    if (destination === undefined) return { id, steps: face?.strength ?? 0, destination: undefined, destroyed: false }
    return { id, steps: plan.losses?.[id] ?? 0, destination, destroyed: false }
  })
  return { rows, steps: rows.reduce((sum, row) => sum + row.steps, 0) }
}

/** A plan with one unit sent to a locale that has room; an empty choice loses it, others leave the plan alone. */
export function withRetreatDestination(plan, unitId, locale, room) {
  if (locale !== null && !room.some((entry) => entry.locale === locale && entry.free > 0)) return plan
  const destinations = { ...(plan.destinations ?? {}) }
  if (locale === null) delete destinations[unitId]
  else destinations[unitId] = locale
  return { ...plan, destinations }
}

/** Losses spread over each group in turn, every walking unit sent to the first locale with room, the first unit of a corps kept. */
export function defaultRetreat(state) {
  const game = new Game(state)
  const facts = retreatFacts(state)
  const losses = {}
  for (const group of facts.groups) {
    let owed = group.steps
    for (const id of group.unitIds) {
      const take = Math.min(owed, game.unit(id).face.strength)
      if (take > 0) losses[id] = take
      owed -= take
    }
  }
  const free = Object.fromEntries(facts.room.map(({ locale, free: room }) => [locale, room]))
  const destinations = {}
  for (const id of facts.unitIds) {
    const unit = game.unit(id)
    if (unit.face.type === UnitType.Artillery) continue
    const left = unit.face.strength - (losses[id] ?? 0)
    const locale = Object.keys(free).find((candidate) => free[candidate] > 0)
    if (left > 0 && locale !== undefined) {
      destinations[id] = Number(locale)
      free[locale] -= 1
    }
  }
  const kept = {}
  for (const id of facts.unitIds) {
    const commanderId = game.unit(id).commanderId
    if (commanderId && destinations[id] !== undefined) kept[commanderId] ??= id
  }
  return { losses, destinations, kept }
}

// ---------------------------------------------------------------------------------------------
// Deployment: a draft the player edits, turned into the engine's deployment.
// draft: {corps: {commanderId: {unitIds, approach?, offMap?}}, detached: {unitId: {locale, approach?}}, battery: {unitId, approach?}}
// ---------------------------------------------------------------------------------------------
export const sideOfSetup = (state) => (state.machineState === MachineState.AlliedSetup ? Side.Allied : Side.French)

function draftFromDeployment(deployment) {
  const draft = { corps: {}, detached: {}, battery: deployment.fixedBattery ? { ...deployment.fixedBattery } : null }
  for (const corps of deployment.corps) draft.corps[corps.commanderId] = { unitIds: [...corps.unitIds], approach: corps.approach, offMap: corps.offMap === true }
  for (const detachment of deployment.detachments) draft.detached[detachment.unitId] = { ...detachment.position }
  return draft
}

export const initialDraft = (state) => draftFromDeployment(suggestedDeployment(new Game(state), sideOfSetup(state)))

export function deploymentOf(draft) {
  const corps = Object.entries(draft.corps).map(([commanderId, entry]) => ({
    commanderId,
    unitIds: [...entry.unitIds],
    ...(entry.approach !== undefined ? { approach: entry.approach } : {}),
    ...(entry.offMap ? { offMap: true } : {}),
  }))
  const detachments = Object.entries(draft.detached).map(([unitId, position]) => ({ unitId, position: { ...position } }))
  return { corps, detachments, ...(draft.battery ? { fixedBattery: { ...draft.battery } } : {}) }
}

/** Where a unit may be detached to: every locale the engine accepts for its commander (blocking an approach of it is a second choice). */
export function detachmentLocales(state, playerId, commanderId) {
  const game = new Game(state)
  return AUSTERLITZ.localeIds.filter((locale) => ok(() => validateDetachedPosition(game, playerId, commanderId, { locale })))
}

export function setupFacts(commanderId) {
  const home = AUSTERLITZ.setupLocale(commanderId)?.id // the reinforcement corps have none
  return {
    home,
    approaches: home === undefined ? [] : AUSTERLITZ.passableApproachesOf(home).map((approach) => approach.id),
    reinforcement: commanderDefinition(commanderId).reinforcement === true,
    minimumUnits: commanderDefinition(commanderId).minimumUnits,
  }
}

// ---------------------------------------------------------------------------------------------
// Small facts for the panels
// ---------------------------------------------------------------------------------------------
export const faceGlyph = (face) => (face ? `${face.guard ? 'G' : face.type[0]}${face.strength}` : '?')

/** {corps: n or Infinity, independent: n} commands still to give this turn. */
export function commandsLeftOf(state, playerId) {
  const game = new Game(state)
  return { corps: corpsCommandsLeft(game, playerId), independent: independentCommandsLeft(game, playerId) }
}

/** Every Attach the engine would accept now. */
export function attachOptions(state, playerId, seat) {
  const game = new Game(state)
  return game.commandersOf(playerId).filter((commander) => canSeatCommandCommander(state, seat, commander.id)).flatMap((commander) =>
    game.unitsOf(playerId).filter((unit) => ok(() => validateAttach(game, playerId, commander.id, unit.id))).map((unit) => ({ commanderId: commander.id, unitId: unit.id })),
  )
}

/** A unit can be named by this seat when its own corps commander belongs to the seat, or a detached unit's nearest commander does. */
function seatCommandable(state, seat, unit) {
  if (!isFullTeam(state) || seat === undefined) return true
  return unit.commanderId !== undefined
    ? canSeatCommandCommander(state, seat, unit.commanderId)
    : canSeatCommandUnit(state, seat, unit)
}

/** {number (1-based), total, label} of the round on the time track; null before the first round. */
export function roundInfo(state) {
  const index = state.rounds.count - 1
  const rounds = ROUNDS[state.scenario]
  return index < 0 ? null : { number: index + 1, total: rounds.length, label: roundLabel(rounds[index], true), night: rounds[index].night === true }
}

/** The label of the round a French reinforcement corps comes on. */
export const arrivalLabel = (state, commanderId) => roundLabel(ROUNDS[state.scenario][frenchArrivalRound(state.scenario, commanderId)], true)
export const arrivalRound = (state, commanderId) => frenchArrivalRound(state.scenario, commanderId)

export { commandersOf, Side, MachineState, MAX_CORPS_UNITS, MAX_FRENCH_DETACHMENTS, Scenario, ActionType }

// Names for the board: the printed number, with the historic name where the map has one.
// Two locales can share a printed name (Pratze Berg): keep the number beside it so no label is ambiguous.
const nameCounts = {}
for (const locale of AUSTERLITZ.allLocales) if (locale.name) nameCounts[locale.name] = (nameCounts[locale.name] ?? 0) + 1
export const localeName = (id) => {
  const locale = AUSTERLITZ.locale(id)
  if (!locale.name) return `#${id}`
  return nameCounts[locale.name] > 1 ? `${locale.name} (#${id})` : locale.name
}
export const approachName = (id) => {
  const approach = AUSTERLITZ.approach(id)
  const to = localeName(approach.neighbour)
  return `${localeName(approach.locale)} → ${to === localeName(approach.locale) ? '#' + approach.neighbour : to}` // two locales can share a name
}

/** Pieces the setup draft would place, in the board's viewing shape so the map can draw them live. */
export function draftPieces(state, draft) {
  if (!state || !draft?.corps) return []
  const side = sideOfSetup(state)
  const out = []
  const add = (piece) => out.push(piece)
  const unitOf = (id) => state.units.find((unit) => unit.id === id)
  for (const commander of commandersOf(side)) {
    const entry = draft.corps[commander.id]
    if (!entry || entry.offMap) continue
    const home = setupFacts(commander.id).home
    if (home === undefined) continue
    const approach = entry.approach === undefined ? undefined : entry.approach
    add({ id: commander.id, kind: 'commander', side, locale: String(home), approach, commanderId: commander.id, type: 'Commander', strength: 0, mine: true })
    for (const unitId of entry.unitIds ?? []) {
      const unit = unitOf(unitId)
      if (!unit) continue
      const detached = draft.detached?.[unitId]
      const position = detached ?? { locale: home, ...(approach === undefined ? {} : { approach }) }
      const battery = draft.battery?.unitId === unitId
      const where = battery && draft.battery.approach !== undefined ? { locale: position.locale, approach: draft.battery.approach } : position
      const face = unit.face ?? {}
      add({
        id: unitId, kind: 'unit', side, locale: String(where.locale), approach: where.approach,
        commanderId: commander.id, type: face.type ?? '?', strength: face.strength ?? 0, guard: face.guard === true,
        fixed: battery, moved: false, seen: false, mine: true,
      })
    }
  }
  return out
}
