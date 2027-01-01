// NTRcontroller.js - Player input: one act() applies an engine action, keeps the undo stack and decides when to save.

import { useModelStore } from '../stores/NTRstore'
import { ORIENTATIONS, orientationPoint, orientationView } from './NTRmap'
import { ActionType, applyActionDetailed, MachineState } from './engine/index.js'
import { canSeatCommandCommander, canSeatCommandUnit, isFullTeam } from './engine/teamRules.js'
import { attackerGroups, combatReport, CommandKind, counterCandidates, defenseChoices, defenseLeaderCandidates, emptySelection, errorText, retreatFacts, sideKey, sideOfSeat, withRetreatDestination } from './NTRui'
import { t } from '../i18n'
import * as IO from '../backend/NTR_IO'
import { exportSave, finishPayload, handoffSeats, isSavePoint, winnerSeatsOf } from './NTRsave'

export function clearSelection() {
  useModelStore().selection = emptySelection()
}

/** Keep the board covering its frame: no blank gaps and never smaller than fit. Mutates the view. */
export function clampMapView(view) {
  const rect = typeof document !== 'undefined' ? document.getElementById('mapArea')?.getBoundingClientRect?.() : null
  const w = rect?.width ?? 0
  const h = rect?.height ?? 0
  view.scale = Math.max(1, Math.min(8, Number(view.scale) || 1))
  if (!w || !h || view.scale <= 1) {
    view.x = 0
    view.y = 0
    return view
  }
  view.x = Math.min(0, Math.max(w - w * view.scale, view.x))
  view.y = Math.min(0, Math.max(h - h * view.scale, view.y))
  return view
}

// Map zoom, shared by the header buttons and the wheel: scales about the given page point (default the map centre).
export function zoomMap(factor, clientX, clientY) {
  const view = useModelStore().viewSettings.mapView
  const rect = document.getElementById('mapArea').getBoundingClientRect()
  const mx = clientX === undefined ? rect.width / 2 : clientX - rect.left
  const my = clientY === undefined ? rect.height / 2 : clientY - rect.top
  const scale = Math.max(1, Math.min(8, view.scale * factor))
  view.x = mx - (mx - view.x) * (scale / view.scale)
  view.y = my - (my - view.y) * (scale / view.scale)
  view.scale = scale
  clampMapView(view)
}

export function fitMap() {
  const view = useModelStore().viewSettings.mapView
  view.x = 0
  view.y = 0
  view.scale = 1
}

/** Centre a board point in the map frame at the given zoom, in the current board view. */
export function panMapToPoint(point, scale = 2) {
  const store = useModelStore()
  const rect = typeof document !== 'undefined' ? document.getElementById('mapArea')?.getBoundingClientRect?.() : null
  const w = rect?.width ?? 0
  const h = rect?.height ?? 0
  if (!w || !h) return false
  const orientation = orientationView(store.viewSettings.mapAids.orientation)
  const turned = orientationPoint(store.viewSettings.mapAids.orientation, point)
  const fit = Math.min(w / orientation.width, h / orientation.height)
  const px = (w - orientation.width * fit) / 2 + turned.x * fit
  const py = (h - orientation.height * fit) / 2 + turned.y * fit
  const view = store.viewSettings.mapView
  view.scale = Math.max(1, Math.min(8, Number(scale) || 2))
  view.x = w / 2 - px * view.scale
  view.y = h / 2 - py * view.scale
  clampMapView(view)
  return true
}

// The server's zoom endpoint stores one integer zoom per seat, with no pan or fractional scale,
// so the viewer's own map view is kept in localStorage per game and viewer instead.
let mapViewSaveTimer = null
const mapViewStorageKey = () => {
  const store = useModelStore()
  const name = typeof window !== 'undefined' ? window.initData?.name ?? '' : ''
  return `NTR.mapView:${store.gameID}:${store.pov}:${name}`
}

const MAP_AID_KEYS = ['localeNumbers', 'capacities', 'objectives', 'approachBars', 'hideUnits', 'turnMoves']

export function saveMapView() {
  mapViewSaveTimer = null
  if (typeof localStorage === 'undefined') return
  const store = useModelStore()
  const view = store.viewSettings.mapView
  const aids = Object.fromEntries(MAP_AID_KEYS.map((key) => [key, store.viewSettings.mapAids[key] === true]))
  try {
    localStorage.setItem(
      mapViewStorageKey(),
      JSON.stringify({ x: view.x, y: view.y, scale: view.scale, orientation: store.viewSettings.mapAids.orientation, aids })
    )
  } catch {
    // Storage blocked or full: the map still works, it just is not remembered.
  }
}

export function scheduleMapViewSave(delay = 300) {
  if (typeof localStorage === 'undefined') return
  clearTimeout(mapViewSaveTimer)
  mapViewSaveTimer = setTimeout(saveMapView, delay)
}

export function flushMapViewSave() {
  if (mapViewSaveTimer === null) return
  clearTimeout(mapViewSaveTimer)
  saveMapView()
}

export function restoreMapView() {
  if (typeof localStorage === 'undefined') return
  let saved
  try {
    saved = JSON.parse(localStorage.getItem(mapViewStorageKey()) ?? 'null')
  } catch {
    return
  }
  if (!saved || typeof saved !== 'object') return
  const view = { x: Number(saved.x), y: Number(saved.y), scale: Number(saved.scale) }
  if (!Object.values(view).every(Number.isFinite)) return
  const store = useModelStore()
  if (ORIENTATIONS.includes(saved.orientation)) {
    store.viewSettings.mapAids.orientation = saved.orientation
  }
  if (saved.aids && typeof saved.aids === 'object') {
    for (const key of MAP_AID_KEYS) {
      if (typeof saved.aids[key] === 'boolean') store.viewSettings.mapAids[key] = saved.aids[key]
    }
  }
  const target = store.viewSettings.mapView
  Object.assign(target, view)
  clampMapView(target)
}

// The position changed: whatever was being chosen no longer applies.
function dropChoices() {
  const store = useModelStore()
  store.selection = emptySelection()
  store.draft = {}
  store.inspected = []
}

const where = (position) => (position ? `${position.locale}/${position.approach ?? ''}` : 'off')

// The units that march with a commander: those standing with it, but never the fixed battery.
function corpsUnitIds(state, commanderId) {
  const commander = state.commanders.find((candidate) => candidate.id === commanderId)
  return state.units.filter((unit) => unit.commanderId === commanderId && !unit.fixed && where(unit.position) === where(commander.position)).map((unit) => unit.id)
}

const ATTACK_PICK_STATES = [MachineState.FeintDecision, MachineState.AttackDeclaration, MachineState.Occupying]

/** A piece was clicked on the map or in the panel: pick it to attack with, or select it to command. */
function canSelectForSeat(state, seat, piece, kind) {
  if (!isFullTeam(state) || seat === undefined) return true
  if (kind === 'commander') return canSeatCommandCommander(state, seat, piece.id)
  return piece.commanderId !== undefined
    ? canSeatCommandCommander(state, seat, piece.commanderId)
    : canSeatCommandUnit(state, seat, piece)
}

export function clickPiece(id, kind) {
  const store = useModelStore()
  const state = store.engineState
  if (!store.myMove) return
  const piece = kind === 'commander' ? state.commanders.find((candidate) => candidate.id === id) : state.units.find((candidate) => candidate.id === id)
  if (!piece || piece.playerId !== store.viewerId) return
  if ([MachineState.Commanding, MachineState.EndingRide].includes(state.machineState) && !canSelectForSeat(state, store.viewerSeat, piece, kind)) return
  if (isRetreatPlanning(state, store.draft)) {
    if (kind === 'unit') selectRetreatUnit(id)
    return
  }
  if (ATTACK_PICK_STATES.includes(state.machineState)) {
    if (kind === 'unit' && attackerGroups(state, true, store.viewerSeat).some((group) => group.unitIds.includes(id))) {
      const picked = store.draft.attackers ?? []
      store.draft = { ...store.draft, attackers: picked.includes(id) ? picked.filter((other) => other !== id) : [...picked, id] }
    }
    return
  }
  // Defense, counter-attack and loss choices can be made on the map as well as in the panel.
  if (state.machineState === MachineState.DefenseResponse) {
    const choices = defenseChoices(state)
    if (kind === 'unit' && choices.unitIds.includes(id)) {
      const picked = store.draft.defendUnits ?? []
      store.draft = { ...store.draft, retreat: false, defendUnits: picked.includes(id) ? picked.filter((other) => other !== id) : [...picked, id] }
    } else if (kind === 'commander' && choices.commanderIds.includes(id)) {
      const picked = store.draft.defendCommanders ?? []
      store.draft = { ...store.draft, retreat: false, defendCommanders: picked.includes(id) ? picked.filter((other) => other !== id) : [...picked, id] }
    }
    return
  }
  if (state.machineState === MachineState.DefenseDeclaration) {
    if (kind === 'unit' && defenseLeaderCandidates(state).includes(id)) {
      const picked = store.draft.lead ?? []
      store.draft = { ...store.draft, lead: picked.includes(id) ? picked.filter((other) => other !== id) : [...picked, id] }
    }
    return
  }
  if (state.machineState === MachineState.CounterAttackDecision) {
    if (kind === 'unit' && counterCandidates(state).includes(id)) {
      const picked = store.draft.counter ?? []
      if (picked.includes(id)) store.draft = { ...store.draft, counter: picked.filter((other) => other !== id) }
      else if (picked.length < 2) store.draft = { ...store.draft, counter: [...picked, id] }
    }
    return
  }
  if (state.machineState === MachineState.ResolvingAttack) {
    const pending = state.attack?.pending?.[0]
    if (!pending) return
    if (kind === 'unit' && pending.unitIds?.includes(id)) {
      if (pending.kind === 'OddLoss') store.draft = { ...store.draft, odd: id }
      else if (pending.kind === 'Advance') {
        const picked = store.draft.advance ?? []
        store.draft = { ...store.draft, advance: picked.includes(id) ? picked.filter((other) => other !== id) : [...picked, id] }
      } else if (pending.kind === 'Regroup') {
        const commanderId = piece.commanderId
        if (commanderId) store.draft = { ...store.draft, keep: { ...(store.draft.keep ?? {}), [commanderId]: id } }
      }
    }
    return
  }
  if (state.machineState !== MachineState.Commanding) return
  const sel = store.selection
  const commanderId = kind === 'commander' ? id : piece.commanderId
  if (kind === 'unit' && sel.kind !== CommandKind.Unit && commanderId && commanderId === sel.commanderId) {
    if (piece.fixed) return
    store.selection = { ...sel, route: null, units: sel.units.includes(id) ? sel.units.filter((other) => other !== id) : [...sel.units, id] }
  } else if (kind === 'unit' && (sel.kind === CommandKind.Unit || !commanderId)) {
    store.selection = { ...emptySelection(), kind: CommandKind.Unit, commanderId: commanderId ?? null, units: [id] }
  } else if (commanderId) {
    store.selection = { ...emptySelection(), commanderId, units: corpsUnitIds(state, commanderId) }
  }
}

/** Corps / Detach / Unit Move: the same pieces, commanded another way. */
export function setCommandKind(kind) {
  const store = useModelStore()
  const sel = store.selection
  const units = kind === CommandKind.Unit ? sel.units.slice(0, 1) : kind === CommandKind.Corps && sel.commanderId ? corpsUnitIds(store.engineState, sel.commanderId) : sel.units
  store.selection = { ...sel, kind, units, threat: null, route: null }
}

export function chooseThreat(approachId) {
  const store = useModelStore()
  store.selection = { ...store.selection, route: null, threat: store.selection.threat === approachId ? null : approachId }
}

const isRetreatPlanning = (state, draft) =>
  Boolean(state) && (state.machineState === MachineState.Retreating || (state.machineState === MachineState.DefenseResponse && draft.retreat === true))

/** Pick the retreating unit whose destination the map clicks will set. */
export function selectRetreatUnit(id) {
  const store = useModelStore()
  const state = store.engineState
  if (!store.myMove || !isRetreatPlanning(state, store.draft)) return
  if (!retreatFacts(state).walkers.includes(id)) return
  store.draft = { ...store.draft, retreatUnit: id }
}

/** Send the selected retreating unit to a highlighted locale that still has room. */
export function chooseRetreatDestination(localeId) {
  const store = useModelStore()
  const state = store.engineState
  const unitId = store.draft.retreatUnit
  if (!store.myMove || !unitId || !store.draft.plan || !isRetreatPlanning(state, store.draft)) return false
  const locale = Number(localeId)
  const plan = withRetreatDestination(store.draft.plan, unitId, locale, retreatFacts(state).room)
  if (plan === store.draft.plan) return false
  store.draft = { ...store.draft, plan }
  return true
}

export function cancelRoute() {
  const store = useModelStore()
  if (store.selection.route) store.selection = { ...store.selection, route: null }
}

export function moveTo(target) {
  if (target.routes?.length > 1) {
    const store = useModelStore()
    store.selection = { ...store.selection, threat: null, route: target } // the panel asks which road
    return false
  }
  return act({ type: ActionType.Move, order: target.order, to: target.to })
}

/**
 * Play {type, ...payload} as the seat that is acting (the viewer; in a practice game whichever seat is up).
 * Saves when the acting player changes or the game ends; otherwise the move stays local and can be undone.
 */
export function act(payload) {
  const store = useModelStore()
  if (!store.myMove || store.viewSettings.showLoader) return false
  const before = store.engineState
  const teamMode = (before?.teamSize ?? 1) > 1
  const action = { ...payload, playerId: store.viewerId, at: Date.now(), ...(teamMode ? { seat: store.viewerSeat } : {}) }
  let result
  try {
    result = applyActionDetailed(before, action)
  } catch (error) {
    store.gameMessages.errorText = errorText(error.message, t)
    return false
  }
  store.gameMessages.errorText = ''
  // A move that shows its player an enemy block cannot be taken back, nor anything before it.
  store.undoStack = result.revealsInfo ? [] : [...store.undoStack, { state: before, length: store.actions.length }]
  store.engineState = result.state
  const report = combatReport(before, result)
  store.actions = [...store.actions, report ? { ...action, report } : action]
  dropChoices()
  if (isSavePoint(before, result.state)) save()
  return true
}

export function undo() {
  const store = useModelStore()
  const last = store.undoStack[store.undoStack.length - 1]
  if (!last || store.viewSettings.showLoader) return
  store.engineState = last.state
  store.actions = store.actions.slice(0, last.length)
  store.undoStack = store.undoStack.slice(0, -1)
  dropChoices()
}

// Back to the last saved position or barrier
export function reset() {
  const store = useModelStore()
  const first = store.undoStack[0]
  if (!first || store.viewSettings.showLoader) return
  store.engineState = first.state
  store.actions = store.actions.slice(0, first.length)
  store.undoStack = []
  dropChoices()
}

// The server's current players are whoever the engine says must act next
function save() {
  const store = useModelStore()
  const state = store.engineState
  const gameData = exportSave(state, store.actions)
  const usernames = store.players.map((player) => player.username)
  const payload = { gameData, turn: store.turn, phase: store.phase }
  if (IO.SUPER_USERS.includes(window.initData.name) && store.pov >= 0) payload.checkName = store.players[store.pov]?.username
  if (state.victory) {
    store.finishedGame = true
    store.victory = { winner: sideKey(sideOfSeat(state, winnerSeatsOf(state)[0])) }
    Object.assign(payload, { status: 'FINISHED' }, finishPayload(winnerSeatsOf(state), usernames))
  } else {
    const seats = handoffSeats(state)
    Object.assign(payload, { nextPlayer: seats.map((seat) => usernames[seat]), nextPlayerSeats: seats })
    store.currentPlayers = payload.nextPlayer // the banner names who acts next without waiting for a poll
  }
  const length = store.actions.length
  IO.saveGame(payload).then((saved) => {
    if (!saved) return
    store.gameData = gameData
    store.savedActions = length
    store.undoStack = []
  })
}
