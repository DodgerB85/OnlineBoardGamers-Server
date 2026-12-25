/**
 * Visual helpers (images / phase strings / instructions / history labels).
 */

import * as rf from "./DDLreference.js"
import * as codec from "./DDLcodec.js"
import { goodImage } from "./DDLfuncs.js"
import * as map from "./DDLmap.js"
import { useModelStore } from "../stores/DDLstore.js"
import { usePersonalStore } from "../stores/DDLpersonal.js"
import i18n from "../i18n.js"

const t = i18n.global.t
const ICON_BASE = "/static/DDL/images/"

export function phaseStr(phase) {
	if (phase === rf.PHASE_SETUP) return t("phase.setup")
	if (phase === rf.PHASE_MAIN) return t("phase.main")
	if (phase === rf.PHASE_GAME_OVER) return t("phase.gameOver")
	return t("phase.unknown", { phase })
}

function flowPlayer(store) {
	const index = store.gameflow.turnOrder?.[0] ?? -1
	return index >= 0 ? store.players[index] : null
}

function flowPlanet(store) {
	const player = flowPlayer(store)
	const node = player?.ship?.node
	return node ? rf.planetByNode(node) : null
}

function playerMissing(player) {
	return !!player && (player.missing === true || player.displayName === rf.BOT_NAME)
}

function canMoveNow(store) {
	const player = flowPlayer(store)
	if (!player || playerMissing(player) || !player.ship?.node) return false
	if ((store.gameflow.movement?.remaining || 0) > 0) return true
	return (player.energy?.[rf.RED_ENERGY] || 0) + (player.virtual?.[rf.RED_ENERGY] || 0) > 0
}

// The current step of the game, shared by the action panel title and the status
// bar so the two cannot disagree. Panel-specific decisions win over leftover
// movement points, and free highways win over the default action state.
export function actionTitle(store) {
	const gameflow = store.gameflow
	if (store.viewSettings?.showReplay) return t("replay.modeHint")
	if (gameflow.phase === rf.PHASE_SETUP) {
		if (gameflow.setup?.auction && !gameflow.setup.auctionResolved) return t("auction.title")
		if (gameflow.setup?.stage === rf.TURN_SETUP_POSITION) return t("auction.choosePosition")
		if (gameflow.setup?.stage === rf.TURN_SETUP_GEAR) return t("gearPicker.title")
		return t("planetPicker.title")
	}
	if (gameflow.phase === rf.PHASE_GAME_OVER) return t("action.gameOver")
	if (gameflow.turnType === rf.TURN_CHOOSE) return t("action.chooseTurn")
	if (gameflow.pendingExplore) return t("explore.title")
	const action = store.context?.action
	if (action === rf.ACT_PATHWAY) return t("action.pathways")
	if (action === rf.ACT_BUILD) return t("action.build")
	if (action === rf.ACT_TRADE || action === rf.ACT_TRADE_OFFER || store.viewSettings?.showTrade) return t("action.trade")
	if (action === rf.ACT_PLACE_HIGHWAYS) {
		if (store.context?.highwayCostsEnergy) return t("action.buildHighway")
		return gameflow.freeHighwaysLeft > 0 ? t("action.placeHighways") : t("action.buildHighway")
	}
	if (gameflow.freeHighwaysLeft > 0 && !store.context?.freeHighwaysFinished) return t("action.placeHighways")
	if (action === rf.ACT_MOVE || (gameflow.movement?.remaining || 0) > 0) return t("action.move")
	if (canMoveNow(store)) return t("action.move")
	return t("action.title")
}

// One plain instruction line naming the decision and its board targets.
export function actionInstruction(store) {
	const flow = store.gameflow
	if (store.viewSettings?.showReplay) return t("history.replayMode")
	if (flow.phase === rf.PHASE_SETUP) {
		if (flow.setup?.auction && !flow.setup.auctionResolved) return t("action.auctionInProgress")
		if (flow.setup?.stage === rf.TURN_SETUP_POSITION) return t("auction.choosePosition")
		if (flow.setup?.stage === rf.TURN_SETUP_GEAR) return t("action.placingGear")
		return t("map.chooseStart")
	}
	if (flow.phase === rf.PHASE_GAME_OVER) {
		if (flow.endReason === "actionTrack") return t("action.reasonActionTrack")
		if (flow.endReason === "notEnoughPlayers") return t("action.reasonNotEnoughPlayers")
		if (flow.endReason === "admin") return t("action.reasonAdmin")
		return t("action.gameOver")
	}
	if (flow.turnType === rf.TURN_CHOOSE) return t("action.instructionChooseAction")
	if (flow.pendingExplore) {
		const planet = rf.PLANETS.find((p) => p.id === flow.pendingExplore.planetId)
		return t("action.instructionExplore", { planet: planet ? planet.name : t("action.title") })
	}
	const action = store.context?.action
	const planet = flowPlanet(store)
	if (action === rf.ACT_PATHWAY) return t("action.instructionPathways")
	if (action === rf.ACT_BUILD) return planet ? t("action.instructionBuild", { planet: planet.name }) : t("action.mustBeOnPlanetToBuild")
	if (action === rf.ACT_TRADE) return planet ? t("action.instructionTrade", { planet: planet.name }) : t("action.mustBeOnPlanetToTrade")
	if (action === rf.ACT_PLACE_HIGHWAYS) {
		if (store.context?.highwayCostsEnergy || flow.freeHighwaysLeft <= 0) return t("action.instructionPlaceHighwayPaid")
		return t("action.instructionPlaceHighways", { count: Math.max(1, flow.freeHighwaysLeft) })
	}
	if (flow.freeHighwaysLeft > 0 && !store.context?.freeHighwaysFinished) {
		return t("action.instructionPlaceHighways", { count: flow.freeHighwaysLeft })
	}
	const remaining = flow.movement?.remaining || 0
	if (remaining > 0) return t("action.instructionMove", { steps: remaining })
	const player = flowPlayer(store)
	if (player && canMoveNow(store)) return t("action.instructionMove", { steps: rf.shipSpeed(player.gear) })
	if (planet) {
		const planetState = store.board?.planets?.find((p) => p.id === planet.id)
		if (planetState && ((planetState.site && !planetState.site.built) || (!planet.start && !planetState.factory))) {
			return t("action.instructionBuild", { planet: planet.name })
		}
		return t("action.instructionTrade", { planet: planet.name })
	}
	if (action === rf.ACT_TRADE_OFFER || store.viewSettings?.showTrade) return t("action.tradeWithPlayers")
	return t("action.endTurn")
}

export function turnTypeStr(turnType) {
	if (turnType === rf.TURN_CHOOSE) return t("turnType.choose")
	if (turnType === rf.TURN_ACTION) return t("turnType.action")
	if (turnType === rf.TURN_GAME_OVER) return t("turnType.gameOver")
	return ""
}

export function placeLabel(rank) {
	const keys = ["first", "second", "third", "fourth", "fifth", "sixth"]
	return keys[rank - 1] ? t("place." + keys[rank - 1]) : t("place.other", { rank })
}

export function getOrdinal(num) {
	const n = num % 10
	const s = num % 100
	if (n === 1 && s !== 11) return num + "st"
	if (n === 2 && s !== 12) return num + "nd"
	if (n === 3 && s !== 13) return num + "rd"
	return num + "th"
}

export function boardImage() {
	return "/static/DDL/images/board.jpg"
}

export function playerAidImage() {
	return "/static/DDL/images/player-aid.jpg"
}

export function goodImg(id) {
	return goodImage(id)
}

export function gearLabel(key) {
	return rf.gearName(key)
}

export function energyLabel(colour) {
	const keys = ["movement", "build", "trade"]
	return keys[colour] ? t("energy." + keys[colour]) : ""
}

// Extracted component art with text fallbacks in the components that use them.
export function gearImage(key) {
	return ["cargo", "navigator", "builder", "merchant"].includes(key) ? ICON_BASE + "gear-" + key + ".webp" : ""
}

export function energyImage(colour) {
	const keys = ["movement", "build", "trade"]
	const key = typeof colour === "string" ? (keys.includes(colour) ? colour : "") : keys[colour]
	return key ? ICON_BASE + "energy-" + key + ".webp" : ""
}

export function pointsImage() {
	return ICON_BASE + "points.webp"
}

export function privilegeImage() {
	return ICON_BASE + "privilege.webp"
}

export function pathwayImage(dir) {
	if (dir === "in" || dir === "out") return ICON_BASE + "pathway-" + dir + ".webp"
	return ""
}

export function shipImage() {
	return ICON_BASE + "ship.webp"
}

export function getImage(image) {
	if (image === "icon-house") return new URL(`../../../static/DDL/images/icon-house.svg`, import.meta.url).href
	if (image === "icon-nextGame") return new URL(`../../../static/DDL/images/icon-nextGame.svg`, import.meta.url).href
	if (image === "icon-rulebook") return new URL(`../../../static/DDL/images/icon-rulebook.svg`, import.meta.url).href
	if (image === "icon-info") return new URL(`../../../static/DDL/images/icon-info.svg`, import.meta.url).href
	if (image === "icon-rewind") return new URL(`../../../static/DDL/images/icon-rewind.svg`, import.meta.url).href
	if (image === "icon-chat") return new URL(`../../../static/DDL/images/icon-chat.svg`, import.meta.url).href
	if (image === "icon-stop") return new URL(`../../../static/DDL/images/icon-stop.svg`, import.meta.url).href
	if (image === "icon-notebook") return new URL(`../../../static/DDL/images/icon-notebook.svg`, import.meta.url).href
	if (image === "icon-scroll") return new URL(`../../../static/DDL/images/icon-scroll.svg`, import.meta.url).href
	if (image === "icon-replay") return new URL(`../../../static/DDL/images/icon-replay.svg`, import.meta.url).href
	if (image === "resign") return "/static/DDL/images/resign.jpg"
	if (image === "box") return "/static/DDL/images/ddl_box.jpg"
	if (image === "ship") return shipImage()
	return ""
}

// Flexi-time helpers shared with the top menu and the action panel. Matches
// RNB: remaining 24h allowance for the current player plus secondsToNextKickout.
export function getFlexiSecondsToNextKickout() {
	let personal
	let store
	try {
		personal = usePersonalStore()
		store = useModelStore()
	} catch {
		return 0
	}
	const index = store.gameflow.turnOrder?.[0] ?? -1
	const name = index >= 0 ? store.players[index]?.name : ""
	let used = 0
	if (Array.isArray(personal.kickoutFlexiData)) {
		for (const entry of personal.kickoutFlexiData) {
			if (Array.isArray(entry) && entry.length >= 2 && entry[0] === name) {
				used = Number(entry[1]) || 0
				break
			}
		}
	}
	const remainingFlex = 24 * 60 * 60 - used
	const next = Number(personal.secondsToNextKickout)
	return Math.max(0, remainingFlex + (Number.isFinite(next) ? next : 0))
}

export function getFlexiKickoutTimerText() {
	const seconds = getFlexiSecondsToNextKickout()
	const hours = String(Math.floor(seconds / 3600))
	const mins = String(Math.floor((seconds % 3600) / 60)).padStart(2, "0")
	const secs = String(Math.floor(seconds % 60)).padStart(2, "0")
	return hours + ":" + mins + ":" + secs
}

function historyAction(entry) {
	if (!rf.actionTypeByCode(entry[0])) return null
	const params = Array.isArray(entry[3]) ? entry[3][0] : null
	return codec.expandHistoryAction(entry[0], params)
}

function missingIndicesFromParams(params) {
	return Array.isArray(params[0]) ? params[0] : []
}

function missingReasonFromParams(params) {
	return rf.MISSING_REASON_VALUES[params[1]] || "missing"
}

function missingNameTokens(params) {
	let store
	try {
		store = useModelStore()
	} catch {
		return []
	}
	const indices = missingIndicesFromParams(params)
	return indices
		.map((index) => store.players[index])
		.filter(Boolean)
		.map((player) => {
			const name = player.displayName === rf.BOT_NAME ? player.name : player.displayName
			return { text: name, label: name }
		})
}

export function historyActionLabel(entry) {
	const event = entry[0]
	const params = entry[3] || []
	const action = historyAction(entry)
	if (action) {
		switch (action.type) {
			case rf.ActionType.SETUP_GEAR:
				return t("history.newGear")
			case rf.ActionType.SETUP_PLANET:
				return t("history.newPlanet")
			case rf.ActionType.SETUP_POSITION:
				return t("auction.choosePosition")
			case rf.ActionType.COLLECT_ENERGY:
				return t(action.shortage ? "history.energyShortage" : "history.energy", { count: action.count || 1, colour: energyLabel(action.colour) })
			case rf.ActionType.ACTION_START:
				return t("history.actionStart", { turn: action.turn })
			case rf.ActionType.PLACE_HIGHWAY:
				return t("history.highway")
			case rf.ActionType.MOVE:
				return t("history.move") + ": " + (action.path || [action.node]).map((node) => map.nodeLabel(node)).join(" → ")
			case rf.ActionType.EXPLORE:
				return t("history.explore")
			case rf.ActionType.PLACE_PATHWAYS:
			case rf.ActionType.USE_PATHWAY:
				return t("history.pathway")
			case rf.ActionType.BUILD_FACTORY:
				return t("history.buildFactory", { factory: rf.factoryName(action.factory), points: action.points })
			case rf.ActionType.BUILD_SITE:
				return t("history.buildSitePoints", { points: action.points })
			case rf.ActionType.CLAIM_PRIVILEGE:
				return t("history.buildPrivilege", { kind: t(action.kind === "mine" ? "action.mine" : action.kind === "factory" ? "action.factory" : "common.site") })
			case rf.ActionType.TRADE_MINE:
				return t("history.tradeMine", { good: rf.goodName(action.good) })
			case rf.ActionType.TRADE_FACTORY:
				return t("history.tradeFactory", { good: rf.goodName(action.good) })
			case rf.ActionType.TRADE_CONSUMER:
				return t("history.tradeConsumer", { points: action.points })
			case rf.ActionType.BUY_GEAR:
				return t("history.tradeGear", { gear: rf.gearName(action.gear) })
			case rf.ActionType.PROPOSE_TRADE:
				return t("action.proposeTrade")
			case rf.ActionType.ACCEPT_TRADE:
				return t("history.acceptTrade")
			case rf.ActionType.DECLINE_TRADE:
				return t("history.declineTrade")
			case rf.ActionType.DISCARD_CARGO:
				return t("discard.discardGood", { good: rf.goodName(action.good) })
			case rf.ActionType.DISCARD_ENERGY:
				return t("discard.energyTitle")
			case rf.ActionType.START_MOVEMENT:
				return t("history.movementEnergy")
			case rf.ActionType.STOP_MOVEMENT:
				return t("history.stopMovement")
			case rf.ActionType.QUEUE_ADD:
				return t("history.preorder")
			case rf.ActionType.QUEUE_REMOVE:
			case rf.ActionType.QUEUE_CLEAR:
				return t("history.queue")
		}
	}
	if (event === rf.HIST_NEW_GAME) return t("history.newGame")
	if (event === rf.HIST_END_TURN || event === rf.HIST_SKIP_TURN) return t("history.endTurn")
	if (event === rf.HIST_GAME_END) {
		const reason = rf.END_REASON_VALUES[params[0]]
		return reason === "admin" ? t("history.gameEnd") + " (" + t("history.admin") + ")" : t("history.gameEnd")
	}
	if (event === rf.HIST_AUCTION) return t("history.auction")
	if (event === rf.HIST_MISSING) {
		const reason = missingReasonFromParams(params)
		if (reason === "resign") return t("history.resign")
		if (reason === "kickout") return t("history.kickout")
		return t("history.missing")
	}
	if (event === rf.HIST_REWIND) return t("history.rewind")
	return t("history.event", { event })
}

export function historyActionTokens(entry) {
	const event = entry[0]
	const params = entry[3] || []
	const action = historyAction(entry)
	const good = (id, count = 1) => ({ image: goodImage(id), label: rf.goodName(id), count })
	const points = (count) => ({ image: pointsImage(), label: t("common.points"), count })
	const energy = (colour, count) => ({ image: energyImage(colour), shape: "energy", colour: rf.ENERGY_HEX[colour], label: energyLabel(colour), count })
	const gear = (key) => ({ image: gearImage(key), shape: key === "cargo" ? "cargo" : "crew", colour: key === "cargo" ? "#333" : rf.ENERGY_HEX[rf.gearEnergyColour(key)], label: rf.gearName(key), count: 1 })
	const privilege = () => ({ image: privilegeImage(), label: t("action.privileges"), count: 1 })
	const pathway = (dir) => ({ image: pathwayImage(dir), label: dir === "in" ? t("map.in") : t("map.out") })
	const location = (node) => ({ text: map.nodeLabel(node), label: map.nodeLabel(node) })
	if (action) {
		switch (action.type) {
			case rf.ActionType.SETUP_GEAR:
				return (action.gear || []).map(gear)
			case rf.ActionType.SETUP_PLANET:
				return [location("P" + action.planet)]
			case rf.ActionType.SETUP_POSITION:
				return [{ text: String(action.position + 1), label: t("auction.position", { position: action.position + 1 }) }]
			case rf.ActionType.COLLECT_ENERGY:
				return (action.gains || [0, 1, 2].map((colour) => (colour === action.colour ? action.count || 1 : 0))).flatMap((count, colour) => (count ? [energy(colour, count)] : []))
			case rf.ActionType.ACTION_START:
				return [{ shape: "cube", label: t("common.turn"), count: action.turn }]
			case rf.ActionType.PLACE_HIGHWAY:
				return [{ shape: "cube", label: t("map.highway"), count: 1 }]
			case rf.ActionType.MOVE:
				return [location(action.from || action.path?.[0] || action.node), { text: "→" }, location(action.node)]
			case rf.ActionType.BUILD_FACTORY:
				return [good(rf.FACTORIES_BY_ID[action.factory].output), points(action.points)]
			case rf.ActionType.BUILD_SITE:
				return [points(action.points)]
			case rf.ActionType.CLAIM_PRIVILEGE:
				return [privilege()]
			case rf.ActionType.TRADE_MINE:
			case rf.ActionType.TRADE_FACTORY:
				return [good(action.good)]
			case rf.ActionType.TRADE_CONSUMER:
				return [points(action.points)]
			case rf.ActionType.BUY_GEAR:
				return [gear(action.gear)]
			case rf.ActionType.PLACE_PATHWAYS:
			case rf.ActionType.USE_PATHWAY:
				return [pathway("in"), { text: "→" }, pathway("out")]
			case rf.ActionType.PROPOSE_TRADE:
				return [...(action.give || []).map((id) => good(id)), { text: "⇄" }, ...(action.receive || []).map((id) => good(id))]
			case rf.ActionType.ACCEPT_TRADE:
			case rf.ActionType.DECLINE_TRADE:
				return [{ text: action.type === rf.ActionType.ACCEPT_TRADE ? "✓ ⇄" : "× ⇄", label: historyActionLabel(entry) }]
			case rf.ActionType.START_MOVEMENT:
				return [energy(rf.RED_ENERGY, 1), { text: "→", label: t("action.move") }]
			case rf.ActionType.STOP_MOVEMENT:
				return [{ text: "■", label: t("history.stopMovement") }]
			case rf.ActionType.EXPLORE:
				return [good(action.tile), location("P" + action.planet)]
			case rf.ActionType.DISCARD_CARGO:
				return [{ text: "−" }, good(action.good)]
			case rf.ActionType.DISCARD_ENERGY:
				return [{ text: "−" }, energy(action.colour, 1)]
			case rf.ActionType.QUEUE_ADD:
				return [energy(action.colour, 1)]
			case rf.ActionType.QUEUE_REMOVE:
			case rf.ActionType.QUEUE_CLEAR:
				return []
		}
	}
	if (event === rf.HIST_MISSING) return missingNameTokens(params)
	if (event === rf.HIST_GAME_END) {
		return [{ text: t("history.finalScores"), label: t("history.finalScores") }]
	}
	return []
}
