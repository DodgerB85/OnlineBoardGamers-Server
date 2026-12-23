/**
 * Visual helpers (images / phase strings).
 */

import * as rf from "./DDLreference.js"
import { goodImage } from "./DDLfuncs.js"
import * as map from "./DDLmap.js"
import i18n from "../i18n.js"

const t = i18n.global.t

export function phaseStr(phase) {
	if (phase === rf.PHASE_SETUP) return t("phase.setup")
	if (phase === rf.PHASE_MAIN) return t("phase.main")
	if (phase === rf.PHASE_GAME_OVER) return t("phase.gameOver")
	return t("phase.unknown", { phase })
}

// The current step of the game, shared by the action panel title and the status
// bar so the two cannot disagree.
export function actionTitle(store) {
	const gameflow = store.gameflow
	if (gameflow.phase === rf.PHASE_SETUP) return t("phase.setup")
	if (gameflow.phase === rf.PHASE_GAME_OVER) return t("action.gameOver")
	if (gameflow.turnType === rf.TURN_CHOOSE) return t("action.chooseTurn")
	if (gameflow.pendingExplore) return t("explore.title")
	if (gameflow.movement && gameflow.movement.remaining > 0) return t("action.move")
	if (gameflow.freeHighwaysLeft > 0) return t("action.placeHighways")
	if (store.context.action === rf.ACT_PLACE_HIGHWAYS) return t("action.placeHighways")
	if (store.context.action === rf.ACT_MOVE) return t("action.move")
	if (store.context.action === rf.ACT_BUILD) return t("action.build")
	if (store.context.action === rf.ACT_TRADE) return t("action.trade")
	if (store.context.action === rf.ACT_PATHWAY) return t("action.pathways")
	return t("action.title")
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
	return ""
}


export function historyActionLabel(entry) {
	const event = entry[0]
	const params = entry[3] || []
	if (event === rf.HIST_NEW_GAME) {
		if (params[0] === "gear") return t("history.newGear")
		if (params[0] === "planet") return t("history.newPlanet")
		if (params[0] === "position") return t("auction.choosePosition")
		return t("history.newGame")
	}
	if (event === rf.HIST_ENERGY) return t(params[2] ? "history.energyShortage" : "history.energy", { count: params[1] || 1, colour: energyLabel(params[0]) })
	if (event === rf.HIST_ACTION_START) return t("history.actionStart", { turn: params[0] })
	if (event === rf.HIST_HIGHWAY) return t("history.highway")
	if (event === rf.HIST_MOVE) return t("history.move") + ": " + (params[1] || [params[0]]).map((node) => map.nodeLabel(node)).join(" → ")
	if (event === rf.HIST_BUILD) {
		if (params[0] === "factory") return t("history.buildFactory", { factory: rf.factoryName(params[1]), points: params[2] })
		if (params[0] === "site") return t("history.buildSitePoints", { points: params[1] })
		if (params[0] === "privilege") return t("history.buildPrivilege", { kind: t(params[1] === "mine" ? "action.mine" : params[1] === "factory" ? "action.factory" : "common.site") })
	}
	if (event === rf.HIST_TRADE) {
		if (params[0] === "mine") return t("history.tradeMine", { good: rf.goodName(params[1]) })
		if (params[0] === "factory") return t("history.tradeFactory", { good: rf.goodName(params[1]) })
		if (params[0] === "consumer") return t("history.tradeConsumer", { points: params[1] })
		if (params[0] === "gear") return t("history.tradeGear", { gear: rf.gearName(params[1]) })
	}
	if (event === rf.HIST_PATHWAY) return t("history.pathway")
	if (event === rf.HIST_TRADE_OFFER) return t(params[0] === "accept" ? "history.acceptTrade" : params[0] === "decline" ? "history.declineTrade" : "action.proposeTrade")
	if (event === rf.HIST_END_TURN) return t("history.endTurn")
	if (event === rf.HIST_GAME_END) return t("history.gameEnd")
	if (event === rf.HIST_AUCTION) return t("history.auction")
	if (event === rf.HIST_MISSING) return t("history.missing")
	if (event === rf.HIST_REWIND) return t("history.rewind")
	if (event === rf.HIST_MOVEMENT) return t(params[0] === "start" ? "history.movementEnergy" : "history.stopMovement")
	if (event === rf.HIST_EXPLORE) return t("history.explore")
	if (event === rf.HIST_DISCARD) return params[0] === "cargo" ? t("discard.discardGood", { good: rf.goodName(params[1]) }) : t("discard.energyTitle")
	return t("history.event", { event })
}

export function historyActionTokens(entry) {
	const event = entry[0]
	const params = entry[3] || []
	const good = (id, count = 1) => ({ image: goodImage(id), label: rf.goodName(id), count })
	const points = (count) => ({ image: goodImage(12), label: t("common.points"), count })
	const energy = (colour, count) => ({ shape: "energy", colour: rf.ENERGY_HEX[colour], label: energyLabel(colour), count })
	const gear = (key) => ({ shape: key === "cargo" ? "cargo" : "crew", colour: key === "cargo" ? "#333" : rf.ENERGY_HEX[rf.gearEnergyColour(key)], label: rf.gearName(key), count: 1 })
	const location = (node) => ({ text: map.nodeLabel(node), label: map.nodeLabel(node) })
	if (event === rf.HIST_ENERGY) return (params[3] || [0, 1, 2].map((c) => c === params[0] ? params[1] || 1 : 0)).flatMap((count, colour) => count ? [energy(colour, count)] : [])
	if (event === rf.HIST_NEW_GAME) {
		if (params[0] === "gear") return params[1].map(gear)
		if (params[0] === "planet") return [location("P" + params[1])]
		if (params[0] === "position") return [{ text: String(params[1] + 1), label: t("auction.position", { position: params[1] + 1 }) }]
	}
	if (event === rf.HIST_ACTION_START) return [{ shape: "cube", label: t("common.turn"), count: params[0] }]
	if (event === rf.HIST_HIGHWAY) return [{ shape: "cube", label: t("map.highway"), count: 1 }]
	if (event === rf.HIST_MOVE) return [location(params[2] || params[1]?.[0] || params[0]), { text: "→" }, location(params[0])]
	if (event === rf.HIST_BUILD) {
		if (params[0] === "factory") return [good(rf.FACTORIES_BY_ID[params[1]].output), points(params[2])]
		if (params[0] === "site") return [points(params[1])]
		if (params[0] === "privilege") return [{ shape: "crew", label: t("action.privileges"), count: 1 }]
	}
	if (event === rf.HIST_TRADE) {
		if (params[0] === "mine" || params[0] === "factory") return [good(params[1])]
		if (params[0] === "consumer") return [points(params[1])]
		if (params[0] === "gear") return [gear(params[1])]
	}
	if (event === rf.HIST_PATHWAY) return [{ text: "↘ → ↗", label: t("history.pathway") }]
	if (event === rf.HIST_TRADE_OFFER) {
		if (params[0] === "propose") return [...(params[2] || []).map((id) => good(id)), { text: "⇄" }, ...(params[3] || []).map((id) => good(id))]
		return [{ text: params[0] === "accept" ? "✓ ⇄" : "× ⇄", label: historyActionLabel(entry) }]
	}
	if (event === rf.HIST_MOVEMENT) return params[0] === "start" ? [energy(rf.RED_ENERGY, 1), { text: "→ " + params[1], label: t("action.move") }] : [{ text: "■", label: t("history.stopMovement") }]
	if (event === rf.HIST_EXPLORE) return [good(params[2]), location("P" + params[1])]
	if (event === rf.HIST_DISCARD) return [{ text: "−" }, params[0] === "cargo" ? good(params[1]) : energy(params[1], 1)]
	return []
}
