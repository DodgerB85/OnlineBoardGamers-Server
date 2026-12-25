/**
 * Compact persistence codec for Duck Dealer.
 *
 * Saves are a versioned positional tuple compressed as gzip(level 9)+base64:
 *   [EXPORT_VERSION, compactState, compactHistory, turn, opening, displayNames]
 *
 * Player names and display aliases stay strings; every other enum/node/gear
 * value is an index into the tables in DDLreference.js. Unknown fields are
 * carried in trailing extra slots so rule additions round-trip safely.
 */

import * as rf from "./DDLreference.js"

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key)

function clone(value) {
	return value === undefined ? undefined : JSON.parse(JSON.stringify(value))
}

function encodeEnum(table, value) {
	if (value === undefined) return null
	const index = table.indexOf(value)
	return index >= 0 ? index : value
}

function decodeEnum(table, value) {
	if (typeof value === "number" && Number.isInteger(value) && value >= 0 && table[value] !== undefined) return table[value]
	return value
}

function trimTrailingNulls(values) {
	while (values.length > 0 && (values[values.length - 1] === null || values[values.length - 1] === undefined)) values.pop()
	return values
}

function extrasFor(obj, knownKeys) {
	if (!obj || typeof obj !== "object") return null
	let extras = null
	for (const key of Object.keys(obj)) {
		if (knownKeys.has(key)) continue
		if (!extras) extras = {}
		extras[key] = clone(obj[key])
	}
	return extras
}

function mergeExtras(target, extras) {
	if (!extras || typeof extras !== "object") return target
	for (const [key, value] of Object.entries(extras)) target[key] = clone(value)
	return target
}

const PLAYER_KEYS = new Set([
	"name",
	"displayName",
	"colour",
	"score",
	"auctionBid",
	"missing",
	"energy",
	"virtual",
	"goods",
	"gear",
	"ship",
	"cubes",
	"privileges",
	"pathways",
	"freeTradeTiles",
	"collectQueue",
])
const BOARD_KEYS = new Set(["planets", "consumerSlots", "factoryStock", "trades", "turnCubes", "highways", "energyStock"])
const PLANET_KEYS = new Set(["id", "start", "mine", "site", "factory", "privileges", "pathways"])
const SITE_KEYS = new Set(["kind", "tileId", "built"])
const FACTORY_KEYS = new Set(["typeId"])
const SHIP_KEYS = new Set(["node"])
const PATHWAYS_KEYS = new Set(["placed", "in", "out"])
const TRADE_KEYS = new Set(["id", "from", "to", "give", "receive", "planetId", "status", "createdTurn"])
const TURN_CUBE_KEYS = new Set(["player", "turn"])
const MOVEMENT_KEYS = new Set(["remaining", "active"])
const PENDING_EXPLORE_KEYS = new Set(["player", "planetId"])
const FLOW_KEYS = new Set([
	"turn",
	"phase",
	"turnOrder",
	"fullTurnOrder",
	"setup",
	"actionTurn",
	"turnType",
	"actionStage",
	"freeActionTurn",
	"freeHighwaysLeft",
	"movement",
	"pendingExplore",
	"finalPositions",
	"winnerNames",
	"endReason",
])
const SETUP_KEYS = new Set([
	"auction",
	"stage",
	"gearDone",
	"planetDone",
	"auctionBids",
	"auctionOrder",
	"auctionPositions",
	"tiebreakPlayers",
	"auctionResolved",
])

function defaultPlayer(name = "", index = 0) {
	return {
		name,
		displayName: name,
		colour: index % rf.ALL_COLOURS.length,
		score: 0,
		auctionBid: 0,
		energy: [0, 0, 0],
		virtual: [0, 0, 0],
		goods: [],
		gear: Array(rf.SHIP_SLOTS.length).fill(null),
		ship: { node: null },
		cubes: rf.STARTING_CUBES,
		privileges: rf.STARTING_PRIVILEGES,
		pathways: { placed: false, in: null, out: null },
		freeTradeTiles: [],
		collectQueue: [],
	}
}

function defaultBoard() {
	return {
		planets: [],
		consumerSlots: [[], []],
		factoryStock: [],
		trades: [],
		turnCubes: [],
		highways: {},
		energyStock: [rf.ENERGY_STOCK_PER_COLOUR, rf.ENERGY_STOCK_PER_COLOUR, rf.ENERGY_STOCK_PER_COLOUR],
	}
}

function defaultSetup() {
	return {
		auction: false,
		stage: rf.TURN_SETUP_GEAR,
		gearDone: [],
		planetDone: [],
		auctionBids: {},
		auctionOrder: [],
		tiebreakPlayers: [],
		auctionResolved: true,
	}
}

function defaultGameflow() {
	return {
		turn: 1,
		phase: rf.PHASE_SETUP,
		turnOrder: [],
		fullTurnOrder: [],
		setup: defaultSetup(),
		actionTurn: 1,
		turnType: rf.TURN_CHOOSE,
		actionStage: rf.ACT_NONE,
		freeActionTurn: false,
		freeHighwaysLeft: 0,
		movement: { remaining: 0, active: false },
		pendingExplore: null,
		finalPositions: [],
		winnerNames: [],
		endReason: null,
	}
}

function compactVector(values) {
	if (!Array.isArray(values)) return null
	const out = [...values]
	while (out.length > 0 && out[out.length - 1] === 0) out.pop()
	return out
}

function expandVector(values) {
	if (!Array.isArray(values)) return null
	return [0, 1, 2].map((index) => (values[index] === undefined ? 0 : values[index]))
}

function compactNode(node) {
	if (node === null || node === undefined) return null
	if (typeof node !== "string") return node
	const index = rf.NODE_INDEX[node]
	return index === undefined ? node : index
}

function expandNode(value) {
	if (typeof value === "number" && Number.isInteger(value) && value >= 0 && value < rf.NODE_VALUES.length) return rf.NODE_VALUES[value]
	return value
}

function compactGear(gear) {
	if (!Array.isArray(gear)) return null
	const out = gear.map((value) => {
		if (value === null || value === undefined) return -1
		const index = rf.GEAR_VALUES.indexOf(value)
		return index >= 0 ? index : value
	})
	while (out.length > 0 && out[out.length - 1] === -1) out.pop()
	return out
}

function expandGear(values) {
	if (!Array.isArray(values)) return null
	const out = Array(rf.SHIP_SLOTS.length).fill(null)
	for (let index = 0; index < values.length && index < out.length; index++) {
		const value = values[index]
		if (value === null || value === undefined || value === -1) continue
		out[index] = typeof value === "number" && rf.GEAR_VALUES[value] !== undefined ? rf.GEAR_VALUES[value] : value
	}
	return out
}

function compactShip(ship) {
	if (ship === null || ship === undefined) return null
	if (typeof ship !== "object") return ship
	const out = [compactNode(ship.node === undefined ? null : ship.node)]
	const extra = extrasFor(ship, SHIP_KEYS)
	if (extra) out.push(extra)
	return trimTrailingNulls(out)
}

function expandShip(values) {
	if (values === null || values === undefined) return null
	if (!Array.isArray(values)) return values
	return mergeExtras({ node: expandNode(values[0] ?? null) }, values[1])
}

function compactPathways(pathways) {
	if (pathways === null || pathways === undefined) return null
	const out = [pathways.placed ? 1 : 0, pathways.in === null || pathways.in === undefined ? -1 : pathways.in, pathways.out === null || pathways.out === undefined ? -1 : pathways.out]
	const extra = extrasFor(pathways, PATHWAYS_KEYS)
	if (extra) out.push(extra)
	return out
}

function expandPathways(values) {
	if (!Array.isArray(values)) return { placed: false, in: null, out: null }
	const out = {
		placed: Boolean(values[0]),
		in: values[1] === null || values[1] === undefined || values[1] < 0 ? null : values[1],
		out: values[2] === null || values[2] === undefined || values[2] < 0 ? null : values[2],
	}
	return mergeExtras(out, values[3])
}

function compactFreeTradeTiles(tiles) {
	if (!Array.isArray(tiles)) return null
	return tiles.map((key) => {
		if (typeof key !== "string") return key
		const [planetText, kind] = key.split(":")
		const planetId = Number(planetText)
		const kindIndex = rf.PRIVILEGE_KIND_VALUES.indexOf(kind)
		if (Number.isInteger(planetId) && planetId >= 0 && kindIndex >= 0) return planetId * rf.PRIVILEGE_KIND_VALUES.length + kindIndex
		return key
	})
}

function expandFreeTradeTiles(values) {
	if (!Array.isArray(values)) return []
	return values.map((value) => {
		if (typeof value !== "number") return value
		const planetId = Math.floor(value / rf.PRIVILEGE_KIND_VALUES.length)
		const kind = rf.PRIVILEGE_KIND_VALUES[value % rf.PRIVILEGE_KIND_VALUES.length]
		return kind ? `${planetId}:${kind}` : value
	})
}

function compactPlayer(player, index) {
	const source = player || {}
	const out = []
	out[rf.PS_NAME] = source.name === undefined ? null : source.name
	out[rf.PS_DISPLAY_NAME] = source.displayName === undefined || source.displayName === source.name ? null : source.displayName
	out[rf.PS_COLOUR] = source.colour === undefined ? null : source.colour
	out[rf.PS_SCORE] = source.score === undefined ? null : source.score
	out[rf.PS_AUCTION_BID] = source.auctionBid === undefined ? null : source.auctionBid
	out[rf.PS_MISSING] = hasOwn(source, "missing") ? (source.missing ? 1 : 0) : null
	out[rf.PS_ENERGY] = compactVector(source.energy)
	out[rf.PS_VIRTUAL] = compactVector(source.virtual)
	out[rf.PS_GOODS] = Array.isArray(source.goods) ? [...source.goods] : null
	out[rf.PS_GEAR] = compactGear(source.gear)
	out[rf.PS_SHIP] = compactShip(source.ship)
	out[rf.PS_CUBES] = source.cubes === undefined ? null : source.cubes
	out[rf.PS_PRIVILEGES] = source.privileges === undefined ? null : source.privileges
	out[rf.PS_PATHWAYS] = compactPathways(source.pathways)
	out[rf.PS_FREE_TRADE_TILES] = compactFreeTradeTiles(source.freeTradeTiles)
	out[rf.PS_COLLECT_QUEUE] = Array.isArray(source.collectQueue) ? [...source.collectQueue] : null
	const extra = extrasFor(source, PLAYER_KEYS)
	if (extra) out[rf.PS_EXTRA] = extra
	return trimTrailingNulls(out)
}

function expandPlayer(values, index) {
	const tuple = Array.isArray(values) ? values : []
	const name = tuple[rf.PS_NAME] === null || tuple[rf.PS_NAME] === undefined ? "" : tuple[rf.PS_NAME]
	const player = defaultPlayer(name, index)
	if (tuple[rf.PS_DISPLAY_NAME] !== null && tuple[rf.PS_DISPLAY_NAME] !== undefined) player.displayName = tuple[rf.PS_DISPLAY_NAME]
	if (tuple[rf.PS_COLOUR] !== null && tuple[rf.PS_COLOUR] !== undefined) player.colour = tuple[rf.PS_COLOUR]
	if (tuple[rf.PS_SCORE] !== null && tuple[rf.PS_SCORE] !== undefined) player.score = tuple[rf.PS_SCORE]
	if (tuple[rf.PS_AUCTION_BID] !== null && tuple[rf.PS_AUCTION_BID] !== undefined) player.auctionBid = tuple[rf.PS_AUCTION_BID]
	if (tuple[rf.PS_MISSING] !== null && tuple[rf.PS_MISSING] !== undefined) player.missing = Boolean(tuple[rf.PS_MISSING])
	const energy = expandVector(tuple[rf.PS_ENERGY])
	if (energy) player.energy = energy
	const virtual = expandVector(tuple[rf.PS_VIRTUAL])
	if (virtual) player.virtual = virtual
	if (Array.isArray(tuple[rf.PS_GOODS])) player.goods = [...tuple[rf.PS_GOODS]]
	const gear = expandGear(tuple[rf.PS_GEAR])
	if (gear) player.gear = gear
	const ship = expandShip(tuple[rf.PS_SHIP])
	if (ship !== null) player.ship = ship
	if (tuple[rf.PS_CUBES] !== null && tuple[rf.PS_CUBES] !== undefined) player.cubes = tuple[rf.PS_CUBES]
	if (tuple[rf.PS_PRIVILEGES] !== null && tuple[rf.PS_PRIVILEGES] !== undefined) player.privileges = tuple[rf.PS_PRIVILEGES]
	if (Array.isArray(tuple[rf.PS_PATHWAYS])) player.pathways = expandPathways(tuple[rf.PS_PATHWAYS])
	if (Array.isArray(tuple[rf.PS_FREE_TRADE_TILES])) player.freeTradeTiles = expandFreeTradeTiles(tuple[rf.PS_FREE_TRADE_TILES])
	if (Array.isArray(tuple[rf.PS_COLLECT_QUEUE])) player.collectQueue = [...tuple[rf.PS_COLLECT_QUEUE]]
	mergeExtras(player, tuple[rf.PS_EXTRA])
	return player
}

function compactSite(site) {
	if (site === null || site === undefined) return null
	if (typeof site !== "object") return site
	const out = [encodeEnum(rf.SITE_KIND_VALUES, site.kind), site.tileId === undefined ? null : site.tileId, site.built ? 1 : 0]
	const extra = extrasFor(site, SITE_KEYS)
	if (extra) out[rf.SITE_EXTRA] = extra
	return trimTrailingNulls(out)
}

function expandSite(values) {
	if (values === null || values === undefined) return null
	if (!Array.isArray(values)) return values
	const site = {
		kind: decodeEnum(rf.SITE_KIND_VALUES, values[rf.SITE_KIND]),
		tileId: values[rf.SITE_TILE_ID],
		built: Boolean(values[rf.SITE_BUILT]),
	}
	return mergeExtras(site, values[rf.SITE_EXTRA])
}

function compactFactory(factory) {
	if (factory === null || factory === undefined) return null
	if (typeof factory !== "object") return factory
	const out = [factory.typeId === undefined ? null : factory.typeId]
	const extra = extrasFor(factory, FACTORY_KEYS)
	if (extra) out[rf.FACTORY_EXTRA] = extra
	return trimTrailingNulls(out)
}

function expandFactory(values) {
	if (values === null || values === undefined) return null
	if (!Array.isArray(values)) return values
	return mergeExtras({ typeId: values[rf.FACTORY_TYPE_ID] }, values[rf.FACTORY_EXTRA])
}

function compactPrivileges(privileges) {
	if (privileges === null || privileges === undefined) return null
	const out = rf.PRIVILEGE_KIND_VALUES.map((kind) => (hasOwn(privileges, kind) ? privileges[kind] : null))
	const extra = extrasFor(privileges, new Set(rf.PRIVILEGE_KIND_VALUES))
	if (extra) out.push(extra)
	return out
}

function expandPrivileges(values) {
	if (!Array.isArray(values)) return { mine: -1, site: -1, factory: -1 }
	const out = {}
	rf.PRIVILEGE_KIND_VALUES.forEach((kind, index) => {
		const value = values[index]
		out[kind] = value === null || value === undefined ? -1 : value
	})
	return mergeExtras(out, values[rf.PRIVILEGE_KIND_VALUES.length])
}

function compactPathway(pathway) {
	if (pathway === null || pathway === undefined) return null
	return [pathway.owner === undefined ? null : pathway.owner, encodeEnum(rf.PATHWAY_DIR_VALUES, pathway.dir), extrasFor(pathway, new Set(["owner", "dir"]))]
}

function expandPathway(values) {
	if (!Array.isArray(values)) return values
	const pathway = { owner: values[rf.PATHWAY_OWNER], dir: decodeEnum(rf.PATHWAY_DIR_VALUES, values[rf.PATHWAY_DIR]) }
	return mergeExtras(pathway, values[rf.PATHWAY_EXTRA])
}

function compactPlanet(planet) {
	const source = planet || {}
	const out = []
	out[rf.PLANET_ID] = source.id === undefined ? null : source.id
	out[rf.PLANET_START] = source.start === undefined ? null : source.start ? 1 : 0
	out[rf.PLANET_MINE] = source.mine === undefined ? null : source.mine
	out[rf.PLANET_SITE] = compactSite(source.site)
	out[rf.PLANET_FACTORY] = compactFactory(source.factory)
	out[rf.PLANET_PRIVILEGES] = compactPrivileges(source.privileges)
	out[rf.PLANET_PATHWAYS] = Array.isArray(source.pathways) ? source.pathways.map(compactPathway) : null
	const extra = extrasFor(source, PLANET_KEYS)
	if (extra) out[rf.PLANET_EXTRA] = extra
	return trimTrailingNulls(out)
}

function expandPlanet(values) {
	const tuple = Array.isArray(values) ? values : []
	const planet = {
		id: tuple[rf.PLANET_ID],
		start: Boolean(tuple[rf.PLANET_START]),
		mine: tuple[rf.PLANET_MINE] === undefined ? null : tuple[rf.PLANET_MINE],
		site: expandSite(tuple[rf.PLANET_SITE]),
		factory: expandFactory(tuple[rf.PLANET_FACTORY]),
		privileges: expandPrivileges(tuple[rf.PLANET_PRIVILEGES]),
		pathways: Array.isArray(tuple[rf.PLANET_PATHWAYS]) ? tuple[rf.PLANET_PATHWAYS].map(expandPathway) : [],
	}
	return mergeExtras(planet, tuple[rf.PLANET_EXTRA])
}

function compactTrade(trade) {
	const source = trade || {}
	const out = []
	out[rf.TRADE_ID] = source.id === undefined ? null : source.id
	out[rf.TRADE_FROM] = source.from === undefined ? null : source.from
	out[rf.TRADE_TO] = source.to === undefined ? null : source.to
	out[rf.TRADE_GIVE] = Array.isArray(source.give) ? [...source.give] : null
	out[rf.TRADE_RECEIVE] = Array.isArray(source.receive) ? [...source.receive] : null
	out[rf.TRADE_PLANET_ID] = source.planetId === undefined ? null : source.planetId
	out[rf.TRADE_STATUS] = encodeEnum(rf.TRADE_STATUS_VALUES, source.status)
	out[rf.TRADE_CREATED_TURN] = source.createdTurn === undefined ? null : source.createdTurn
	const extra = extrasFor(source, TRADE_KEYS)
	if (extra) out[rf.TRADE_EXTRA] = extra
	return trimTrailingNulls(out)
}

function expandTrade(values) {
	const tuple = Array.isArray(values) ? values : []
	const trade = {
		id: tuple[rf.TRADE_ID],
		from: tuple[rf.TRADE_FROM],
		to: tuple[rf.TRADE_TO],
		give: Array.isArray(tuple[rf.TRADE_GIVE]) ? [...tuple[rf.TRADE_GIVE]] : [],
		receive: Array.isArray(tuple[rf.TRADE_RECEIVE]) ? [...tuple[rf.TRADE_RECEIVE]] : [],
		planetId: tuple[rf.TRADE_PLANET_ID],
		status: decodeEnum(rf.TRADE_STATUS_VALUES, tuple[rf.TRADE_STATUS]),
		createdTurn: tuple[rf.TRADE_CREATED_TURN],
	}
	return mergeExtras(trade, tuple[rf.TRADE_EXTRA])
}

function compactTurnCube(cube) {
	const source = cube || {}
	const out = [source.player === undefined ? null : source.player, source.turn === undefined ? null : source.turn]
	const extra = extrasFor(source, TURN_CUBE_KEYS)
	if (extra) out.push(extra)
	return trimTrailingNulls(out)
}

function expandTurnCube(values) {
	if (!Array.isArray(values)) return values
	return mergeExtras({ player: values[0], turn: values[1] }, values[2])
}

function compactHighways(highways) {
	if (highways === null || highways === undefined) return null
	return Object.entries(highways).map(([node, owner]) => [compactNode(node), owner])
}

function expandHighways(values) {
	if (!Array.isArray(values)) return {}
	const out = {}
	for (const entry of values) {
		if (!Array.isArray(entry) || entry.length < 2) continue
		out[expandNode(entry[0])] = entry[1]
	}
	return out
}

function compactFactoryStock(stock) {
	const source = stock || {}
	const out = [source.id === undefined ? null : source.id, source.count === undefined ? null : source.count]
	const extra = extrasFor(source, new Set(["id", "count"]))
	if (extra) out.push(extra)
	return trimTrailingNulls(out)
}

function expandFactoryStock(values) {
	if (!Array.isArray(values)) return values
	return mergeExtras({ id: values[0], count: values[1] }, values[2])
}

function compactBoard(board) {
	if (board === null || board === undefined) return null
	const out = []
	out[rf.BOARD_PLANETS] = Array.isArray(board.planets) ? board.planets.map(compactPlanet) : null
	out[rf.BOARD_CONSUMER_SLOTS] = Array.isArray(board.consumerSlots) ? clone(board.consumerSlots) : null
	out[rf.BOARD_FACTORY_STOCK] = Array.isArray(board.factoryStock) ? board.factoryStock.map(compactFactoryStock) : null
	out[rf.BOARD_TRADES] = Array.isArray(board.trades) ? board.trades.map(compactTrade) : null
	out[rf.BOARD_TURN_CUBES] = Array.isArray(board.turnCubes) ? board.turnCubes.map(compactTurnCube) : null
	out[rf.BOARD_HIGHWAYS] = compactHighways(board.highways)
	out[rf.BOARD_ENERGY_STOCK] = Array.isArray(board.energyStock) ? [...board.energyStock] : null
	const extra = extrasFor(board, BOARD_KEYS)
	if (extra) out[rf.BOARD_EXTRA] = extra
	return trimTrailingNulls(out)
}

function expandBoard(values) {
	const board = defaultBoard()
	if (!Array.isArray(values)) return board
	if (Array.isArray(values[rf.BOARD_PLANETS])) board.planets = values[rf.BOARD_PLANETS].map(expandPlanet)
	if (Array.isArray(values[rf.BOARD_CONSUMER_SLOTS])) board.consumerSlots = clone(values[rf.BOARD_CONSUMER_SLOTS])
	if (Array.isArray(values[rf.BOARD_FACTORY_STOCK])) board.factoryStock = values[rf.BOARD_FACTORY_STOCK].map(expandFactoryStock)
	if (Array.isArray(values[rf.BOARD_TRADES])) board.trades = values[rf.BOARD_TRADES].map(expandTrade)
	if (Array.isArray(values[rf.BOARD_TURN_CUBES])) board.turnCubes = values[rf.BOARD_TURN_CUBES].map(expandTurnCube)
	if (values[rf.BOARD_HIGHWAYS] !== null && values[rf.BOARD_HIGHWAYS] !== undefined) board.highways = expandHighways(values[rf.BOARD_HIGHWAYS])
	if (Array.isArray(values[rf.BOARD_ENERGY_STOCK])) board.energyStock = [...values[rf.BOARD_ENERGY_STOCK]]
	return mergeExtras(board, values[rf.BOARD_EXTRA])
}

function compactMovement(movement) {
	if (movement === null || movement === undefined) return null
	const out = [movement.remaining === undefined ? 0 : movement.remaining, movement.active ? 1 : 0]
	const extra = extrasFor(movement, MOVEMENT_KEYS)
	if (extra) out.push(extra)
	return trimTrailingNulls(out)
}

function expandMovement(values) {
	if (!Array.isArray(values)) return { remaining: 0, active: false }
	const movement = { remaining: values[0] === null || values[0] === undefined ? 0 : values[0], active: Boolean(values[1]) }
	return mergeExtras(movement, values[2])
}

function compactPendingExplore(pending) {
	if (pending === null || pending === undefined) return null
	const out = [pending.player === undefined ? null : pending.player, pending.planetId === undefined ? null : pending.planetId]
	const extra = extrasFor(pending, PENDING_EXPLORE_KEYS)
	if (extra) out.push(extra)
	return trimTrailingNulls(out)
}

function expandPendingExplore(values) {
	if (values === null || values === undefined) return null
	if (!Array.isArray(values)) return values
	return mergeExtras({ player: values[0], planetId: values[1] }, values[2])
}

function compactNameList(names, players) {
	if (!Array.isArray(names)) return null
	return names.map((name) => {
		if (typeof name !== "string") return name
		const index = players.findIndex((player) => player && player.name === name)
		return index >= 0 ? index : name
	})
}

function expandNameList(values, players) {
	if (!Array.isArray(values)) return []
	return values.map((value) => {
		if (typeof value === "number" && Number.isInteger(value) && value >= 0 && players[value]) return players[value].name
		return value
	})
}

function compactSetup(setup) {
	if (setup === null || setup === undefined) return null
	const out = []
	out[rf.SETUP_AUCTION] = setup.auction === undefined ? null : setup.auction ? 1 : 0
	out[rf.SETUP_STAGE] = setup.stage === undefined ? null : encodeEnum(rf.SETUP_STAGE_VALUES, setup.stage)
	out[rf.SETUP_GEAR_DONE] = Array.isArray(setup.gearDone) ? [...setup.gearDone] : null
	out[rf.SETUP_PLANET_DONE] = Array.isArray(setup.planetDone) ? [...setup.planetDone] : null
	out[rf.SETUP_AUCTION_BIDS] = setup.auctionBids === undefined ? null : Object.entries(setup.auctionBids || {}).map(([key, value]) => [key, value])
	out[rf.SETUP_AUCTION_ORDER] = Array.isArray(setup.auctionOrder) ? [...setup.auctionOrder] : null
	out[rf.SETUP_AUCTION_POSITIONS] = Array.isArray(setup.auctionPositions) ? [...setup.auctionPositions] : null
	out[rf.SETUP_TIEBREAK_PLAYERS] = Array.isArray(setup.tiebreakPlayers) ? [...setup.tiebreakPlayers] : null
	out[rf.SETUP_AUCTION_RESOLVED] = setup.auctionResolved === undefined ? null : setup.auctionResolved ? 1 : 0
	const extra = extrasFor(setup, SETUP_KEYS)
	if (extra) out[rf.SETUP_EXTRA] = extra
	return trimTrailingNulls(out)
}

function expandSetup(values) {
	if (values === null || values === undefined) return defaultSetup()
	if (!Array.isArray(values)) return defaultSetup()
	const setup = {}
	if (values[rf.SETUP_AUCTION] !== null && values[rf.SETUP_AUCTION] !== undefined) setup.auction = Boolean(values[rf.SETUP_AUCTION])
	if (values[rf.SETUP_STAGE] !== null && values[rf.SETUP_STAGE] !== undefined) setup.stage = decodeEnum(rf.SETUP_STAGE_VALUES, values[rf.SETUP_STAGE])
	if (Array.isArray(values[rf.SETUP_GEAR_DONE])) setup.gearDone = [...values[rf.SETUP_GEAR_DONE]]
	if (Array.isArray(values[rf.SETUP_PLANET_DONE])) setup.planetDone = [...values[rf.SETUP_PLANET_DONE]]
	if (Array.isArray(values[rf.SETUP_AUCTION_BIDS])) {
		setup.auctionBids = Object.fromEntries(values[rf.SETUP_AUCTION_BIDS].map((entry) => (Array.isArray(entry) ? [entry[0], entry[1]] : entry)))
	}
	if (Array.isArray(values[rf.SETUP_AUCTION_ORDER])) setup.auctionOrder = [...values[rf.SETUP_AUCTION_ORDER]]
	if (Array.isArray(values[rf.SETUP_AUCTION_POSITIONS])) setup.auctionPositions = [...values[rf.SETUP_AUCTION_POSITIONS]]
	if (Array.isArray(values[rf.SETUP_TIEBREAK_PLAYERS])) setup.tiebreakPlayers = [...values[rf.SETUP_TIEBREAK_PLAYERS]]
	if (values[rf.SETUP_AUCTION_RESOLVED] !== null && values[rf.SETUP_AUCTION_RESOLVED] !== undefined) setup.auctionResolved = Boolean(values[rf.SETUP_AUCTION_RESOLVED])
	return mergeExtras(setup, values[rf.SETUP_EXTRA])
}

function compactGameflow(gameflow, { forGameOver = false, players = [] } = {}) {
	const source = gameflow || {}
	const out = []
	out[rf.FLOW_TURN] = source.turn === undefined ? null : source.turn
	out[rf.FLOW_PHASE] = source.phase === undefined ? null : source.phase
	out[rf.FLOW_TURN_ORDER] = Array.isArray(source.turnOrder) ? [...source.turnOrder] : null
	out[rf.FLOW_FULL_TURN_ORDER] = Array.isArray(source.fullTurnOrder) ? [...source.fullTurnOrder] : null
	if (!forGameOver) {
		out[rf.FLOW_SETUP] = compactSetup(source.setup)
		out[rf.FLOW_ACTION_TURN] = source.actionTurn === undefined ? null : source.actionTurn
		out[rf.FLOW_TURN_TYPE] = source.turnType === undefined ? null : encodeEnum(rf.TURN_TYPE_VALUES, source.turnType)
		out[rf.FLOW_ACTION_STAGE] = source.actionStage === undefined ? null : source.actionStage
		out[rf.FLOW_FREE_ACTION_TURN] = source.freeActionTurn === undefined ? null : source.freeActionTurn ? 1 : 0
		out[rf.FLOW_FREE_HIGHWAYS_LEFT] = source.freeHighwaysLeft === undefined ? null : source.freeHighwaysLeft
		out[rf.FLOW_MOVEMENT] = compactMovement(source.movement)
		out[rf.FLOW_PENDING_EXPLORE] = compactPendingExplore(source.pendingExplore)
	} else if (source.turnType !== undefined) {
		out[rf.FLOW_TURN_TYPE] = encodeEnum(rf.TURN_TYPE_VALUES, source.turnType)
	}
	out[rf.FLOW_FINAL_POSITIONS] = Array.isArray(source.finalPositions) ? source.finalPositions.map((group) => (Array.isArray(group) ? [...group] : group)) : null
	out[rf.FLOW_WINNER_NAMES] = compactNameList(source.winnerNames, players)
	if (hasOwn(source, "endReason")) {
		out[rf.FLOW_END_REASON] = source.endReason === null || source.endReason === undefined ? null : encodeEnum(rf.END_REASON_VALUES, source.endReason)
	}
	const extra = extrasFor(source, FLOW_KEYS)
	if (extra) out[rf.FLOW_EXTRA] = extra
	return trimTrailingNulls(out)
}

function expandGameflow(values, { forGameOver = false, players = [] } = {}) {
	const gameflow = defaultGameflow()
	if (!Array.isArray(values)) return gameflow
	if (values[rf.FLOW_TURN] !== null && values[rf.FLOW_TURN] !== undefined) gameflow.turn = values[rf.FLOW_TURN]
	if (values[rf.FLOW_PHASE] !== null && values[rf.FLOW_PHASE] !== undefined) gameflow.phase = values[rf.FLOW_PHASE]
	if (Array.isArray(values[rf.FLOW_TURN_ORDER])) gameflow.turnOrder = [...values[rf.FLOW_TURN_ORDER]]
	if (Array.isArray(values[rf.FLOW_FULL_TURN_ORDER])) gameflow.fullTurnOrder = [...values[rf.FLOW_FULL_TURN_ORDER]]
	if (values[rf.FLOW_SETUP] !== null && values[rf.FLOW_SETUP] !== undefined) gameflow.setup = expandSetup(values[rf.FLOW_SETUP])
	if (!forGameOver) {
		if (values[rf.FLOW_ACTION_TURN] !== null && values[rf.FLOW_ACTION_TURN] !== undefined) gameflow.actionTurn = values[rf.FLOW_ACTION_TURN]
		if (values[rf.FLOW_TURN_TYPE] !== null && values[rf.FLOW_TURN_TYPE] !== undefined) gameflow.turnType = decodeEnum(rf.TURN_TYPE_VALUES, values[rf.FLOW_TURN_TYPE])
		if (values[rf.FLOW_ACTION_STAGE] !== null && values[rf.FLOW_ACTION_STAGE] !== undefined) gameflow.actionStage = values[rf.FLOW_ACTION_STAGE]
		if (values[rf.FLOW_FREE_ACTION_TURN] !== null && values[rf.FLOW_FREE_ACTION_TURN] !== undefined) gameflow.freeActionTurn = Boolean(values[rf.FLOW_FREE_ACTION_TURN])
		if (values[rf.FLOW_FREE_HIGHWAYS_LEFT] !== null && values[rf.FLOW_FREE_HIGHWAYS_LEFT] !== undefined) gameflow.freeHighwaysLeft = values[rf.FLOW_FREE_HIGHWAYS_LEFT]
		if (values[rf.FLOW_MOVEMENT] !== null && values[rf.FLOW_MOVEMENT] !== undefined) gameflow.movement = expandMovement(values[rf.FLOW_MOVEMENT])
		if (values[rf.FLOW_PENDING_EXPLORE] !== null && values[rf.FLOW_PENDING_EXPLORE] !== undefined) gameflow.pendingExplore = expandPendingExplore(values[rf.FLOW_PENDING_EXPLORE])
	} else if (values[rf.FLOW_TURN_TYPE] !== null && values[rf.FLOW_TURN_TYPE] !== undefined) {
		gameflow.turnType = decodeEnum(rf.TURN_TYPE_VALUES, values[rf.FLOW_TURN_TYPE])
	}
	if (Array.isArray(values[rf.FLOW_FINAL_POSITIONS])) {
		gameflow.finalPositions = values[rf.FLOW_FINAL_POSITIONS].map((group) => (Array.isArray(group) ? [...group] : group))
	}
	if (Array.isArray(values[rf.FLOW_WINNER_NAMES])) gameflow.winnerNames = expandNameList(values[rf.FLOW_WINNER_NAMES], players)
	if (values[rf.FLOW_END_REASON] !== undefined && values[rf.FLOW_END_REASON] !== null) {
		gameflow.endReason = decodeEnum(rf.END_REASON_VALUES, values[rf.FLOW_END_REASON])
	}
	return mergeExtras(gameflow, values[rf.FLOW_EXTRA])
}

function nodeToIndex(node) {
	if (node === null || node === undefined) return node
	if (typeof node === "number") return node
	const index = rf.NODE_INDEX[node]
	return index === undefined ? node : index
}

function indexToNode(value) {
	if (typeof value === "number" && rf.NODE_VALUES[value] !== undefined) return rf.NODE_VALUES[value]
	return value
}

function compactActionParam(key, value) {
	if (value === null || value === undefined) return value
	switch (key) {
		case "gear":
			return Array.isArray(value) ? value.map((item) => rf.GEAR_VALUES.indexOf(item)) : typeof value === "string" ? rf.GEAR_VALUES.indexOf(value) : value
		case "node":
		case "reuseHighwayNode":
		case "from":
			return nodeToIndex(value)
		case "path":
			return Array.isArray(value) ? value.map(nodeToIndex) : value
		case "shortage":
		case "fromQueue":
		case "free":
			return value ? 1 : 0
		case "kind":
		case "sourceKind":
			return typeof value === "string" ? rf.PRIVILEGE_KIND_VALUES.indexOf(value) : value
		default:
			return value
	}
}

function expandActionParam(key, value) {
	if (value === null || value === undefined) return value
	switch (key) {
		case "gear":
			return Array.isArray(value) ? value.map((index) => rf.GEAR_VALUES[index] ?? index) : (rf.GEAR_VALUES[value] ?? value)
		case "node":
		case "reuseHighwayNode":
		case "from":
			return indexToNode(value)
		case "path":
			return Array.isArray(value) ? value.map(indexToNode) : value
		case "shortage":
		case "fromQueue":
		case "free":
			return Boolean(value)
		case "kind":
		case "sourceKind":
			return rf.PRIVILEGE_KIND_VALUES[value] ?? value
		default:
			return value
	}
}

/** Compact action payload: [mask, ...indexed values]. Returns null when the action has no parameters. */
export function compactHistoryActionParams(action) {
	if (!action) return null
	const keys = Object.keys(action).filter((key) => key !== "type" && action[key] !== undefined)
	if (keys.length === 0) return null
	if (keys.some((key) => !(key in rf.ACTION_PARAM_BIT))) throw new Error(`Unknown DDL action parameter: ${keys.find((key) => !(key in rf.ACTION_PARAM_BIT))}`)
	let mask = 0
	const values = []
	for (const key of rf.ACTION_PARAM_KEYS) {
		if (!(key in action) || action[key] === undefined) continue
		mask |= rf.ACTION_PARAM_BIT[key]
		values.push(compactActionParam(key, action[key]))
	}
	return [mask, ...values]
}

export function expandHistoryAction(code, payload) {
	const type = rf.actionTypeByCode(code)
	if (!type) return null
	if (!Array.isArray(payload)) return { type }
	const [mask, ...values] = payload
	const action = { type }
	let index = 0
	for (const key of rf.ACTION_PARAM_KEYS) {
		if (!(mask & rf.ACTION_PARAM_BIT[key])) continue
		action[key] = expandActionParam(key, values[index++])
	}
	return action
}

// History rows are already written as compact numeric tuples by addHistory.
export function compactHistory(history) {
	return Array.isArray(history) ? JSON.parse(JSON.stringify(history)) : []
}

export function expandHistory(history) {
	return Array.isArray(history) ? JSON.parse(JSON.stringify(history)) : []
}

export function compactState(state, { forGameOver = false } = {}) {
	const source = state || {}
	const players = (source.players || []).map((player, index) => compactPlayer(player, index))
	const out = []
	out[rf.STATE_PLAYERS] = players
	out[rf.STATE_BOARD] = compactBoard(source.board)
	out[rf.STATE_GAMEFLOW] = compactGameflow(source.gameflow, { forGameOver, players: source.players || [] })
	if (forGameOver) out[rf.STATE_FOR_GAME_OVER] = 1
	return out
}

export function expandState(compact) {
	if (!Array.isArray(compact)) return null
	const forGameOver = Boolean(compact[rf.STATE_FOR_GAME_OVER])
	const players = (compact[rf.STATE_PLAYERS] || []).map((player, index) => expandPlayer(player, index))
	const board = compact[rf.STATE_BOARD] === null || compact[rf.STATE_BOARD] === undefined ? defaultBoard() : expandBoard(compact[rf.STATE_BOARD])
	const gameflow = expandGameflow(compact[rf.STATE_GAMEFLOW], { forGameOver, players })
	return { players, board, gameflow, forGameOver }
}
