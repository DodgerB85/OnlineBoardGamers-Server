import * as rf from "./UNDreference.js"
import { initiativeCommit } from "./UNDhash.js"

export class UNDError extends Error {
	constructor(code, message) {
		super(message ?? code)
		this.code = code
	}
}

export function clone(value) {
	return JSON.parse(JSON.stringify(value))
}

function fail(code) {
	throw new UNDError(code)
}

// --- deterministic per-seat RNG (mulberry32) ------------------------------------
export function nextRandom(rngState) {
	const nextState = (rngState + 0x6d2b79f5) >>> 0
	let value = nextState
	value = Math.imul(value ^ (value >>> 15), value | 1)
	value ^= value + Math.imul(value ^ (value >>> 7), value | 61)
	return { value: ((value ^ (value >>> 14)) >>> 0) / 0x100000000, state: nextState }
}

export function randomSeed() {
	return (Math.floor(Math.random() * 0xffffffff) ^ Date.now()) >>> 0
}

export function randomNonce() {
	return Array.from({ length: 16 }, () => Math.floor(Math.random() * 16).toString(16)).join("")
}

export function rollDice(count) {
	return Array.from({ length: count }, () => Math.floor(Math.random() * 10))
}

function seatSecret(state, seat) {
	const secret = state.seats[seat]?.secret
	if (!secret) fail("NO_HIDDEN_STATE")
	return secret
}

function shuffleArray(state, seat, array) {
	const secret = seatSecret(state, seat)
	let rngState = secret.rngState >>> 0
	for (let index = array.length - 1; index > 0; index--) {
		const result = nextRandom(rngState)
		rngState = result.state
		const swapIndex = Math.floor(result.value * (index + 1))
		;[array[index], array[swapIndex]] = [array[swapIndex], array[index]]
	}
	secret.rngState = rngState
}

function clearMortarTarget(state, side) {
	for (const tile of state.board.tiles) {
		if (tile) tile.mortarTarget[side] = false
	}
}

function updateCanControl(state, seat) {
	const player = state.seats[seat]
	if ([player.hand, player.deck, player.eliminated].some((zone) => zone.some((id) => id === null))) return
	const zones = [player.hand, player.deck, player.discard, player.supply, player.playArea]
	const hasRifleman = zones.some((zone) =>
		zone.some((id) => {
			if (!id) return false
			const card = rf.CARDS[id]
			return card && rf.cardAction(card, "CONTROL")
		}),
	)
	if (state.seats[seat]) state.seats[seat].canControl = hasRifleman
}

// --- setup ---------------------------------------------------------------------
export function createPublicState(scenarioId) {
	const scenario = rf.scenarioOf(scenarioId)
	const rules = rf.scenarioRules(scenarioId)
	const tiles = scenario.tiles.map((tile) => {
		if (!tile) return null
		const info = rf.TILES[tile.name]
		const hill = !!tile.hill || !!info?.hill
		return {
			name: tile.name,
			rotation: tile.rotation ?? 0,
			vp: tile.vp ?? 0,
			cover: tile.cover ?? info?.defence ?? 0,
			hill,
			hillDefence: hill ? (info?.hillDefence ?? 1) : null,
			radio: !!tile.radio,
			scouted: [...tile.scouted],
			controlled: [...tile.controlled],
			spawns: [...tile.spawns],
			mortarTarget: [false, false],
		}
	})
	const board = { width: scenario.width, height: scenario.height, horizontal: !!scenario.horizontal, tiles, units: {}, special: {} }
	scenario.tiles.forEach((tile, index) => {
		if (!tile) return
		for (const unit of tile.units) board.units[unit.unit] = { tile: index, suppressed: !!unit.suppressed }
	})
	const seats = [0, 1].map((seat) => {
		const side = seat === 0 ? "usa" : "axis"
		const deckList = scenario.decks[side].deck
		const elimList = scenario.decks[side].eliminated
		const preturnDraw = scenarioId === 21 && seat === 0 ? Math.min(4, deckList.length) : 0
		return {
			supply: [...scenario.decks[side].supply],
			discard: [],
			hand: Array(preturnDraw).fill(null),
			deck: Array(deckList.length - preturnDraw).fill(null),
			eliminated: Array(elimList.length).fill(null),
			playArea: [],
			canControl: true,
		}
	})
	const state = {
		scenario: scenarioId,
		phase: scenarioId === 21 && rules.preturn ? rf.PHASE.PRETURN : rf.PHASE.COMMIT,
		round: 1,
		current: scenarioId === 21 && rules.preturn ? 0 : 0,
		active: scenarioId === 21 && rules.preturn ? 0 : null,
		initiative: scenario.initiative,
		init: { commitments: [null, null], reveals: [null, null] },
		turnsPlayed: 0,
		preturnUsed: 0,
		seats,
		board,
		pending: null,
		winner: null,
		winReason: null,
		winInfo: null,
	}
	if (scenarioId === 14) board.special.rescueSquad = []
	if (scenarioId === 18) board.special.rescued = []
	if (scenarioId === 21) board.special.escapedUnits = []
	return state
}

export function initSeatHidden(state, seat, seed) {
	const scenario = rf.scenarioOf(state.scenario)
	const side = seat === 0 ? "usa" : "axis"
	const rules = rf.scenarioRules(state.scenario)
	const eliminated = [...scenario.decks[side].eliminated]
	const deck = [...scenario.decks[side].deck]
	const hand = []
	const secret = {
		setupSeed: seed >>> 0,
		rngState: seed >>> 0,
		initChoice: null,
		hiddenHistory: [],
	}
	const previous = state.seats[seat]
	state.seats[seat] = {
		...previous,
		hand,
		deck,
		eliminated,
		playArea: previous.playArea ?? [],
		canControl: previous.canControl ?? true,
		secret,
	}
	shuffleArray(state, seat, deck)
	if (state.scenario === 21 && rules.preturn && seat === 0) {
		for (let count = 0; count < 4 && deck.length > 0; count++) hand.push(deck.pop())
	}
	updateCanControl(state, seat)
	return state
}

export function mergeHidden(state, seat, hidden) {
	const target = state.seats[seat]
	target.hand = [...hidden.hand]
	target.deck = [...hidden.deck]
	target.eliminated = [...(hidden.eliminated ?? [])]
	target.playArea = Array.isArray(hidden.playArea) ? [...hidden.playArea] : target.playArea
	target.secret = {
		setupSeed: hidden.secret?.setupSeed ?? hidden.setupSeed,
		rngState: hidden.secret?.rngState ?? hidden.rngState ?? 0,
		initChoice: hidden.secret?.initChoice ?? hidden.initChoice ?? null,
		hiddenHistory: hidden.secret?.hiddenHistory ?? hidden.hiddenHistory ?? [],
	}
	if (typeof hidden.canControl === "boolean") target.canControl = hidden.canControl
	else updateCanControl(state, seat)
	return state
}

export function extractHidden(state, seat) {
	const player = state.seats[seat]
	if (!player || !player.secret || player.hand.some((id) => id === null)) return null
	return {
		hand: [...player.hand],
		deck: [...player.deck],
		eliminated: [...player.eliminated],
		playArea: [...player.playArea],
		canControl: !!player.canControl,
		secret: {
			setupSeed: player.secret.setupSeed,
			rngState: player.secret.rngState,
			initChoice: player.secret.initChoice ? { ...player.secret.initChoice } : null,
			hiddenHistory: clone(player.secret.hiddenHistory ?? []),
		},
	}
}

export function createFullState(scenarioId, seeds = [123456789, 987654321]) {
	const state = createPublicState(scenarioId)
	initSeatHidden(state, 0, seeds[0])
	initSeatHidden(state, 1, seeds[1])
	return state
}

// --- geometry ------------------------------------------------------------------
export function tileName(state, index) {
	return state?.board?.tiles?.[index]?.name ?? null
}

export function tileAt(state, index) {
	return state.board.tiles[index] ?? null
}

export function isImpassable(state, index) {
	const tile = state.board.tiles[index]
	if (!tile) return true
	const rules = rf.scenarioRules(state.scenario)
	if (rules.riverBanks?.includes(tile.name)) return true
	if (rules.river?.includes(tile.name)) return true
	return false
}

export function neighborsOf(state, index) {
	const { width, height } = state.board
	if (index < 0 || index >= width * height) return []
	const row = Math.floor(index / width)
	const col = index % width
	const candidates = []
	const add = (r, c) => {
		if (r >= 0 && r < height && c >= 0 && c < width) candidates.push(r * width + c)
	}
	add(row, col - 1)
	add(row, col + 1)
	add(row - 1, col)
	add(row + 1, col)
	if (row % 2 === 0) {
		if (col > 0) {
			add(row - 1, col - 1)
			add(row + 1, col - 1)
		}
	} else if (col < width - 1) {
		add(row - 1, col + 1)
		add(row + 1, col + 1)
	}
	return [...new Set(candidates)]
}

export function hexDistance(state, fromIndex, toIndex) {
	if (fromIndex === toIndex) return 0
	const { width, height } = state.board
	const total = width * height
	const seen = new Uint8Array(total)
	let frontier = [fromIndex]
	seen[fromIndex] = 1
	let distance = 0
	while (frontier.length) {
		distance++
		const next = []
		for (const index of frontier) {
			for (const neighbor of neighborsOf(state, index)) {
				if (neighbor === toIndex) return distance
				if (!seen[neighbor]) {
					seen[neighbor] = 1
					next.push(neighbor)
				}
			}
		}
		frontier = next
	}
	return Infinity
}

function cellRect(index, width) {
	const row = Math.floor(index / width)
	const col = index % width
	const offset = row % 2 === 1 ? 0.5 : 0
	return [col + offset, row, col + offset + 1, row + 1]
}

function tileCenter(index, width) {
	const [x0, y0, x1, y1] = cellRect(index, width)
	return [(x0 + x1) / 2, (y0 + y1) / 2]
}

function segmentHitsRectInterior(p, q, rect) {
	const [rx0, ry0, rx1, ry1] = rect
	const eps = 1e-9
	const x0 = rx0 + eps
	const x1 = rx1 - eps
	const y0 = ry0 + eps
	const y1 = ry1 - eps
	const dx = q[0] - p[0]
	const dy = q[1] - p[1]
	let t0 = 0
	let t1 = 1
	for (const [origin, delta, min, max] of [
		[p[0], dx, x0, x1],
		[p[1], dy, y0, y1],
	]) {
		if (Math.abs(delta) < 1e-12) {
			if (origin <= min || origin >= max) return false
			continue
		}
		let a = (min - origin) / delta
		let b = (max - origin) / delta
		if (a > b) [a, b] = [b, a]
		t0 = Math.max(t0, a)
		t1 = Math.min(t1, b)
		if (t1 - t0 <= 1e-9) return false
	}
	return t1 > t0 + 1e-9
}

export function hasLineOfSight(state, fromIndex, toIndex) {
	if (fromIndex === toIndex) return true
	const width = state.board.width
	const p = tileCenter(fromIndex, width)
	const q = tileCenter(toIndex, width)
	for (let index = 0; index < state.board.tiles.length; index++) {
		if (index === fromIndex || index === toIndex) continue
		if (state.board.tiles[index]) continue
		if (segmentHitsRectInterior(p, q, cellRect(index, width))) return false
	}
	return true
}

export function unitPosition(state, unitId) {
	return state.board.units[unitId] ?? null
}

export function unitsOnTile(state, tileIndex) {
	return Object.keys(state.board.units)
		.filter((unitId) => state.board.units[unitId].tile === tileIndex)
		.sort()
}

export function pointsFor(state, side) {
	let points = 0
	for (const tile of state.board.tiles) {
		if (tile && tile.controlled[side]) points += tile.vp
	}
	return points
}

export function riflemenOnBoard(state, side) {
	return Object.entries(state.board.units).filter(([unitId]) => {
		const unit = rf.UNITS[unitId]
		return unit && unit.faction === rf.SEATS[side] && unit.role === "Rifleman"
	}).length
}

export function isPinned(state, side) {
	return riflemenOnBoard(state, side) === 0
}

// --- spawning ------------------------------------------------------------------
function spawnMarkersFor(side, unit) {
	const prefix = side === 0 ? "USA" : "AXIS"
	const squads = ["A", "B", "C"]
	let suffixes
	if (unit.role === "Mortar") suffixes = ["ALL", "Mortar", "SniperMortar"]
	else if (unit.role === "Sniper") suffixes = ["ALL", "Sniper", "SniperMortar"]
	else {
		const squad = unit.squad
		suffixes = ["ALL", squad]
		for (const a of squads) {
			for (const b of squads) {
				if (a >= b) continue
				if (a === squad || b === squad) suffixes.push(a + b)
			}
		}
		suffixes.push("ABC")
	}
	return suffixes.map((suffix) => `${prefix}rein${suffix}`)
}

export function spawnTileFor(state, side, unitId) {
	const unit = rf.unitOf(unitId)
	if (rf.seatForFaction(unit.faction) !== side) fail("WRONG_FACTION")
	const markers = spawnMarkersFor(side, unit)
	for (let index = 0; index < state.board.tiles.length; index++) {
		const tile = state.board.tiles[index]
		if (!tile) continue
		if (tile.spawns.some((marker) => markers.includes(marker))) return index
	}
	return -1
}

function ensureUnitOnBoard(state, side, unitId) {
	if (state.board.units[unitId]) return state.board.units[unitId]
	const tile = spawnTileFor(state, side, unitId)
	if (tile < 0) fail("NO_SPAWN")
	state.board.units[unitId] = { tile, suppressed: false }
	afterUnitPlaced(state, side, unitId, tile)
	return state.board.units[unitId]
}

function afterUnitPlaced(state, side, unitId, tileIndex) {
	const name = tileName(state, tileIndex)
	const rules = rf.scenarioRules(state.scenario)
	if (state.scenario === 18 && side === 0 && rules.hillUnits.includes(unitId) && name === rules.safeHouse) {
		markRescued(state, unitId)
	}
}

// --- scenario state helpers ----------------------------------------------------
function markRescued(state, unitId) {
	const list = state.board.special.rescued ?? (state.board.special.rescued = [])
	if (!list.includes(unitId)) list.push(unitId)
}

function markRescueSquad(state, unitId) {
	const list = state.board.special.rescueSquad ?? (state.board.special.rescueSquad = [])
	if (!list.includes(unitId)) list.push(unitId)
}

function afterUnitMoved(state, side, unitId, fromTile, toTile) {
	const rules = rf.scenarioRules(state.scenario)
	const unit = rf.unitOf(unitId)
	const fromName = tileName(state, fromTile)
	const toName = tileName(state, toTile)
	if (unit.role === "Mortar") clearMortarTarget(state, side)
	if (state.scenario === 14 && side === 0 && (unit.role === "Rifleman" || unit.role === "Machine Gunner")) {
		if (toName === rules.church) markRescueSquad(state, unitId)
	}
	if (state.scenario === 18 && side === 0 && rules.hillUnits.includes(unitId) && toName === rules.safeHouse) {
		markRescued(state, unitId)
	}
	if (state.scenario === 21 && side === 0 && fromName === rules.camp && toName !== rules.camp) {
		state.board.special.outsideCamp = true
	}
}

export function cardCanActAsUnit(state, cardId) {
	return rf.cardOf(cardId).unitId
}

export function canStep(state, side, unitId, fromTile, toTile, mode) {
	const tile = state.board.tiles[toTile]
	if (!tile) return false
	if (isImpassable(state, toTile)) return false
	if (!neighborsOf(state, fromTile).includes(toTile)) return false
	if (mode === "MOVE" || mode === "GUIDE") return !!(tile.scouted[side] || tile.controlled[side])
	if (mode === "SCOUT" || mode === "STALK") return true
	return false
}

export function movementNeighbors(state, side, unitId, mode) {
	const pos = state.board.units[unitId]
	if (!pos) return []
	return neighborsOf(state, pos.tile).filter((index) => canStep(state, side, unitId, pos.tile, index, mode))
}

function moveUnitPath(state, side, unitId, path, maxSteps, mode) {
	if (!Array.isArray(path) || path.length < 1 || path.length > maxSteps) fail("BAD_PATH_LENGTH")
	const pos = state.board.units[unitId]
	if (!pos) fail("UNIT_NOT_ON_BOARD")
	let current = pos.tile
	const visited = []
	for (const step of path) {
		if (!Number.isInteger(step)) fail("BAD_TILE")
		if (!canStep(state, side, unitId, current, step, mode)) fail("ILLEGAL_MOVE")
		const previous = current
		if (mode === "SCOUT") {
			const tile = state.board.tiles[step]
			if (!(tile.scouted[side] || tile.controlled[side])) {
				tile.scouted[side] = true
				takeFogOfWar(state, side)
			}
		}
		current = step
		pos.tile = current
		afterUnitMoved(state, side, unitId, previous, current)
		visited.push(step)
	}
	return visited
}

function takeFogOfWar(state, side) {
	const seat = state.seats[side]
	const index = seat.supply.findIndex((cardId) => cardId && rf.CARDS[cardId]?.fog)
	if (index < 0) return null
	const [cardId] = seat.supply.splice(index, 1)
	seat.discard.push(cardId)
	updateCanControl(state, side)
	return cardId
}

function removeCardOccurrence(zone, cardId) {
	const index = zone.findIndex((id) => id === cardId)
	if (index < 0) return false
	zone.splice(index, 1)
	return true
}

function drawCards(state, seat, count) {
	const player = state.seats[seat]
	let drawn = 0
	for (let i = 0; i < count; i++) {
		if (!player.deck.length) {
			if (!player.discard.length) break
			player.deck = player.discard
			player.discard = []
			shuffleArray(state, seat, player.deck)
		}
		if (!player.deck.length) break
		player.hand.push(player.deck.pop())
		drawn++
	}
	updateCanControl(state, seat)
	return drawn
}

function removeUnitCounter(state, unitId) {
	const pos = state.board.units[unitId]
	if (!pos) return false
	const unit = rf.UNITS[unitId]
	if (unit?.role === "Mortar") clearMortarTarget(state, rf.seatForFaction(unit.faction))
	delete state.board.units[unitId]
	return true
}

function removeCardForUnit(state, side, unitId) {
	const player = state.seats[side]
	const rules = rf.scenarioRules(state.scenario)
	let cardId = null
	let zone = null
	let index = player.hand.findIndex((id) => id !== null && rf.CARDS[id]?.unitId === unitId)
	if (index >= 0) {
		;[cardId] = player.hand.splice(index, 1)
		zone = "hand"
	} else {
		index = player.discard.findIndex((id) => id !== null && rf.CARDS[id]?.unitId === unitId)
		if (index >= 0) {
			;[cardId] = player.discard.splice(index, 1)
			zone = "discard"
		} else {
			index = player.deck.findIndex((id) => id !== null && rf.CARDS[id]?.unitId === unitId)
			if (index >= 0) {
				;[cardId] = player.deck.splice(index, 1)
				zone = "deck"
				shuffleArray(state, side, player.deck)
			}
		}
	}
	if (cardId) {
		if (state.scenario === 14 && side === 0 && unitId === "USAscoutsC") player.supply.push(cardId)
		else player.eliminated.push(cardId)
		updateCanControl(state, side)
		return { unitId, zone, cardId, counterRemoved: false }
	}
	const removed = removeUnitCounter(state, unitId)
	updateCanControl(state, side)
	return { unitId, zone: "counter", cardId: null, counterRemoved: removed }
}

function escapeUnit(state, side, unitId) {
	const rules = rf.scenarioRules(state.scenario)
	const player = state.seats[side]
	const cardsOfUnit = (id) => id !== null && rf.CARDS[id]?.unitId === unitId
	const moved = []
	for (const zoneName of ["hand", "deck", "discard", "playArea"]) {
		const zone = player[zoneName]
		for (let index = zone.length - 1; index >= 0; index--) {
			if (cardsOfUnit(zone[index])) {
				const [cardId] = zone.splice(index, 1)
				player.supply.push(cardId)
				moved.push(cardId)
			}
		}
	}
	removeUnitCounter(state, unitId)
	const escaped = state.board.special.escapedUnits ?? (state.board.special.escapedUnits = [])
	if (!escaped.includes(unitId)) escaped.push(unitId)
	updateCanControl(state, side)
	return { unitId, moved }
}

function endPreturnInternal(state) {
	const player = state.seats[0]
	for (const cardId of player.hand) player.discard.push(cardId)
	for (const cardId of player.playArea) player.discard.push(cardId)
	player.hand = []
	player.playArea = []
	state.phase = rf.PHASE.COMMIT
	state.current = 0
	state.active = null
	state.turnsPlayed = 0
	state.round = 1
	state.init = { commitments: [null, null], reveals: [null, null] }
	updateCanControl(state, 0)
}

function finishCardUse(state, seat) {
	if (state.phase === rf.PHASE.PRETURN) {
		state.preturnUsed++
		if (state.preturnUsed >= 3 && !state.pending) endPreturnInternal(state)
	}
}

function requireCardInHand(state, seat, cardId) {
	const player = state.seats[seat]
	const index = player.hand.findIndex((id) => id === cardId)
	if (index < 0) fail("CARD_NOT_IN_HAND")
	return index
}

function putCardInPlay(state, seat, cardId) {
	const player = state.seats[seat]
	const index = requireCardInHand(state, seat, cardId)
	player.hand.splice(index, 1)
	player.playArea.push(cardId)
	updateCanControl(state, seat)
}

// --- win check ----------------------------------------------------------------
export function escapeScore(state) {
	const escaped = state.board.special.escapedUnits ?? []
	if (!escaped.length) return 0
	let score = 0
	for (const cardId of state.seats[0].supply) {
		const card = cardId && rf.CARDS[cardId]
		if (card?.unitId && escaped.includes(card.unitId)) score++
	}
	return score
}

function unitCardsAllGone(state, unitId) {
	const cardIds = rf.CARDS_BY_UNIT[unitId] ?? []
	if (!cardIds.length) return true
	const player = state.seats[0]
	const zones = [player.hand, player.deck, player.discard, player.playArea, player.supply]
	let inGame = 0
	for (const zone of zones) {
		for (const cardId of zone) {
			if (cardId && rf.CARDS[cardId]?.unitId === unitId) inGame++
		}
	}
	return inGame === 0
}

function scenario14Winner(state) {
	const rules = rf.scenarioRules(14)
	const squad = state.board.special.rescueSquad ?? []
	const extractName = rules.extract
	const rescueAlive = squad.filter((unitId) => state.board.units[unitId])
	// USA: rescue squad reaches the extraction tile.
	for (const unitId of squad) {
		const pos = state.board.units[unitId]
		if (pos && tileName(state, pos.tile) === extractName) {
			return { winner: 0, reason: "RESCUE_EXTRACTED" }
		}
	}
	// Axis: pin US forces (no US Riflemen counters on board) or kill the rescue squad.
	if (riflemenOnBoard(state, 0) === 0) return { winner: 1, reason: "PIN" }
	if (squad.length > 0 && rescueAlive.length === 0) return { winner: 1, reason: "RESCUE_KILLED" }
	return null
}

function scenario18Winner(state) {
	const rules = rf.scenarioRules(18)
	const rescued = state.board.special.rescued ?? []
	if (rescued.length >= 2) return { winner: 0, reason: "RESCUED" }
	const remaining = rules.hillUnits.filter((unitId) => !rescued.includes(unitId))
	const possible = remaining.filter((unitId) => {
		if (state.board.units[unitId]) return true
		return !unitCardsAllGone(state, unitId)
	}).length
	if (rescued.length + possible < 2) return { winner: 1, reason: "TOO_FEW_RESCUED" }
	return null
}

function scenario21Winner(state) {
	const rules = rf.scenarioRules(21)
	const escaped = state.board.special.escapedUnits ?? []
	const units = rules.escapeUnits
	const done = units.every((unitId) => escaped.includes(unitId) || unitCardsAllGone(state, unitId))
	if (!done) return null
	const score = escapeScore(state)
	state.board.special.escapeScore = score
	// Printed as a two-game match; in one game USA wins with a majority of the 23 possible cards.
	return score >= 12 ? { winner: 0, reason: "ESCAPED" } : { winner: 1, reason: "ESCAPE_STOPPED" }
}

export function evaluateWin(state) {
	const scenario = rf.scenarioOf(state.scenario)
	if (state.scenario === 14) return scenario14Winner(state)
	if (state.scenario === 18) return scenario18Winner(state)
	if (state.scenario === 21) return scenario21Winner(state)
	const points = [pointsFor(state, 0), pointsFor(state, 1)]
	for (const side of [0, 1]) {
		const code = scenario.win[side === 0 ? "usa" : "axis"]
		if (typeof code !== "number") continue
		if (code === 99) {
			if (riflemenOnBoard(state, 1 - side) === 0) return { winner: side, reason: "PIN" }
		} else if (code >= 0 && code < 99 && points[side] >= code) {
			return { winner: side, reason: "OBJECTIVES" }
		}
	}
	const beyond = [false, false]
	for (const side of [0, 1]) {
		const code = scenario.win[side === 0 ? "usa" : "axis"]
		if (typeof code === "number" && code < 99 && points[side] < code && state.seats[side].canControl === false) {
			beyond[side] = true
		}
	}
	const pinned = [0, 1].map((side) => riflemenOnBoard(state, side) === 0 || beyond[side])
	for (const side of [0, 1]) {
		if (!beyond[side]) continue
		const opponent = 1 - side
		const opponentCode = scenario.win[opponent === 0 ? "usa" : "axis"]
		if (opponentCode === 99) return { winner: opponent, reason: "PIN" }
		if (typeof opponentCode === "number" && opponentCode < 99 && points[opponent] > points[side]) {
			return { winner: opponent, reason: "BEYOND_ALL_HOPE" }
		}
	}
	if (pinned[0] && pinned[1]) {
		if (points[0] > points[1]) return { winner: 0, reason: "BOTH_PINNED" }
		if (points[1] > points[0]) return { winner: 1, reason: "BOTH_PINNED" }
		return { winner: state.initiative, reason: "BOTH_PINNED_TIE" }
	}
	return null
}

function checkWin(state) {
	if (state.phase === rf.PHASE.GAME_OVER) return null
	const result = evaluateWin(state)
	if (!result) return null
	state.phase = rf.PHASE.GAME_OVER
	state.winner = result.winner
	state.winReason = result.reason
	state.pending = null
	state.current = null
	state.active = null
	state.winInfo = result.reason
	return result
}

// --- action helpers ------------------------------------------------------------
function ensurePlayingSeat(state, action) {
	if (state.phase === rf.PHASE.GAME_OVER) fail("GAME_OVER")
	if (state.pending) fail("PENDING_CASUALTY")
	const seat = state.current
	if (state.phase === rf.PHASE.PRETURN) {
		if (seat !== 0) fail("NOT_YOUR_TURN")
		return seat
	}
	if (state.phase !== rf.PHASE.PLAY) fail("NOT_PLAY_PHASE")
	if (seat !== state.active) fail("NOT_YOUR_TURN")
	return seat
}

function validateDice(dice, count) {
	if (!Array.isArray(dice) || dice.length !== count) fail("BAD_DICE")
	for (const die of dice) {
		if (!Number.isInteger(die) || die < 0 || die > 9) fail("BAD_DICE")
	}
}

function successFor(dice, totalDefence) {
	return dice.some((die) => die === 0 || die >= totalDefence)
}

export function defenceBreakdown(state, actionType, attackerTileIndex, targetUnitId) {
	const targetPos = state.board.units[targetUnitId]
	const targetTile = state.board.tiles[targetPos.tile]
	const unit = rf.unitOf(targetUnitId)
	let cover = targetTile.cover
	if (targetTile.hill) {
		const attackerTile = state.board.tiles[attackerTileIndex]
		if (actionType === "BLAST" || attackerTile?.hill) cover = targetTile.hillDefence ?? 1
	}
	const range = actionType === "BLAST" ? 0 : hexDistance(state, attackerTileIndex, targetPos.tile)
	return { unitDefence: unit.defence, cover, range, total: unit.defence + cover + range }
}

function totalDefenceFor(state, actionType, attackerTileIndex, targetUnitId) {
	return defenceBreakdown(state, actionType, attackerTileIndex, targetUnitId).total
}

function checkScenarioCombatRestrictions(state, side, unitId, actionType, targetUnitId) {
	const rules = rf.scenarioRules(state.scenario)
	const unit = rf.unitOf(unitId)
	const pos = state.board.units[unitId]
	const targetPos = state.board.units[targetUnitId]
	if (!pos || !targetPos) return
	if (state.scenario === 21) {
		const attackerTile = state.board.tiles[pos.tile]
		const targetTile = state.board.tiles[targetPos.tile]
		if (rules.lineOfSight && !hasLineOfSight(state, pos.tile, targetPos.tile)) fail("NO_LINE_OF_SIGHT")
		if (side === 0 && attackerTile?.name === rules.camp) fail("CAMP_CANNOT_SHOOT")
		const targetUnit = rf.unitOf(targetUnitId)
		if (targetUnit.faction === "USA" && targetTile?.name === rules.camp) fail("CAMP_TARGET_IMMUNE")
	}
	if (state.scenario === 20 && side === 1 && unit.role === "Machine Gunner") {
		const attackerTile = state.board.tiles[pos.tile]
		if (attackerTile?.name !== "BUNKER1") fail("MG_MUST_SHOOT_FROM_BUNKER")
		const attackerRow = Math.floor(pos.tile / state.board.width)
		const targetRow = Math.floor(targetPos.tile / state.board.width)
		if (!(targetRow < attackerRow)) fail("MG_CAN_ONLY_SHOOT_UP_MAP")
	}
}

function playCardAction(state, seat, card, actionType, action) {
	const cardId = card.id
	const rules = rf.scenarioRules(state.scenario)
	const cardActionDef = rf.cardAction(card, actionType)
	const value = rf.actionValue(cardActionDef)
	const side = seat
	const unitId = card.unitId ?? null

	// Suppressed units flip ready and skip the action but still spend the card.
	if (unitId) {
		const pos = state.board.units[unitId]
		if (pos?.suppressed) {
			putCardInPlay(state, seat, cardId)
			pos.suppressed = false
			return { suppressed: true }
		}
	}
	putCardInPlay(state, seat, cardId)
	if (unitId) ensureUnitOnBoard(state, side, unitId)
	const pos = unitId ? state.board.units[unitId] : null
	const posTileName = pos ? tileName(state, pos.tile) : null

	if (state.scenario === 21 && side === 0) {
		const rules21 = rules
		if (unitId && pos && posTileName === rules21.camp && !["MOVE", "SCOUT", "STALK"].includes(actionType)) {
			fail("CAMP_RESTRICTION")
		}
		if (!unitId && ["GUIDE", "BOLSTER", "INSPIRE"].includes(actionType) && !state.board.special.outsideCamp) {
			fail("CAMP_COMMAND_RESTRICTION")
		}
	}
	if (state.scenario === 14 && side === 0 && actionType === "BOLSTER" && !state.board.tiles.find((t) => t?.radio)?.controlled[0]) {
		fail("RADIO_TOWER_LOST")
	}

	switch (actionType) {
		case "MOVE":
		case "SCOUT":
		case "STALK": {
			if (!unitId) fail("NOT_UNIT_CARD")
			if (state.scenario === 20 && side === 1 && rf.unitOf(unitId).role === "Machine Gunner") fail("MG_STATIONARY")
			const moved = moveUnitPath(state, side, unitId, action.path, value ?? 1, actionType)
			return { moved, path: moved }
		}
		case "GUIDE": {
			const targetId = action.targetUnitId
			if (!targetId) fail("NO_TARGET")
			const targetPos = state.board.units[targetId]
			if (!targetPos) fail("TARGET_NOT_ON_BOARD")
			const targetUnit = rf.unitOf(targetId)
			if (rf.seatForFaction(targetUnit.faction) !== side) fail("NOT_FRIENDLY")
			if (targetPos.suppressed) fail("TARGET_SUPPRESSED")
			if (state.scenario === 20 && side === 1 && targetUnit.role === "Machine Gunner") fail("MG_STATIONARY")
			const moved = moveUnitPath(state, side, targetId, action.path, value ?? 1, "GUIDE")
			return { targetUnitId: targetId, moved, path: moved }
		}
		case "BOLSTER": {
			const cards = action.cards ?? []
			if (!Array.isArray(cards) || cards.length > (value ?? 0)) fail("BAD_BOLSTER_COUNT")
			const remaining = [...state.seats[side].supply]
			const selected = []
			for (const selectedId of cards) {
				const index = remaining.indexOf(selectedId)
				if (index < 0) fail("CARD_NOT_IN_SUPPLY")
				const selectedCard = rf.cardOf(selectedId)
				if (cardActionDef.squad && selectedCard.squad !== cardActionDef.squad) fail("WRONG_SQUAD")
				if (state.scenario === 18 && side === 0 && rules.hillUnits?.includes(selectedCard.unitId)) fail("HILL_CARD_LOCKED")
				if (state.scenario === 21 && side === 0 && (state.board.special.escapedUnits ?? []).includes(selectedCard.unitId)) {
					fail("ESCAPED_UNIT_LOCKED")
				}
				remaining.splice(index, 1)
				selected.push(selectedId)
			}
			state.seats[side].supply = remaining
			state.seats[side].discard.push(...selected)
			updateCanControl(state, side)
			return { cards: selected }
		}
		case "COMMAND": {
			const count = action.count ?? 0
			if (!Number.isInteger(count) || count < 0 || count > (value ?? 0)) fail("BAD_COMMAND_COUNT")
			const drawn = drawCards(state, side, count)
			return { count, drawn }
		}
		case "CONCEAL": {
			const opponent = state.seats[1 - side]
			const index = opponent.supply.findIndex((id) => id && rf.CARDS[id]?.fog)
			if (index >= 0) {
				const [fow] = opponent.supply.splice(index, 1)
				opponent.discard.push(fow)
				return { concealed: true, cardId: fow }
			}
			return { concealed: false }
		}
		case "CONTROL": {
			if (!unitId) fail("NOT_UNIT_CARD")
			const tileIndex = pos.tile
			const tile = state.board.tiles[tileIndex]
			if (!tile) fail("NO_TILE")
			const enemyOnTile = Object.entries(state.board.units).some(
				([otherId, otherPos]) =>
					otherPos.tile === tileIndex && rf.unitOf(otherId).faction !== rf.SEATS[side],
			)
			if (enemyOnTile) fail("CONTROL_BLOCKED")
			const wasControlled = tile.controlled[side]
			const opponent = 1 - side
			if (tile.controlled[opponent]) {
				tile.controlled[opponent] = false
				tile.scouted[opponent] = true
			}
			tile.controlled[side] = true
			tile.scouted[side] = false
			if (rules.radioVP && side === 0 && tile.radio && wasControlled) {
				tile.vp += 1
				return { controlled: tileIndex, radioBoost: true, vp: tile.vp }
			}
			return { controlled: tileIndex, radioBoost: false, vp: tile.vp }
		}
		case "INSPIRE": {
			const cards = action.cards ?? []
			if (!Array.isArray(cards) || cards.length > (value ?? 0)) fail("BAD_INSPIRE_COUNT")
			const remaining = [...state.seats[side].playArea]
			for (const selectedId of cards) {
				const index = remaining.indexOf(selectedId)
				if (index < 0) fail("CARD_NOT_IN_PLAY_AREA")
				const selectedCard = rf.cardOf(selectedId)
				if (cardActionDef.squad && selectedCard.squad !== cardActionDef.squad) fail("WRONG_SQUAD")
				remaining.splice(index, 1)
				state.seats[side].hand.push(selectedId)
			}
			state.seats[side].playArea = remaining
			updateCanControl(state, side)
			return { cards }
		}
		case "RECON": {
			const player = state.seats[side]
			const index = player.hand.findIndex((id) => id && rf.CARDS[id]?.fog)
			if (index < 0) fail("NO_FOW_IN_HAND")
			const [fow] = player.hand.splice(index, 1)
			player.eliminated.push(fow)
			const drawn = drawCards(state, side, 1)
			updateCanControl(state, side)
			return { removed: fow, drawn }
		}
		case "TARGET": {
			if (!unitId) fail("NOT_UNIT_CARD")
			const tileIndex = action.tileIndex
			if (!Number.isInteger(tileIndex) || !state.board.tiles[tileIndex]) fail("BAD_TILE")
			if (hexDistance(state, pos.tile, tileIndex) < 3) fail("TARGET_TOO_CLOSE")
			let currentTarget = null
			for (let index = 0; index < state.board.tiles.length; index++) {
				const tile = state.board.tiles[index]
				if (tile?.mortarTarget[side]) currentTarget = index
			}
			if (currentTarget !== null && currentTarget === tileIndex) fail("SAME_TARGET")
			clearMortarTarget(state, side)
			state.board.tiles[tileIndex].mortarTarget[side] = true
			return { targetTile: tileIndex }
		}
		case "ATTACK":
		case "SUPPRESS": {
			if (!unitId) fail("NOT_UNIT_CARD")
			const targetId = action.targetUnitId
			if (!targetId) fail("NO_TARGET")
			if (!state.board.units[targetId]) fail("TARGET_NOT_ON_BOARD")
			const targetUnit = rf.unitOf(targetId)
			if (targetUnit.faction === rf.SEATS[side]) fail("NOT_ENEMY")
			if (targetId === unitId) fail("SELF_TARGET")
			validateDice(action.dice, value ?? 1)
			checkScenarioCombatRestrictions(state, side, unitId, actionType, targetId)
			const totalDefence = totalDefenceFor(state, actionType, pos.tile, targetId)
			const hit = successFor(action.dice, totalDefence)
			const outcome = { targetUnitId: targetId, totalDefence, dice: [...action.dice], hit }
			if (hit && actionType === "SUPPRESS") {
				state.board.units[targetId].suppressed = true
				outcome.suppressed = true
			} else if (hit && actionType === "ATTACK") {
				const targetSide = rf.seatForFaction(targetUnit.faction)
				state.pending = { kind: "casualty", seat: targetSide, units: [targetId], by: side }
				state.current = targetSide
				outcome.pending = true
			}
			return outcome
		}
		case "BLAST": {
			if (!unitId) fail("NOT_UNIT_CARD")
			let targetTileIndex = -1
			for (let index = 0; index < state.board.tiles.length; index++) {
				if (state.board.tiles[index]?.mortarTarget[side]) targetTileIndex = index
			}
			if (targetTileIndex < 0) fail("NO_TARGET_MARKER")
			if (state.scenario === 21 && rules.lineOfSight && !hasLineOfSight(state, pos.tile, targetTileIndex)) {
				fail("NO_LINE_OF_SIGHT")
			}
			const victims = unitsOnTile(state, targetTileIndex)
			const rolls = action.dice ?? {}
			const results = []
			const pendingEnemy = []
			for (const victimId of victims) {
				const victimUnit = rf.unitOf(victimId)
				if (state.scenario === 21 && victimUnit.faction === "USA" && tileName(state, targetTileIndex) === rules.camp) continue
				const defence = totalDefenceFor(state, "BLAST", pos.tile, victimId)
				const dice = rolls[victimId]
				validateDice(dice, value ?? 1)
				const hit = successFor(dice, defence)
				const entry = { unitId: victimId, defence, dice: [...dice], hit }
				if (hit) {
					if (victimUnit.faction === rf.SEATS[side]) entry.casualty = removeCardForUnit(state, side, victimId)
					else pendingEnemy.push(victimId)
				}
				results.push(entry)
			}
			if (pendingEnemy.length) {
				const targetSide = 1 - side
				state.pending = { kind: "casualty", seat: targetSide, units: pendingEnemy, by: side }
				state.current = targetSide
			}
			return { targetTile: targetTileIndex, results, pending: pendingEnemy.length > 0 }
		}
		default:
			fail("UNKNOWN_ACTION")
	}
}

/** Draw the current seat's four-card hand for initiative selection.
 *  Live clients call this before showing the hand; replay reaches the same
 *  state because commitInitiative draws when the hand is still empty. */
export function prepareCommitHand(state) {
	if (state.phase !== rf.PHASE.COMMIT || state.current === null || state.current === undefined) return null
	const next = clone(state)
	const seat = next.current
	const player = next.seats[seat]
	if (player.hand.some((id) => id === null)) return null
	if (player.hand.length > 0) return { state: next, drawn: 0 }
	const drawn = drawCards(next, seat, 4)
	updateCanControl(next, seat)
	return { state: next, drawn }
}

export function applyAction(state, action) {
	if (!action || typeof action.type !== "string") fail("BAD_ACTION")
	const next = clone(state)
	const type = action.type
	const outcome = {}

	if (type === "commitInitiative") {
		if (next.phase !== rf.PHASE.COMMIT) fail("NOT_COMMIT_PHASE")
		const seat = next.current
		if (![0, 1].includes(seat)) fail("NO_CURRENT_SEAT")
		if (next.init.commitments[seat]) fail("ALREADY_COMMITTED")
		const { cardId } = action
		if (!cardId || !rf.CARDS[cardId]) fail("BAD_CARD")
		if (seat === 0 && next.init.commitments[1]) fail("BAD_COMMIT_ORDER")
		const player = next.seats[seat]
		if (player.hand.length === 0) {
			if (player.hand.some((id) => id === null)) fail("NO_HIDDEN_STATE")
			drawCards(next, seat, 4)
		}
		const handIndex = requireCardInHand(next, seat, cardId)
		player.hand.splice(handIndex, 1)
		const nonce = String(action.nonce ?? "")
		if (!nonce) fail("MISSING_NONCE")
		const hash = initiativeCommit(cardId, nonce)
		next.init.commitments[seat] = hash
		updateCanControl(next, seat)
		outcome.commitment = hash
		if (seat === 0) {
			seatSecret(next, seat).initChoice = { cardId, nonce, hash }
			next.current = 1
			outcome.revealed = false
		} else {
			if (action.reveal !== true) fail("SECOND_COMMIT_REVEALS")
			next.init.reveals[seat] = cardId
			player.discard.push(cardId)
			seatSecret(next, seat).initChoice = null
			next.current = 0
			next.phase = rf.PHASE.REVEAL
			outcome.revealed = true
			outcome.cardId = cardId
		}
		return { state: next, outcome }
	}

	if (type === "revealInitiative") {
		if (next.phase !== rf.PHASE.REVEAL) fail("NOT_REVEAL_PHASE")
		if (next.current !== 0) fail("NOT_YOUR_REVEAL")
		const seat = 0
		if (next.init.reveals[seat]) fail("ALREADY_REVEALED")
		const secret = seatSecret(next, seat)
		const choice = secret.initChoice
		if (!choice) fail("NO_COMMITMENT")
		const nonce = String(action.nonce ?? choice.nonce)
		if (action.cardId && action.cardId !== choice.cardId) fail("COMMIT_MISMATCH")
		if (initiativeCommit(choice.cardId, nonce) !== next.init.commitments[seat]) fail("COMMIT_MISMATCH")
		if (choice.nonce !== nonce) fail("COMMIT_MISMATCH")
		next.init.reveals[seat] = choice.cardId
		next.seats[seat].discard.push(choice.cardId)
		secret.initChoice = null
		updateCanControl(next, seat)
		const usaInit = rf.cardOf(next.init.reveals[0]).initiative
		const axisInit = rf.cardOf(next.init.reveals[1]).initiative
		let holder
		if (axisInit > usaInit) holder = 1
		else if (usaInit > axisInit) holder = 0
		else holder = next.initiative
		next.initiative = holder
		next.phase = rf.PHASE.PLAY
		next.active = holder
		next.current = holder
		next.turnsPlayed = 0
		outcome.holder = holder
		outcome.usaInitiative = usaInit
		outcome.axisInitiative = axisInit
		return { state: next, outcome }
	}

	if (type === "playCard") {
		const seat = ensurePlayingSeat(next, action)
		const card = rf.cardOf(action.cardId)
		if (card.fog) fail("FOG_NOT_PLAYABLE")
		const actionType = action.action
		if (actionType === "HUNKER") {
			if (next.scenario === 18 && seat === 0 && card.unitId && rf.scenarioRules(18).hillUnits.includes(card.unitId)) {
				fail("HILL_CARD_LOCKED")
			}
			const rules = rf.scenarioRules(next.scenario)
			const index = requireCardInHand(next, seat, card.id)
			next.seats[seat].hand.splice(index, 1)
			next.seats[seat].supply.push(card.id)
			updateCanControl(next, seat)
			outcome.hunkered = true
			let escape = null
			if (next.scenario === 21 && seat === 0 && card.unitId) {
				const pos = next.board.units[card.unitId]
				const name = pos ? tileName(next, pos.tile) : null
				if (pos && rules.exits.includes(name)) escape = escapeUnit(next, seat, card.unitId)
			}
			outcome.escape = escape
			finishCardUse(next, seat)
			checkWin(next)
			return { state: next, outcome }
		}
		if (!rf.ACTION_INDEX || !rf.ACTION_TYPES.includes(actionType)) fail("UNKNOWN_ACTION")
		if (!rf.cardAction(card, actionType)) fail("ACTION_NOT_ON_CARD")
		outcome.action = actionType
		Object.assign(outcome, playCardAction(next, seat, card, actionType, action) ?? {})
		if (outcome.suppressed) {
			finishCardUse(next, seat)
			checkWin(next)
			return { state: next, outcome }
		}
		finishCardUse(next, seat)
		checkWin(next)
		return { state: next, outcome }
	}

	if (type === "resolveCasualty") {
		if (!next.pending || next.pending.kind !== "casualty") fail("NO_PENDING_CASUALTY")
		const seat = next.pending.seat
		if (next.current !== seat) fail("NOT_CASUALTY_OWNER")
		const results = []
		for (const unitId of next.pending.units) {
			results.push(removeCardForUnit(next, seat, unitId))
		}
		next.pending = null
		if (next.phase === rf.PHASE.PRETURN && next.preturnUsed >= 3) {
			endPreturnInternal(next)
		} else if (next.phase === rf.PHASE.PLAY) {
			next.current = next.active
		}
		outcome.resolved = results
		checkWin(next)
		return { state: next, outcome }
	}

	if (type === "endTurn") {
		if (next.phase !== rf.PHASE.PLAY) fail("NOT_PLAY_PHASE")
		if (next.pending) fail("PENDING_CASUALTY")
		if (next.current !== next.active) fail("NOT_YOUR_TURN")
		const seat = next.active
		const player = next.seats[seat]
		for (const cardId of player.hand) player.discard.push(cardId)
		for (const cardId of player.playArea) player.discard.push(cardId)
		player.hand = []
		player.playArea = []
		updateCanControl(next, seat)
		if (next.turnsPlayed === 0) {
			next.turnsPlayed = 1
			next.active = 1 - seat
			next.current = next.active
		} else {
			next.round += 1
			next.turnsPlayed = 0
			next.phase = rf.PHASE.COMMIT
			next.active = null
			next.current = 0
			next.init = { commitments: [null, null], reveals: [null, null] }
		}
		outcome.endedTurn = seat
		// End turn does not change points/pins, but a side may already satisfy Beyond All Hope.
		checkWin(next)
		return { state: next, outcome }
	}

	if (type === "endPreturn") {
		if (next.phase !== rf.PHASE.PRETURN) fail("NOT_PRETURN")
		if (next.pending) fail("PENDING_CASUALTY")
		if (next.current !== 0) fail("NOT_PRETURN")
		endPreturnInternal(next)
		outcome.preturnEnded = true
		checkWin(next)
		return { state: next, outcome }
	}

	fail("UNKNOWN_ACTION_TYPE")
}

// --- UI/controller helpers -----------------------------------------------------
export function playableCardActions(state, cardId) {
	const card = rf.cardOf(cardId)
	if (card.fog) return []
	return card.actions.map((action) => action.type).filter((type) => !cardActionError(state, cardId, type))
}

// Probe the same rules as a real play, with fixed dice and cloned state; inspection never rolls or draws live cards.
export function cardActionError(state, cardId, actionType) {
	const card = rf.cardOf(cardId)
	const side = state.current
	const value = rf.actionValue(rf.cardAction(card, actionType)) ?? 1
	const start = card.unitId ? state.board.units[card.unitId]?.tile ?? spawnTileFor(state, side, card.unitId) : -1
	let choices = [{}]
	if (["MOVE", "SCOUT", "STALK"].includes(actionType)) {
		choices = neighborsOf(state, start).map((tile) => ({ path: [tile] }))
	} else if (actionType === "GUIDE") {
		choices = guideTargets(state, side).flatMap((targetUnitId) =>
			neighborsOf(state, state.board.units[targetUnitId].tile).map((tile) => ({ targetUnitId, path: [tile] })),
		)
	} else if (["ATTACK", "SUPPRESS"].includes(actionType)) {
		choices = Object.keys(state.board.units).map((targetUnitId) => ({ targetUnitId, dice: Array(value).fill(1) }))
	} else if (actionType === "TARGET") {
		choices = state.board.tiles.flatMap((tile, tileIndex) => tile ? [{ tileIndex }] : [])
	} else if (actionType === "BLAST") {
		const target = state.board.tiles.findIndex((tile) => tile?.mortarTarget[side])
		choices = [{ dice: Object.fromEntries(unitsOnTile(state, target).map((id) => [id, Array(value).fill(1)])) }]
	} else if (["BOLSTER", "INSPIRE"].includes(actionType)) {
		choices = [{ cards: [] }]
	} else if (actionType === "COMMAND") {
		choices = [{ count: 0 }]
	}
	let reason = "NO_LEGAL_TARGETS"
	for (const params of choices.length ? choices : [{}]) {
		try {
			applyAction(state, { type: "playCard", cardId, action: actionType, ...params })
			return null
		} catch (error) {
			if (!(error instanceof UNDError)) throw error
			reason = error.code
		}
	}
	return ["BAD_PATH_LENGTH", "ILLEGAL_MOVE", "NOT_ENEMY", "SELF_TARGET", "NO_TARGET", "SAME_TARGET", "TARGET_TOO_CLOSE"].includes(reason) ? "NO_LEGAL_TARGETS" : reason
}

export function actionDef(cardId, actionType) {
	return rf.cardAction(rf.cardOf(cardId), actionType)
}

export function currentSeatName(state) {
	return state.current === null || state.current === undefined ? null : rf.SEATS[state.current]
}

export function isPlayablePhase(state) {
	return state.phase === rf.PHASE.PLAY || state.phase === rf.PHASE.PRETURN
}

export function isValidTargetTile(state, side, unitId, tileIndex) {
	const pos = state.board.units[unitId]
	if (!pos) return false
	const tile = state.board.tiles[tileIndex]
	if (!tile) return false
	let currentTarget = null
	for (let index = 0; index < state.board.tiles.length; index++) {
		if (state.board.tiles[index]?.mortarTarget[side]) currentTarget = index
	}
	if (currentTarget === tileIndex) return false
	return hexDistance(state, pos.tile, tileIndex) >= 3
}

export function legalAttackTargets(state, side, unitId, actionType) {
	if (!state.board.units[unitId]) return []
	return Object.keys(state.board.units)
		.filter((targetId) => {
			if (targetId === unitId) return false
			const targetUnit = rf.unitOf(targetId)
			if (targetUnit.faction === rf.SEATS[side]) return false
			try {
				checkScenarioCombatRestrictions(state, side, unitId, actionType, targetId)
				return true
			} catch {
				return false
			}
		})
		.sort()
}

export function canUseBolster(state, side, cardId) {
	const card = rf.cardOf(cardId)
	const def = rf.cardAction(card, "BOLSTER")
	if (!def) return false
	const rules = rf.scenarioRules(state.scenario)
	if (state.scenario === 14 && side === 0 && !state.board.tiles.find((t) => t?.radio)?.controlled[0]) return false
	if (state.scenario === 21 && side === 0 && !state.board.special.outsideCamp) return false
	return true
}

export function canUseCommandAction(state, side, actionType) {
	const rules = rf.scenarioRules(state.scenario)
	if (state.scenario === 21 && side === 0 && ["GUIDE", "BOLSTER", "INSPIRE"].includes(actionType)) {
		return !!state.board.special.outsideCamp
	}
	return true
}

export function guideTargets(state, side) {
	const rules = rf.scenarioRules(state.scenario)
	if (state.scenario === 21 && side === 0 && !state.board.special.outsideCamp) return []
	return Object.keys(state.board.units)
		.filter((unitId) => {
			const unit = rf.unitOf(unitId)
			const pos = state.board.units[unitId]
			if (rf.seatForFaction(unit.faction) !== side || pos.suppressed) return false
			if (state.scenario === 20 && side === 1 && unit.role === "Machine Gunner") return false
			return true
		})
		.sort()
}
