<script setup>
import { useModelStore } from '../stores/NTRstore'
import { ref, computed, watch, onMounted, onUnmounted } from 'vue'
import { t } from '../i18n'
import * as view from '../js/NTRview'
import * as controller from '../js/NTRcontroller'
import { currentTurnMoves } from '../js/NTRreplay'
import { ALL_APPROACHES, BOARD_SIZE, LOCALES, ORIENTATIONS, approachLine, approachSpec, orientationView } from '../js/NTRmap'
import { orderPieces, groupGeometry, placeGroups, blockLayout, printedNear, inside, BAR_W, BAR_H, PITCH } from '../js/NTRboardLayout'
import printed from '../js/NTRprinted.json'
import { commanderDefinition } from '../js/engine/pieces.js'
import { AUSTERLITZ } from '../js/engine/austerlitz.js'
import { MachineState } from '../js/engine/index.js'
import { canSeatCommandCommander, canSeatCommandUnit, isFullTeam } from '../js/engine/teamRules.js'
import {
  moveTargets, threatTargets, setupFacts, commandersOf, sideOfSetup, localeName, approachName, draftPieces,
  attackerGroups, defenseChoices, defenseLeaderCandidates, counterCandidates, retreatFacts as retreatFactsOf, sideKey, sideOfPlayer, sideOfSeat,
} from '../js/NTRui'

const store = useModelStore()
const FILL_W = BAR_W - 1.8 // the printed bar's coloured part, 9 of its 10.8 board units
const MIN_BAR_PX = 6.5 // never draw a block thinner than this on screen, whatever the zoom

const containerRef = ref(null)
const panZoom = computed(() => store.viewSettings.mapView)
const dragState = ref({ active: false, moved: false, startX: 0, startY: 0 })
const mapUrl = view.getImage('map')
const locales = Object.values(LOCALES)
const live = computed(() => store.myMove && !store.viewSettings.showReplay)
const machine = computed(() => store.engineState?.machineState)
const commanding = computed(() => live.value && [MachineState.Commanding, MachineState.EndingRide].includes(machine.value))
const inSetup = computed(() => live.value && [MachineState.AlliedSetup, MachineState.FrenchSetup].includes(machine.value))
const retreating = computed(() => live.value && (machine.value === MachineState.Retreating || (machine.value === MachineState.DefenseResponse && store.draft.retreat === true)))
const retreatFacts = computed(() => (retreating.value && store.draft.plan ? retreatFactsOf(store.engineState) : null))
const retreatLocales = computed(() => Object.fromEntries((retreatFacts.value?.room ?? []).filter((room) => room.free > 0).map((room) => [String(room.locale), room])))
const retreatUnit = computed(() => (retreating.value ? store.draft.retreatUnit ?? null : null))
const retreatChosen = computed(() => (retreatUnit.value !== null ? String(store.draft.plan?.destinations?.[retreatUnit.value] ?? '') : ''))
const mapAids = computed(() => store.viewSettings.mapAids)
const showLocaleNumbers = computed(() => mapAids.value.localeNumbers)
const showCapacities = computed(() => mapAids.value.capacities)
const showObjectives = computed(() => mapAids.value.objectives)
const objectiveLocales = computed(() => locales.filter((locale) => locale.stars.length > 0))
const showApproachBars = computed(() => mapAids.value.approachBars)
const savingImage = ref(false)
const starColours = { blue: '#1f5fa8', green: '#1e8449', red: '#b03a2e', black: '#222222' }
const starColour = (star) => starColours[String(star).toLowerCase()] ?? '#555555'
const showTurnMoves = computed(() => mapAids.value.turnMoves)
const hideUnits = computed(() => mapAids.value.hideUnits && !inSetup.value)
const orientation = computed(() => orientationView(mapAids.value.orientation))
const viewBox = computed(() => `0 0 ${orientation.value.width} ${orientation.value.height}`)
const orientationOptions = [
  { value: 'north', key: 'map.north' },
  { value: 'allies', key: 'map.viewAllies' },
  { value: 'french', key: 'map.viewFrench' },
]
function setOrientation(value) {
  if (!ORIENTATIONS.includes(value)) return
  store.viewSettings.mapAids.orientation = value
  controller.fitMap()
  controller.scheduleMapViewSave()
}

// During deployment show the draft itself, not the printed-map set-up ghosts.
const sourcePieces = computed(() => {
  if (inSetup.value && store.draft.deploy) return draftPieces(store.engineState, store.draft.deploy)
  return store.board.units
})

// Targets come from dry runs of the engine's own checks.
const moves = computed(() => (commanding.value && hasSelection.value ? moveTargets(store.engineState, store.viewerId, store.selection).targets : new Map()))
const localeTargets = computed(() => Object.fromEntries([...moves.value.values()].filter((target) => target.to.approach === undefined).map((target) => [target.to.locale, target])))
const blockTargets = computed(() => [...moves.value.values()].filter((target) => target.to.approach !== undefined))
const hasSelection = computed(() => store.selection.commanderId || store.selection.units.length > 0)
const threats = computed(() => (commanding.value && hasSelection.value && machine.value === MachineState.Commanding ? threatTargets(store.engineState, store.viewerId, store.selection) : []))
const attackLine = computed(() => (store.engineState?.attack && !store.viewSettings.showReplay ? approachLine(store.engineState.attack.attackApproach) : null))
const setupLocales = computed(() => {
  if (!inSetup.value) return []
  return commandersOf(sideOfSetup(store.engineState)).flatMap((commander) => setupFacts(commander.id).home ?? []).map(String)
})
const setupCommanders = computed(() => (inSetup.value ? commandersOf(sideOfSetup(store.engineState)) : []))
const setupByLocale = computed(() => Object.fromEntries(setupCommanders.value.map((commander) => [String(setupFacts(commander.id).home), commander.id])))
const setupFocus = computed(() => {
  const current = store.viewSettings.setupFocus
  return setupCommanders.value.some((commander) => commander.id === current) ? current : (setupCommanders.value[0]?.id ?? null)
})
const setupFocusHome = computed(() => (setupFocus.value ? String(setupFacts(setupFocus.value).home) : ''))
const setupApproaches = computed(() => (inSetup.value && setupFocus.value ? setupFacts(setupFocus.value).approaches : []))
const setupFocusApproach = computed(() => (setupFocus.value ? store.draft.deploy?.corps?.[setupFocus.value]?.approach : undefined))
const labelledLocales = computed(() => new Set([...Object.keys(localeTargets.value).map(Number), ...(inSetup.value ? setupLocales.value.map(Number) : [])]))

// Which pieces the current decision can still name, and which are named in the draft.
const attackEligible = computed(() => {
  if (!live.value) return new Set()
  const state = store.engineState
  if ([MachineState.FeintDecision, MachineState.AttackDeclaration, MachineState.Occupying].includes(machine.value)) {
    return new Set(attackerGroups(state, machine.value !== MachineState.AttackDeclaration, store.viewerSeat).flatMap((group) => group.unitIds))
  }
  if (machine.value === MachineState.DefenseResponse) {
    const choices = defenseChoices(state)
    return new Set([...choices.unitIds, ...choices.commanderIds])
  }
  if (machine.value === MachineState.DefenseDeclaration) return new Set(defenseLeaderCandidates(state))
  if (machine.value === MachineState.CounterAttackDecision) return new Set(counterCandidates(state))
  if (machine.value === MachineState.ResolvingAttack) {
    const pending = state.attack?.pending?.[0]
    if (['Advance', 'OddLoss', 'Regroup'].includes(pending?.kind)) return new Set(pending.unitIds ?? [])
  }
  return new Set()
})
const pickedIds = computed(() => {
  const draft = store.draft
  const losses = Object.entries(draft.losses ?? {}).filter(([, steps]) => steps > 0).map(([id]) => id)
  const advance = [...(draft.advance ?? []), ...(draft.advanceCommanders ?? [])]
  const keep = Object.values(draft.keep ?? {})
  return new Set([
    ...(draft.attackers ?? []), ...(draft.leaders ?? []), ...(draft.defendUnits ?? []), ...(draft.defendCommanders ?? []),
    ...(draft.lead ?? []), ...(draft.counter ?? []), ...losses, ...advance, ...keep,
  ])
})

const polygonPoints = (locale) => locale.polygon.map(p => p.join(',')).join(' ')
const positionPoint = (position) => {
  if (!position) return null
  if (position.approach === undefined) {
    const locale = LOCALES[String(position.locale)]
    return locale ? [locale.position.x, locale.position.y] : null
  }
  const line = approachLine(position.approach)
  return [(line[0][0] + line[1][0]) / 2, (line[0][1] + line[1][1]) / 2]
}
const historyMoves = computed(() =>
  (store.historyHighlights.moves ?? [])
    .map((move) => ({ from: positionPoint(move.from), to: positionPoint(move.to) }))
    .filter((move) => move.from && move.to)
)
const turnMovePaths = computed(() => {
  if (!showTurnMoves.value) return []
  let moves = []
  try {
    moves = currentTurnMoves()
  } catch {
    moves = []
  }
  return moves
    .map((move) => {
      const from = positionPoint(move.from)
      const to = positionPoint(move.to)
      if (!from || !to) return null
      const side = sideKey(sideOfPlayer(store.engineState, move.playerId))
      return {
        from,
        to,
        color: side ? view.getMoraleColor(side) : '#6f5500',
        marker: side ? `url(#turnArrow${side === 'allied' ? 'Allied' : 'French'})` : 'url(#historyArrowHead)',
      }
    })
    .filter(Boolean)
})

const isSelected = (piece) => {
  if (retreatUnit.value !== null && piece.id === retreatUnit.value) return true
  return piece.kind === 'commander' ? piece.id === store.selection.commanderId && store.selection.kind !== 'Unit' : store.selection.units.includes(piece.id)
}
const isPicked = (piece) => pickedIds.value.has(piece.id)
const isEligible = (piece) => attackEligible.value.has(piece.id)
const leaderIds = computed(() => new Set([...(store.draft.leaders ?? []), ...(store.draft.lead ?? [])]))
const counterIds = computed(() => new Set(store.draft.counter ?? []))
const restrictTeamSelection = computed(
  () =>
    live.value &&
    isFullTeam(store.engineState) &&
    (commanding.value || [MachineState.FeintDecision, MachineState.AttackDeclaration, MachineState.Occupying].includes(machine.value))
)
const ownTeamSide = computed(() => (restrictTeamSelection.value ? sideKey(sideOfSeat(store.engineState, store.viewerSeat)) : undefined))
function pieceAvailable(piece) {
  if (!restrictTeamSelection.value || piece.side !== ownTeamSide.value) return true
  const state = store.engineState
  if (piece.kind === 'commander') return canSeatCommandCommander(state, store.viewerSeat, piece.id)
  if (piece.commanderId !== undefined) return canSeatCommandCommander(state, store.viewerSeat, piece.commanderId)
  const unit = state.units.find((candidate) => candidate.id === piece.id)
  return unit ? canSeatCommandUnit(state, store.viewerSeat, unit) : false
}
function groupAvailable(group) {
  if (!restrictTeamSelection.value || group.pieces[0]?.side !== ownTeamSide.value) return true
  const commander = group.pieces.find((piece) => piece.kind === 'commander')
  if (commander) return canSeatCommandCommander(store.engineState, store.viewerSeat, commander.id)
  return group.pieces.some(pieceAvailable)
}
const isLeader = (piece) => leaderIds.value.has(piece.id)
const isCounter = (piece) => counterIds.value.has(piece.id)
const targetId = computed(() => {
  const engineState = store.engineState
  const attack = engineState?.attack
  if (machine.value !== MachineState.AttackDeclaration || !attack || attack.defenseLeaderIds?.length !== 2) return null
  const wide = (store.draft.wide ?? true) && AUSTERLITZ.approach(attack.attackApproach).wide
  if (wide) return null
  return store.draft.target ?? attack.defenseLeaderIds[0]
})
const isTarget = (piece) => targetId.value !== null && targetId.value === piece.id
const isRevealed = (piece) => piece.kind === 'unit' && (piece.mine ? piece.seen : piece.type !== '?')
const colourOf = (piece) => view.getMoraleColor(piece.side.toLowerCase())

// A group is what the print shows: a corps (its units side by side, the commander's name beside them) or the detached units, at one place.
function splitCorps(pieces) {
  const commanders = pieces.filter((piece) => piece.kind === 'commander')
  const units = pieces.filter((piece) => piece.kind === 'unit')
  const corps = commanders.map((commander) => ({ commander, units: units.filter((unit) => unit.commanderId === commander.id) }))
  const detached = units.filter((unit) => !commanders.some((commander) => commander.id === unit.commanderId))
  return detached.length ? [...corps, { commander: null, units: detached }] : corps
}
const nameOf = (corps) => (corps.commander ? commanderDefinition(corps.commander.id).name : t('inspector.detached'))

const groups = computed(() => {
  const places = new Map()
  for (const piece of sourcePieces.value) {
    const key = `${piece.locale}|${piece.approach ?? 'r'}|${piece.side}`
    if (!places.has(key)) places.set(key, [])
    places.get(key).push(piece)
  }
  const blocking = []
  const resting = new Map() // locale -> corps groups
  for (const [key, pieces] of places) {
    const corps = splitCorps(orderPieces(pieces))
    if (pieces[0].approach === undefined) resting.set(key, { locale: pieces[0].locale, corps })
    else blocking.push({ key, pieces, corps })
  }
  const out = []
  const boxes = []
  for (const place of blocking) {
    const { line, wide } = approachSpec(place.pieces[0].approach)
    const total = place.corps.reduce((sum, corps) => sum + corps.units.length, 0)
    const layout = blockLayout(line, wide, Math.max(total, 1), LOCALES[place.pieces[0].locale].position)
    let next = 0
    const bars = []
    const commanders = []
    const labels = []
    for (const corps of place.corps) {
      const first = layout.bars[Math.min(next, layout.bars.length - 1)]
      corps.units.forEach((piece) => bars.push({ piece, ...layout.bars[next++] }))
      if (corps.commander) commanders.push({ piece: corps.commander, x: first.x, y: first.y - BAR_H / 2 })
      labels.push({ text: corps.commander ? nameOf(corps) : t('inspector.short'), side: place.pieces[0].side, x: layout.label.x, y: first.y, detached: !corps.commander })
    }
    boxes.push(layout.box)
    out.push({ key: place.key, detached: place.corps.every((corps) => !corps.commander), ids: place.pieces.map((piece) => piece.id), transform: `translate(${layout.x} ${layout.y}) rotate(${layout.angle})`, bars, commanders, labels, hit: { x: layout.hit.x - layout.hit.w / 2, y: -layout.hit.h / 2, w: layout.hit.w, h: layout.hit.h }, name: place.corps.map(nameOf).join(', '), locale: place.pieces[0].locale, pieces: place.pieces })
  }
  const byLocale = new Map()
  for (const place of resting.values()) byLocale.set(place.locale, [...(byLocale.get(place.locale) ?? []), ...place.corps])
  for (let [locale, corpsList] of byLocale) {
    // A corps in its own set-up locale stands on the printed set-up bars (the print names it; extra bars continue the row).
    const polygon = LOCALES[locale].polygon
    const printedBars = (corps) => corps.commander && String(setupFacts(corps.commander.id).home) === locale && printed.marks.find((mark) => mark[4] === 'setup' && inside(polygon, mark[0], mark[1]))
    const onPrint = corpsList.filter(printedBars)
    for (const corps of onPrint) {
      const [, , , , , x, y] = printedBars(corps)
      const n = corps.units.length
      const pieces = [corps.commander, ...corps.units]
      boxes.push({ x: x + ((n - 1) * PITCH) / 2, y, w: Math.max(n - 1, 0) * PITCH + BAR_W, h: BAR_H })
      out.push({
        key: `${locale}|r|${corps.commander.id}`, ids: pieces.map((piece) => piece.id), transform: `translate(${x} ${y})`,
        bars: corps.units.map((piece, i) => ({ piece, x: i * PITCH, y: 0 })), commanders: [{ piece: corps.commander, x: 0, y: n ? -BAR_H / 2 : 0 }],
        labels: [], hit: { x: -BAR_W / 2 - 5, y: -BAR_H / 2 - 5, w: Math.max(n - 1, 0) * PITCH + BAR_W + 10, h: BAR_H + 10 }, name: nameOf(corps), locale, pieces,
      })
    }
    corpsList = corpsList.filter((corps) => !onPrint.includes(corps))
    if (!corpsList.length) continue
    const geometries = corpsList.map((corps) => groupGeometry(corps.units.length, Boolean(corps.commander)))
    const spots = placeGroups(LOCALES[locale].polygon, LOCALES[locale].position, geometries, [...boxes, ...printedNear(printed.marks, LOCALES[locale].polygon)])
    corpsList.forEach((corps, i) => {
      const g = geometries[i]
      const pieces = [...(corps.commander ? [corps.commander] : []), ...corps.units]
      out.push({
        key: `${locale}|r|${corps.commander?.id ?? 'detached'}`, ids: pieces.map((piece) => piece.id), transform: `translate(${spots[i].x} ${spots[i].y})`,
        bars: corps.units.map((piece, n) => ({ piece, ...g.bars[n] })), commanders: corps.commander ? [{ piece: corps.commander, ...g.commander }] : [],
        detached: !corps.commander, labels: [{ text: corps.commander ? nameOf(corps) : t('inspector.short'), side: pieces[0].side, detached: !corps.commander, ...g.label }], hit: { x: -g.w / 2 - 5, y: -g.h / 2 - 5, w: g.w + 10, h: g.h + 10 }, name: nameOf(corps), locale, pieces,
      })
    })
  }
  return out
})

function groupSelected(group) {
  return group.pieces.some(isSelected)
}

function pick(group, piece) {
  if (dragState.value.moved) return
  store.inspected = group.ids
  if (inSetup.value) {
    const commanderId = piece.kind === 'commander' ? piece.id : piece.commanderId
    if (commanderId) store.viewSettings.setupFocus = commanderId
    return
  }
  controller.clickPiece(piece.id, piece.kind)
}

// Setup: clicking a commander's home locale or approach places its corps there.
function setSetupApproach(commanderId, approach) {
  if (!commanderId || !store.draft.deploy?.corps?.[commanderId]) return
  const draft = store.draft.deploy
  store.draft = {
    ...store.draft,
    deploy: { ...draft, corps: { ...draft.corps, [commanderId]: { ...draft.corps[commanderId], approach } } },
  }
  store.viewSettings.setupFocus = commanderId
}
function pickSetupLocale(id) {
  const commanderId = setupByLocale.value[String(id)]
  if (commanderId) setSetupApproach(commanderId, undefined)
}
function pickSetupApproach(id) {
  if (setupFocus.value) setSetupApproach(setupFocus.value, id)
}
function pickLocaleOrSetup(id) {
  if (inSetup.value) pickSetupLocale(id)
  else if (retreating.value) pickRetreatLocale(id)
  else pickLocale(id)
}
function pickRetreatLocale(id) {
  if (!dragState.value.moved) controller.chooseRetreatDestination(id)
}
const localeClickable = (id) => Boolean(localeTargets.value[id] || (inSetup.value && setupByLocale.value[String(id)]) || retreatLocales.value[String(id)])
const localeAria = (id) => {
  if (retreatLocales.value[String(id)]) return t('map.retreatHere') + ' ' + localeName(Number(id))
  if (localeTargets.value[id]) return t('map.moveHere') + ' ' + localeName(Number(id))
  if (inSetup.value && setupByLocale.value[String(id)]) return t('setup.stand') + ' ' + localeName(Number(id))
  return undefined
}

// Clicking a group (rather than one bar) selects its commander's corps, or the first unit of a detached group.
function pickGroup(group) {
  const lead = group.pieces.find((piece) => piece.kind === 'commander') ?? group.pieces.find((piece) => pieceAvailable(piece)) ?? group.pieces[0]
  if (inSetup.value) {
    const commanderId = group.pieces.find((piece) => piece.kind === 'commander')?.id ?? lead.commanderId
    if (commanderId) store.viewSettings.setupFocus = commanderId
    store.inspected = group.ids
    return
  }
  pick(group, lead)
}

function pickTarget(target) {
  if (!dragState.value.moved) controller.moveTo(target)
}

function pickLocale(id) {
  const target = localeTargets.value[id]
  if (target) pickTarget(target)
}

function pickThreat(id) {
  if (!dragState.value.moved) controller.chooseThreat(id)
}

function handleBackgroundClick() {
  if (!dragState.value.moved) controller.clearSelection()
}

function handlePointerDown(event) {
  if (!event.isPrimary || (event.button !== 0 && event.button !== 1)) return
  // At fit the whole board is visible; only zoomed-in views pan, so a click never drags the board off screen.
  if (panZoom.value.scale <= 1) return
  dragState.value = { active: true, moved: false, startX: event.clientX, startY: event.clientY, startPanX: panZoom.value.x, startPanY: panZoom.value.y }
}

function handlePointerMove(event) {
  if (!dragState.value.active || !event.isPrimary) return
  const dx = event.clientX - dragState.value.startX
  const dy = event.clientY - dragState.value.startY
  if (Math.abs(dx) + Math.abs(dy) > 4) dragState.value.moved = true
  panZoom.value.x = dragState.value.startPanX + dx
  panZoom.value.y = dragState.value.startPanY + dy
  controller.clampMapView(panZoom.value)
}

function handlePointerUp() {
  dragState.value.active = false
}

function handleWheel(event) {
  event.preventDefault()
  controller.zoomMap(event.deltaY > 0 ? 0.9 : 1.1, event.clientX, event.clientY)
}

let stopMapViewWatch = null
let stopMapAidsWatch = null
let containerObserver = null
onMounted(() => {
  measure()
  controller.restoreMapView()
  if (typeof ResizeObserver !== 'undefined' && containerRef.value) {
    containerObserver = new ResizeObserver(measure)
    containerObserver.observe(containerRef.value)
  }
  stopMapViewWatch = watch(panZoom, () => controller.scheduleMapViewSave(), { deep: true })
  stopMapAidsWatch = watch(mapAids, () => controller.scheduleMapViewSave(), { deep: true })
  window.addEventListener('resize', measure)
  window.addEventListener('beforeunload', controller.flushMapViewSave)
  window.addEventListener('pointermove', handlePointerMove)
  window.addEventListener('pointerup', handlePointerUp)
  window.addEventListener('pointercancel', handlePointerUp)
})

onUnmounted(() => {
  stopMapViewWatch?.()
  stopMapAidsWatch?.()
  containerObserver?.disconnect()
  controller.flushMapViewSave()
  window.removeEventListener('resize', measure)
  window.removeEventListener('beforeunload', controller.flushMapViewSave)
  window.removeEventListener('pointermove', handlePointerMove)
  window.removeEventListener('pointerup', handlePointerUp)
  window.removeEventListener('pointercancel', handlePointerUp)
})

// Outlines stay a few screen pixels wide at any zoom: stroke widths are in board units, so CSS multiplies this by the pixels it wants.
const mapWidth = ref(600)
const mapHeight = ref(400)
const fitScale = computed(() =>
  Math.min(mapWidth.value / orientation.value.width, mapHeight.value / orientation.value.height)
)
const unitsPerPixel = computed(() => 1 / (fitScale.value * panZoom.value.scale))
// Blocks are drawn at the printed map's size, which is only ~1px wide at fit zoom. Scale groups up on screen
// until a bar is legible, keeping the map position exact; zooming in gradually shrinks the boost to 1.
const pieceScale = computed(() => Math.max(1, MIN_BAR_PX / (BAR_W / unitsPerPixel.value)))
const groupPx = computed(() => unitsPerPixel.value / pieceScale.value)
const measure = () => {
  mapWidth.value = containerRef.value?.clientWidth || 600
  mapHeight.value = containerRef.value?.clientHeight || 400
  controller.clampMapView(panZoom.value)
}

function scaleTransform(group) {
  const scale = pieceScale.value
  if (scale <= 1.001) return undefined
  const cx = group.hit.x + group.hit.w / 2
  const cy = group.hit.y + group.hit.h / 2
  return `translate(${cx} ${cy}) scale(${scale}) translate(${-cx} ${-cy})`
}

const transform = computed(() => `translate(${panZoom.value.x}px, ${panZoom.value.y}px) scale(${panZoom.value.scale})`)

function localeTooltip(locale) {
  const info = AUSTERLITZ.locale(Number(locale.id))
  const parts = [localeName(info.id), `${t('map.capacity')} ${info.capacity}`]
  if (info.stars.length) parts.push(`★ ${t('map.objective')}`)
  return parts.join(' · ')
}

function panToLocale(locale) {
  controller.panMapToPoint(locale.position, Math.max(2, panZoom.value.scale))
}

async function saveBoardImage() {
  const svg = containerRef.value?.querySelector('svg')
  if (!svg || savingImage.value) return
  savingImage.value = true
  let objectUrl
  try {
    const outputScale = Math.min(1, 2400 / orientation.value.width)
    const clone = svg.cloneNode(true)
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
    clone.setAttribute('width', String(orientation.value.width))
    clone.setAttribute('height', String(orientation.value.height))
    clone.style.width = `${orientation.value.width}px`
    clone.style.height = `${orientation.value.height}px`
    clone.style.transform = 'none'
    clone.style.setProperty('--px', String(1 / outputScale))
    clone.style.setProperty('--gpx', String(1 / outputScale))
    clone.querySelectorAll('image').forEach((image) => {
      const href = image.getAttribute('href') || image.getAttribute('xlink:href')
      if (href) image.setAttribute('href', new URL(href, document.baseURI).href)
    })
    const style = document.createElementNS('http://www.w3.org/2000/svg', 'style')
    style.textContent = [...document.styleSheets]
      .flatMap((sheet) => {
        try {
          return [...sheet.cssRules].map((rule) => rule.cssText)
        } catch {
          return []
        }
      })
      .join('\n')
    clone.insertBefore(style, clone.firstChild)
    const svgBlob = new Blob([new XMLSerializer().serializeToString(clone)], { type: 'image/svg+xml;charset=utf-8' })
    objectUrl = URL.createObjectURL(svgBlob)
    const image = new Image()
    await new Promise((resolve, reject) => {
      image.onload = resolve
      image.onerror = reject
      image.src = objectUrl
    })
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(orientation.value.width * outputScale)
    canvas.height = Math.round(orientation.value.height * outputScale)
    const context = canvas.getContext('2d')
    context.fillStyle = '#d4eafd'
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
    const link = document.createElement('a')
    link.href = canvas.toDataURL('image/png')
    link.download = `ntr-board-${store.gameID || 'game'}.png`
    link.click()
  } catch (error) {
    console.error('Could not save board image', error)
  } finally {
    if (objectUrl) URL.revokeObjectURL(objectUrl)
    savingImage.value = false
  }
}
</script>

<template>
  <div id="mapArea" ref="containerRef" class="mapContainer" :class="{ pannable: panZoom.scale > 1, rotated: mapAids.orientation !== 'north' }" @pointerdown="handlePointerDown" @wheel="handleWheel">
    <svg class="mapSvg" :style="{ transform, transformOrigin: '0 0', '--px': unitsPerPixel, '--gpx': groupPx, touchAction: panZoom.scale > 1 ? 'none' : 'auto' }" :viewBox="viewBox" preserveAspectRatio="xMidYMid meet">
      <defs>
        <marker id="historyArrowHead" viewBox="0 0 6 6" refX="5" refY="3" markerWidth="3.5" markerHeight="3.5" orient="auto">
          <path d="M0,0 L6,3 L0,6 z" fill="#ffd700" stroke="#6f5500" stroke-width="0.6" />
        </marker>
        <marker id="turnArrowAllied" viewBox="0 0 6 6" refX="5" refY="3" markerWidth="3.5" markerHeight="3.5" orient="auto">
          <path d="M0,0 L6,3 L0,6 z" fill="#ad2d2a" stroke="#5c1110" stroke-width="0.6" />
        </marker>
        <marker id="turnArrowFrench" viewBox="0 0 6 6" refX="5" refY="3" markerWidth="3.5" markerHeight="3.5" orient="auto">
          <path d="M0,0 L6,3 L0,6 z" fill="#0060a8" stroke="#002f53" stroke-width="0.6" />
        </marker>
      </defs>
      <g :transform="orientation.transform">
      <image class="mapImage" :href="mapUrl" x="0" y="0" :width="BOARD_SIZE.width" :height="BOARD_SIZE.height" @click="handleBackgroundClick" />

      <g v-if="showApproachBars" class="approachBarsAid" aria-hidden="true">
        <line
          v-for="approach in ALL_APPROACHES"
          :key="'aid-' + approach.key"
          :class="{ impassable: approach.impassable }"
          :x1="approach.line[0][0]" :y1="approach.line[0][1]" :x2="approach.line[1][0]" :y2="approach.line[1][1]"
        />
      </g>

      <!-- Locales: click targets over the printed map; outlined only where the engine accepts a destination -->
      <g class="locales">
        <polygon
          v-for="locale in locales"
          :key="locale.id"
          :points="polygonPoints(locale)"
          class="locale"
          :class="{ moveTarget: localeTargets[locale.id] && !localeTargets[locale.id].road, roadTarget: localeTargets[locale.id]?.road, retreatTarget: retreatLocales[locale.id], retreatChosen: retreatChosen !== '' && retreatChosen === String(locale.id), setupLocale: setupLocales.includes(locale.id), setupFocusedLocale: inSetup && setupFocusHome === String(locale.id), historyGlow: store.historyHighlights.locales.includes(String(locale.id)) }"
          :tabindex="localeClickable(locale.id) ? 0 : undefined"
          :role="localeClickable(locale.id) ? 'button' : undefined"
          :aria-label="localeAria(locale.id)"
          @click.stop="pickLocaleOrSetup(locale.id)"
          @keydown.enter.prevent="pickLocaleOrSetup(locale.id)"
          @keydown.space.prevent="pickLocaleOrSetup(locale.id)"
        >
          <title>{{ localeTooltip(locale) }}</title>
        </polygon>
        <text
          v-for="locale in locales"
          v-show="labelledLocales.has(Number(locale.id))"
          :key="'label-' + locale.id"
          class="localeLabel"
          :x="locale.position.x"
          :y="locale.position.y - 75"
          :transform="`rotate(${-orientation.angle} ${locale.position.x} ${locale.position.y - 75})`"
          text-anchor="middle"
          tabindex="0"
          role="button"
          :aria-label="localeName(Number(locale.id))"
          @click.stop="panToLocale(locale)"
          @keydown.enter.prevent="panToLocale(locale)"
          @keydown.space.prevent="panToLocale(locale)"
        >{{ localeName(Number(locale.id)) }}</text>
      </g>

      <g v-if="showObjectives" class="objectiveStars" aria-hidden="true">
        <g
          v-for="locale in objectiveLocales"
          :key="'objective-' + locale.id"
          :transform="`translate(${locale.position.x} ${locale.position.y - 30 * unitsPerPixel}) rotate(${-orientation.angle})`"
        >
          <text
            v-for="(star, index) in locale.stars"
            :key="star + index"
            class="objectiveStar"
            :x="(index - (locale.stars.length - 1) / 2) * 18 * unitsPerPixel"
            :fill="starColour(star)"
            text-anchor="middle"
          >★</text>
        </g>
      </g>

      <g v-if="showLocaleNumbers || showCapacities" class="localeAids" aria-hidden="true">
        <g
          v-for="locale in locales"
          :key="'aid-locale-' + locale.id"
          :transform="`translate(${locale.position.x} ${locale.position.y + 26 * unitsPerPixel}) rotate(${-orientation.angle})`"
        >
          <g v-if="showLocaleNumbers">
            <rect class="aidBox" :x="-17 * unitsPerPixel" :y="-12 * unitsPerPixel" :width="34 * unitsPerPixel" :height="24 * unitsPerPixel" :rx="5 * unitsPerPixel" />
            <text class="aidText" text-anchor="middle" dy="0.35em">{{ locale.id }}</text>
          </g>
          <g v-if="showCapacities" :transform="`translate(0 ${showLocaleNumbers ? 27 * unitsPerPixel : 0})`">
            <rect class="aidBox capacity" :x="-13 * unitsPerPixel" :y="-11 * unitsPerPixel" :width="26 * unitsPerPixel" :height="22 * unitsPerPixel" :rx="4 * unitsPerPixel" />
            <text class="aidText" text-anchor="middle" dy="0.35em">{{ locale.capacity }}</text>
          </g>
        </g>
      </g>

      <!-- Approaches where a corps may block -->
      <g class="approaches">
        <g
          v-for="target in blockTargets"
          :key="'b' + target.to.approach"
          class="approachTarget block" tabindex="0" role="button" :aria-label="t('map.blockHere') + ' ' + approachName(target.to.approach)"
          @click.stop="pickTarget(target)" @keydown.enter.prevent="pickTarget(target)" @keydown.space.prevent="pickTarget(target)"
        >
          <line :x1="approachLine(target.to.approach)[0][0]" :y1="approachLine(target.to.approach)[0][1]" :x2="approachLine(target.to.approach)[1][0]" :y2="approachLine(target.to.approach)[1][1]" class="approachHit" />
          <line :x1="approachLine(target.to.approach)[0][0]" :y1="approachLine(target.to.approach)[0][1]" :x2="approachLine(target.to.approach)[1][0]" :y2="approachLine(target.to.approach)[1][1]" class="approachLine" />
          <title>{{ approachName(target.to.approach) }}</title>
        </g>
      </g>

      <g v-if="store.historyHighlights.approaches.length" class="historyApproaches" aria-hidden="true">
        <line v-for="id in store.historyHighlights.approaches" :key="'history-approach-' + id" :x1="approachLine(id)[0][0]" :y1="approachLine(id)[0][1]" :x2="approachLine(id)[1][0]" :y2="approachLine(id)[1][1]" class="historyApproachLine" />
      </g>

      <!-- Setup: the focused corps can stand in reserve (its home locale) or block one of its approaches -->
      <g v-if="setupApproaches.length" class="approaches setupApproaches">
        <g
          v-for="id in setupApproaches"
          :key="'setup-' + id"
          class="approachTarget setupApproach" :class="{ chosen: setupFocusApproach === id }" tabindex="0" role="button" :aria-label="t('setup.stand') + ' ' + approachName(id)"
          @click.stop="pickSetupApproach(id)" @keydown.enter.prevent="pickSetupApproach(id)" @keydown.space.prevent="pickSetupApproach(id)"
        >
          <line :x1="approachLine(id)[0][0]" :y1="approachLine(id)[0][1]" :x2="approachLine(id)[1][0]" :y2="approachLine(id)[1][1]" class="approachHit" />
          <line :x1="approachLine(id)[0][0]" :y1="approachLine(id)[0][1]" :x2="approachLine(id)[1][0]" :y2="approachLine(id)[1][1]" class="approachLine" />
          <title>{{ approachName(id) }}</title>
        </g>
      </g>

      <!-- Blocks and commanders: own faces open, the enemy's hidden (the plain back of the block) unless shown -->
      <g v-if="!hideUnits" class="pieces">
        <g
          v-for="group in groups" :key="group.key" class="group" :class="{ selected: groupSelected(group), detached: group.detached, unavailable: !groupAvailable(group) }" :transform="group.transform"
          :tabindex="groupAvailable(group) ? 0 : undefined" :role="groupAvailable(group) ? 'button' : undefined" :aria-disabled="groupAvailable(group) ? undefined : 'true'" :aria-label="group.name + ' · ' + localeName(Number(group.locale))"
          @click.stop="groupAvailable(group) && pickGroup(group)" @keydown.enter.prevent="groupAvailable(group) && pickGroup(group)" @keydown.space.prevent="groupAvailable(group) && pickGroup(group)" @focus="groupAvailable(group) && (store.inspected = group.ids)"
        >
          <title>{{ group.name }} · {{ localeName(Number(group.locale)) }}</title>
          <g :transform="scaleTransform(group)">
            <rect class="groupHit" :x="group.hit.x" :y="group.hit.y" :width="group.hit.w" :height="group.hit.h" rx="4" />
            <g v-for="bar in group.bars" :key="bar.piece.id" class="unit" :class="{ unavailable: !pieceAvailable(bar.piece) }" @click.stop="pieceAvailable(bar.piece) && pick(group, bar.piece)">
              <rect class="bar" :class="{ selected: isSelected(bar.piece), picked: isPicked(bar.piece), attackPick: isEligible(bar.piece), attackPicked: isEligible(bar.piece) && isPicked(bar.piece), attackLeader: isLeader(bar.piece), attackCounter: isCounter(bar.piece), attackTarget: isTarget(bar.piece), unavailable: !pieceAvailable(bar.piece), historyGlow: store.historyHighlights.unitIds.includes(bar.piece.id) }" :x="bar.x - FILL_W / 2" :y="bar.y - BAR_H / 2" :width="FILL_W" :height="BAR_H" rx="1.5" :fill="colourOf(bar.piece)" />
              <circle v-if="bar.piece.moved" class="markMoved" :cx="bar.x" :cy="bar.y - 22" r="4.5" />
              <circle v-if="isRevealed(bar.piece)" class="markRevealed" :cx="bar.x" :cy="bar.y" r="4.5" />
              <rect v-if="bar.piece.fixed" class="markFixed" :x="bar.x - FILL_W / 2" :y="bar.y + BAR_H / 2 - 11" :width="FILL_W" height="10" rx="2" />
            </g>
            <circle v-for="commander in group.commanders" :key="commander.piece.id" class="commander" :class="{ selected: isSelected(commander.piece), attackPick: isEligible(commander.piece), attackPicked: isEligible(commander.piece) && isPicked(commander.piece), attackLeader: isLeader(commander.piece), attackCounter: isCounter(commander.piece), attackTarget: isTarget(commander.piece), unavailable: !pieceAvailable(commander.piece), historyGlow: store.historyHighlights.commanderIds.includes(commander.piece.id) }" :cx="commander.x" :cy="commander.y" r="11" :fill="colourOf(commander.piece)" @click.stop="pieceAvailable(commander.piece) && pick(group, commander.piece)"><title>{{ nameOf({ commander: commander.piece }) }}</title></circle>
            <text v-for="label in group.labels" :key="label.text + label.y" class="groupName" :class="{ detachedName: label.detached }" :transform="`translate(${label.x} ${label.y}) rotate(${-90 - orientation.angle})`" text-anchor="middle" :fill="view.getMoraleColor(label.side.toLowerCase())">{{ label.text }}</text>
          </g>
        </g>
      </g>

      <g v-if="turnMovePaths.length" class="turnMoves" aria-hidden="true">
        <line
          v-for="(move, index) in turnMovePaths"
          :key="'turn-move-' + index"
          class="turnMoveLine"
          :style="{ stroke: move.color }"
          :x1="move.from[0]" :y1="move.from[1]" :x2="move.to[0]" :y2="move.to[1]"
          :marker-end="move.marker"
        />
      </g>

      <g v-if="historyMoves.length" class="historyMoves" aria-hidden="true">
        <line
          v-for="(move, index) in historyMoves"
          :key="'history-move-' + index"
          class="historyMoveLine"
          :x1="move.from[0]" :y1="move.from[1]" :x2="move.to[0]" :y2="move.to[1]"
          marker-end="url(#historyArrowHead)"
        />
      </g>

      <line v-if="attackLine" class="attackLine" :x1="attackLine[0][0]" :y1="attackLine[0][1]" :x2="attackLine[1][0]" :y2="attackLine[1][1]" />

      <!-- Threats lie over the blocks: a gun on the approach would cover the middle of the line -->
      <g class="approaches">
        <g
          v-for="id in threats"
          :key="'t' + id"
          class="approachTarget threat" :class="{ chosen: store.selection.threat === id }" tabindex="0" role="button" :aria-label="t('map.threatHere') + ' ' + approachName(id)"
          @click.stop="pickThreat(id)" @keydown.enter.prevent="pickThreat(id)" @keydown.space.prevent="pickThreat(id)"
        >
          <line :x1="approachLine(id)[0][0]" :y1="approachLine(id)[0][1]" :x2="approachLine(id)[1][0]" :y2="approachLine(id)[1][1]" class="approachHit" />
          <line :x1="approachLine(id)[0][0]" :y1="approachLine(id)[0][1]" :x2="approachLine(id)[1][0]" :y2="approachLine(id)[1][1]" class="approachLine" />
          <title>{{ approachName(id) }}</title>
        </g>
      </g>
      </g>
    </svg>
    <details class="mapTools" @pointerdown.stop @wheel.stop>
      <summary>{{ t('map.tools') }}</summary>
      <div class="orientationRow" role="group" :aria-label="t('map.orientation')">
        <button
          v-for="option in orientationOptions"
          :key="option.value"
          type="button"
          class="orientationButton"
          :class="{ on: mapAids.orientation === option.value }"
          :aria-pressed="mapAids.orientation === option.value"
          @click="setOrientation(option.value)"
        >{{ t(option.key) }}</button>
      </div>
      <label><input v-model="store.viewSettings.mapAids.localeNumbers" type="checkbox" /> {{ t('map.localeNumbers') }}</label>
      <label><input v-model="store.viewSettings.mapAids.capacities" type="checkbox" /> {{ t('map.capacities') }}</label>
      <label><input v-model="store.viewSettings.mapAids.objectives" type="checkbox" /> {{ t('map.objectives') }}</label>
      <label><input v-model="store.viewSettings.mapAids.approachBars" type="checkbox" /> {{ t('map.approachBars') }}</label>
      <label><input v-model="store.viewSettings.mapAids.turnMoves" type="checkbox" /> {{ t('map.turnMoves') }}</label>
      <label :class="{ disabled: inSetup }"><input v-model="store.viewSettings.mapAids.hideUnits" type="checkbox" :disabled="inSetup" /> {{ t('map.hideUnits') }}</label>
      <button type="button" class="saveImageButton" :disabled="savingImage" @click="saveBoardImage">{{ savingImage ? t('map.savingImage') : t('map.saveImage') }}</button>
    </details>
    <div v-if="!inSetup" class="mapLegend" aria-hidden="true">
      <span><i class="swatch move"></i>{{ t('map.legendMove') }}</span>
      <span><i class="swatch road"></i>{{ t('map.legendRoad') }}</span>
      <span><i class="swatch block"></i>{{ t('map.legendBlock') }}</span>
      <span><i class="swatch threat"></i>{{ t('map.legendThreat') }}</span>
    </div>
  </div>
</template>

<style scoped>
.mapContainer {
  position: relative;
  width: 100%;
  height: var(--map-height);
  background: #d4eafd;
  overflow: hidden;
  border: 1px solid #bdc3c7;
}
.mapContainer.rotated { height: auto; aspect-ratio: 6600 / 5100; }
/* the printed board's grey edge, kept when zoomed in */
.mapContainer::after { content: ''; position: absolute; inset: 0; box-shadow: inset 0 0 0 4px #a9a9ab; pointer-events: none; }
.mapContainer.pannable { cursor: grab; }
.mapContainer.pannable:active { cursor: grabbing; }

.mapSvg { width: 100%; height: 100%; cursor: default; }
.mapImage { filter: saturate(.58) brightness(1.05) contrast(.96); }

.approachBarsAid line { stroke: rgba(28, 28, 28, .18); stroke-width: calc(7 * var(--px)); stroke-linecap: round; pointer-events: none; }
.approachBarsAid line.impassable { stroke: rgba(122, 35, 35, .26); }
.aidBox { fill: rgba(255, 249, 233, .93); stroke: #8a7b5c; stroke-width: calc(1.2 * var(--px)); pointer-events: none; }
.aidBox.capacity { fill: rgba(255, 255, 255, .9); }
.aidText { font-family: Arial, sans-serif; font-size: calc(12 * var(--px) * 1px); font-weight: bold; fill: #1c1c1c; pointer-events: none; }
.mapTools {
  position: absolute;
  top: 8px;
  right: 8px;
  z-index: 2;
  min-width: 154px;
  padding: 4px 8px;
  border: 1px solid rgba(170, 155, 119, .9);
  border-radius: 4px;
  background: rgba(255, 249, 233, .95);
  color: #302f27;
  font-size: 12px;
  text-align: left;
  box-shadow: 0 1px 4px rgba(0, 0, 0, .15);
}
.mapTools summary { cursor: pointer; font-weight: bold; list-style: none; user-select: none; }
.mapTools summary::-webkit-details-marker { display: none; }
.mapTools summary::after { content: ' ▾'; float: right; }
.mapTools[open] summary::after { content: ' ▴'; }
.mapTools label { display: flex; align-items: center; gap: 5px; padding: 2px 0; cursor: pointer; white-space: nowrap; }
.mapTools label.disabled { opacity: .55; cursor: default; }
.mapTools input { margin: 0; accent-color: #177daf; }
.mapTools summary:focus-visible, .mapTools input:focus-visible, .orientationButton:focus-visible { outline: 2px solid #177daf; outline-offset: 2px; }
.orientationRow { display: flex; gap: 2px; margin: 4px 0 5px; padding: 2px; border: 1px solid #c4b894; border-radius: 4px; background: #f0e8d5; }
.orientationButton { flex: 1; padding: 2px 4px; border: 0; border-radius: 3px; background: transparent; color: #302f27; font: inherit; font-size: 11px; cursor: pointer; }
.orientationButton:hover { background: #e3d8be; }
.orientationButton.on { background: #fff9e9; font-weight: bold; box-shadow: inset 0 0 0 1px #8a7b5c; }
.saveImageButton { width: 100%; margin-top: 5px; padding: 3px 4px; border: 1px solid #8a7b5c; border-radius: 3px; background: #fff9e9; color: #302f27; font: inherit; font-size: 11px; cursor: pointer; }
.saveImageButton:hover:not(:disabled) { background: #e3d8be; }
.saveImageButton:disabled { opacity: .6; cursor: default; }
.saveImageButton:focus-visible { outline: 2px solid #177daf; outline-offset: 2px; }

.locale {
  fill: transparent;
  stroke: transparent;
  pointer-events: none;
}
.locale:hover { stroke: none; }

/* Outlines are thin, solid and the same on screen at any zoom; only hover/focus tints, so printed names stay readable. */
.locale.moveTarget, .locale.roadTarget, .locale.setupLocale { stroke-width: calc(2 * var(--px)); }
.locale.moveTarget { stroke: #1e8449; cursor: pointer; pointer-events: all; }
.locale.roadTarget { stroke: #1f6fa5; stroke-dasharray: calc(9 * var(--px)) calc(5 * var(--px)); cursor: pointer; pointer-events: all; } /* road march: dashed; move: solid; threat: dotted red line */
.locale.retreatTarget { stroke: #8e44ad; cursor: pointer; pointer-events: all; }
.locale.retreatChosen { stroke-width: calc(4 * var(--px)); fill: rgba(142, 68, 173, 0.22); }
.locale.setupLocale { stroke: #b76400; stroke-width: calc(1.5 * var(--px)); pointer-events: all; cursor: pointer; }
.locale.setupLocale:hover { fill: rgba(183, 100, 0, 0.12); }
.locale.setupFocusedLocale { stroke-width: calc(3 * var(--px)); fill: rgba(183, 100, 0, 0.08); }
.setupApproach .approachLine { stroke: #b76400; stroke-width: calc(5 * var(--px)); stroke-dasharray: calc(12 * var(--px)) calc(6 * var(--px)); stroke-linecap: butt; }
.setupApproach .approachLine { pointer-events: none; }
.setupApproach.chosen .approachLine { stroke: #7a4300; }
.locale.moveTarget:hover, .locale.moveTarget:focus { fill: rgba(30, 132, 73, 0.18); }
.locale.roadTarget:hover, .locale.roadTarget:focus { fill: rgba(31, 111, 165, 0.18); }
.locale.retreatTarget:hover, .locale.retreatTarget:focus { fill: rgba(142, 68, 173, 0.18); }
.locale:focus { outline: none; stroke: #000; stroke-width: calc(3 * var(--px)); }
.localeLabel { font-family: Arial, sans-serif; font-size: calc(11 * var(--px) * 1px); font-weight: bold; fill: #1c1c1c; paint-order: stroke; stroke: rgba(255, 255, 255, 0.92); stroke-width: calc(3.5 * var(--px)); stroke-linejoin: round; pointer-events: all; cursor: pointer; }
.localeLabel:hover, .localeLabel:focus { fill: #8e5400; outline: none; }
.objectiveStar { font-family: Arial, sans-serif; font-size: calc(15 * var(--px) * 1px); paint-order: stroke; stroke: rgba(255, 255, 255, 0.92); stroke-width: calc(3.5 * var(--px)); stroke-linejoin: round; pointer-events: none; }

.approachTarget { cursor: pointer; }
.approachTarget:focus { outline: none; }
.approachHit { stroke: transparent; stroke-width: calc(18 * var(--px)); stroke-linecap: round; }
.approachLine { fill: none; stroke-width: calc(2.5 * var(--px)); stroke-linecap: round; pointer-events: none; }
.approachTarget.block .approachLine { stroke: #0b4d27; stroke-width: calc(5 * var(--px)); stroke-dasharray: calc(14 * var(--px)) calc(6 * var(--px)); stroke-linecap: butt; }
.approachTarget.threat .approachLine { stroke: #c0392b; stroke-dasharray: 0.1 calc(10 * var(--px)); stroke-width: calc(6 * var(--px)); }
.approachTarget.threat.chosen .approachLine { stroke: #000; stroke-width: calc(3.5 * var(--px)); }
.attackLine { stroke: #c0392b; stroke-width: calc(4 * var(--px)); stroke-linecap: round; pointer-events: none; }
.approachTarget:focus .approachLine { stroke: #000; stroke-width: calc(3.5 * var(--px)); }
.group { cursor: pointer; }
.group.unavailable { opacity: .5; cursor: default; }
.group.unavailable .groupHit, .group.unavailable .unit, .group.unavailable .commander { pointer-events: none; }
.unit.unavailable, .commander.unavailable { opacity: .5; pointer-events: none; }
.group:focus { outline: none; }
.groupHit { fill: transparent; stroke: transparent; stroke-width: calc(2.5 * var(--gpx)); }
.group.detached .groupHit { fill: rgba(255, 255, 255, 0.35); stroke: #222; stroke-width: calc(2.5 * var(--gpx)); stroke-dasharray: calc(7 * var(--gpx)) calc(5 * var(--gpx)); }
.group.selected .groupHit { stroke: #e67e22; stroke-width: calc(3.2 * var(--gpx)); stroke-dasharray: none; }
.group:focus .groupHit { stroke: #000; }
.bar { stroke: rgba(18, 18, 18, .82); stroke-width: calc(1.3 * var(--gpx)); filter: drop-shadow(0 calc(1 * var(--gpx)) calc(1.2 * var(--gpx)) rgba(0, 0, 0, .45)); }
.bar.selected { stroke: #ff9f1a; stroke-width: calc(3 * var(--gpx)); }
.bar.picked { stroke: #8e44ad; stroke-width: calc(3 * var(--gpx)); }
.bar.attackPick { stroke: rgba(255, 255, 255, .98); stroke-width: calc(4 * var(--gpx)); filter: drop-shadow(0 0 calc(2.5 * var(--gpx)) #ffd400); }
.bar.attackPicked { stroke: #ffd400; stroke-width: calc(5 * var(--gpx)); }
.bar.attackLeader { stroke: #16a085; stroke-width: calc(5 * var(--gpx)); filter: drop-shadow(0 0 calc(2.5 * var(--gpx)) #16a085); }
.bar.attackCounter { stroke: #e67e22; stroke-width: calc(5 * var(--gpx)); filter: drop-shadow(0 0 calc(2.5 * var(--gpx)) #e67e22); }
.bar.attackTarget { stroke: #c0392b; stroke-width: calc(5 * var(--gpx)); filter: drop-shadow(0 0 calc(2.5 * var(--gpx)) #c0392b); }
.commander { stroke: #fff; stroke-width: calc(1.8 * var(--gpx)); filter: drop-shadow(0 calc(1 * var(--gpx)) calc(1.2 * var(--gpx)) rgba(0, 0, 0, .45)); }
.commander.selected { stroke: #ff9f1a; stroke-width: calc(3 * var(--gpx)); }
.commander.attackPick { stroke: #fff; stroke-width: calc(4 * var(--gpx)); filter: drop-shadow(0 0 calc(2.5 * var(--gpx)) #ffd400); }
.commander.attackPicked { stroke: #ffd400; stroke-width: calc(5 * var(--gpx)); }
.commander.attackLeader { stroke: #16a085; stroke-width: calc(5 * var(--gpx)); filter: drop-shadow(0 0 calc(2.5 * var(--gpx)) #16a085); }
.commander.attackCounter { stroke: #e67e22; stroke-width: calc(5 * var(--gpx)); filter: drop-shadow(0 0 calc(2.5 * var(--gpx)) #e67e22); }
.commander.attackTarget { stroke: #c0392b; stroke-width: calc(5 * var(--gpx)); filter: drop-shadow(0 0 calc(2.5 * var(--gpx)) #c0392b); }
.groupName { font-family: Georgia, serif; font-style: italic; font-weight: bold; font-size: 20px; pointer-events: none; paint-order: stroke; stroke: rgba(255, 255, 255, .92); stroke-width: calc(3.2 * var(--gpx)); stroke-linejoin: round; }
.groupName.detachedName { font-style: normal; font-weight: bold; font-size: 26px; stroke-width: calc(4 * var(--gpx)); }
.markMoved { fill: #111; stroke: #fff; stroke-width: calc(1 * var(--gpx)); }
.markRevealed { fill: #fff; stroke: #111; stroke-width: calc(1.2 * var(--gpx)); }
.markFixed { fill: #f3d36a; stroke: #111; stroke-width: calc(1 * var(--gpx)); }

.locale.historyGlow {
  stroke: #ffd700;
  stroke-width: calc(4 * var(--px));
  animation: historyGlow 0.6s infinite alternate;
}
.historyApproachLine {
  fill: none;
  stroke: #ffd700;
  stroke-width: calc(5 * var(--px));
  stroke-linecap: round;
  pointer-events: none;
  animation: historyGlow 0.6s infinite alternate;
}
.historyMoveLine {
  fill: none;
  stroke: #ffd700;
  stroke-width: calc(4 * var(--px));
  stroke-linecap: round;
  pointer-events: none;
  filter: drop-shadow(0 0 calc(2 * var(--px)) rgba(0, 0, 0, .45));
}
.turnMoveLine {
  fill: none;
  stroke-width: calc(3.5 * var(--px));
  stroke-linecap: round;
  stroke-dasharray: calc(7 * var(--px)) calc(4 * var(--px));
  opacity: .78;
  pointer-events: none;
  filter: drop-shadow(0 0 calc(1.5 * var(--px)) rgba(255, 255, 255, .7));
}
.bar.historyGlow {
  stroke: #ffd700;
  stroke-width: calc(3 * var(--gpx));
  animation: historyGlow 0.6s infinite alternate;
}
.commander.historyGlow {
  stroke: #ffd700;
  stroke-width: calc(3 * var(--gpx));
  animation: historyGlow 0.6s infinite alternate;
}
@keyframes historyGlow {
  to {
    opacity: 0.3;
  }
}

.mapLegend {
  position: absolute;
  left: 6px;
  bottom: 6px;
  display: flex;
  flex-wrap: wrap;
  gap: 4px 8px;
  max-width: calc(100% - 12px);
  padding: 3px 6px;
  border: 1px solid rgba(170, 155, 119, .75);
  border-radius: 4px;
  background: rgba(255, 249, 233, .88);
  color: #302f27;
  font-size: 11px;
  line-height: 1.3;
  text-align: left;
  pointer-events: none;
}
.mapLegend span { display: inline-flex; align-items: center; gap: 3px; }
.swatch { display: inline-block; width: 14px; height: 0; border-top: 3px solid; }
.swatch.move { border-color: #1e8449; }
.swatch.road { border-color: #1f6fa5; border-top-style: dashed; }
.swatch.block { border-color: #0b4d27; border-top-style: dashed; border-top-width: 4px; }
.swatch.threat { border-color: #c0392b; border-top-style: dotted; }
</style>
