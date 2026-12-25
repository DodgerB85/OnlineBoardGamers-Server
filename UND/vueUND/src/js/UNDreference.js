/**
 * Engine-side reference data. Card rules (faction, initiative, actions, values,
 * squads) come from the modular catalog loaded at start; display names, art ids
 * and symbols can therefore be replaced by editing the catalog and component files.
 */
import { SCENARIOS } from "./UNDscenarios.js"

export { SCENARIOS }

export const SEATS = ["USA", "AXIS"]
export const FACTION_CODES = ["USA", "AXIS"]
export const BOT_NAME = "UndBot"
export const SUPER_USERS = ["BotKickStarter", "mihai_dev"]
export const DEFAULT_ZOOM = 16
export const MIN_ZOOM = 8
export const KICKOUT_SOLO_DELAY_MS = 2 * 24 * 60 * 60 * 1000
export const MAX_ZOOM = 32

export const PHASE = {
	PRETURN: "PRETURN",
	COMMIT: "COMMIT",
	REVEAL: "REVEAL",
	PLAY: "PLAY",
	GAME_OVER: "GAME_OVER",
}

export const ACTION_TYPES = [
	"MOVE",
	"GUIDE",
	"SCOUT",
	"STALK",
	"BOLSTER",
	"COMMAND",
	"CONCEAL",
	"CONTROL",
	"INSPIRE",
	"RECON",
	"TARGET",
	"ATTACK",
	"SUPPRESS",
	"BLAST",
	"HUNKER",
]
export const ACTION_INDEX = Object.fromEntries(ACTION_TYPES.map((type, index) => [type, index]))

export const HIST_END_TURN = 0
export const HIST_END_PRETURN = 1
export const HIST_INIT_COMMIT = 2
export const HIST_INIT_COMMIT_REVEAL = 3
export const HIST_INIT_REVEAL = 4
export const HIST_PLAY = 5
export const HIST_RESOLVE_CASUALTY = 6
export const HIST_RESIGN = 7
export const HIST_KICKOUT = 8
export const HIST_REWIND = 9
export const HIST_ADMIN_EDIT = 10
export const HIST_PRETURN_END = 11

export const SO_PRIVATE = 1
export const SO_TRAINING_GAME = 102
export const SO_SCENARIO_BASE = 1000

export const DELETE_VOTE_TOPIC = "delete"
export const STATS_EXCLUDE_VOTE_TOPIC = "statsExclude"

export const SCENARIO_RULES = {
	10: { radioVP: true },
	14: {
		riverBanks: ["13A", "14A", "15A"],
		bridges: ["17A", "18A"],
		radioTower: true,
		scoutCReturns: true,
		church: "1B",
		extract: "8A",
	},
	15: { coalition: true },
	18: {
		hillUnits: ["USAriflemenA", "USAriflemenB", "USAmgA", "USAmgB"],
		safeHouse: "1B",
	},
	19: { radioVP: true },
	20: { utah: true },
	21: {
		camp: "1B",
		exits: ["7A", "9B", "5A", "12B"],
		river: ["14A"],
		bridge: "17A",
		lineOfSight: true,
		preturn: true,
		escapeUnits: [
			"USAriflemenA",
			"USAriflemenB",
			"USAriflemenC",
			"USAscoutsA",
			"USAscoutsB",
			"USAscoutsC",
			"USAmgA",
			"USAmgB",
			"USAmgC",
			"USAsnipers",
		],
	},
}

export const CARDS = {}
export const CARDS_BY_UNIT = {}
export const UNITS = {}
export const TILES = {}
let loadedCatalog = null

const ACTION_WORDS = [
	"BOLSTER",
	"COMMAND",
	"GUIDE",
	"INSPIRE",
	"SUPPRESS",
	"ATTACK",
	"CONCEAL",
	"CONTROL",
	"TARGET",
	"MOVE",
	"SCOUT",
	"STALK",
	"BLAST",
	"RECON",
]

function parseActionType(code) {
	const text = String(code).replace(/^(USA|AXI)/, "")
	return ACTION_WORDS.find((word) => text.startsWith(word)) ?? null
}

export function setCatalog(catalog) {
	if (!catalog || !Array.isArray(catalog.cards) || !Array.isArray(catalog.units) || !Array.isArray(catalog.tiles)) {
		throw new Error("Invalid modular catalog")
	}
	loadedCatalog = catalog
	for (const key of Object.keys(CARDS)) delete CARDS[key]
	for (const key of Object.keys(CARDS_BY_UNIT)) delete CARDS_BY_UNIT[key]
	for (const key of Object.keys(UNITS)) delete UNITS[key]
	for (const key of Object.keys(TILES)) delete TILES[key]
	for (const unit of catalog.units) UNITS[unit.id] = { ...unit }
	for (const tile of catalog.tiles) TILES[tile.id] = { ...tile }
	for (const source of catalog.cards) {
		const card = {
			...source,
			actions: source.actions.map((action) => ({ ...action, type: parseActionType(action.code) })),
			unitId: null,
		}
		if (!card.fog && card.role !== "Platoon Sergeant" && card.role !== "Platoon Guide" && card.role !== "Squad Leader") {
			const unit = Object.values(UNITS).find(
				(candidate) =>
					candidate.faction === card.faction &&
					candidate.role === card.role &&
					(candidate.squad ?? null) === (card.squad ?? null),
			)
			if (!unit) throw new Error(`No unit for card ${card.id}`)
			card.unitId = unit.id
		}
		CARDS[card.id] = card
		if (card.unitId) (CARDS_BY_UNIT[card.unitId] ??= []).push(card.id)
	}
	return loadedCatalog
}

export function getCatalog() {
	return loadedCatalog
}

export function scenarioRules(scenarioId) {
	return SCENARIO_RULES[scenarioId] ?? {}
}

export function cardOf(cardId) {
	const card = CARDS[cardId]
	if (!card) throw new Error(`Unknown card ${cardId}`)
	return card
}

export function unitOf(unitId) {
	const unit = UNITS[unitId]
	if (!unit) throw new Error(`Unknown unit ${unitId}`)
	return unit
}

export function seatKey(seat) {
	return SEATS[seat] ?? "USA"
}

export function seatForFaction(faction) {
	return faction === "AXIS" ? 1 : 0
}

export function otherSeat(seat) {
	return seat === 0 ? 1 : 0
}

export function actionValue(action) {
	const value = action?.value
	return value === null || value === undefined ? null : Number(value)
}

export function cardAction(card, type) {
	return card.actions.find((action) => action.type === type) ?? null
}

export function scenarioOf(id) {
	const scenario = SCENARIOS[id]
	if (!scenario) throw new Error(`Unknown scenario ${id}`)
	return scenario
}
