import i18n from "../i18n"
import * as rf from "./UNDreference.js"
import * as eng from "./UNDengine.js"
import { useModelStore } from "../stores/UNDstore.js"
import { usePersonalStore } from "../stores/UNDpersonal.js"

const STATIC_BASE = "/static/UND/"

export function asset(path) {
	return STATIC_BASE + path
}

export function getImage(name) {
	const map = {
		"icon-box": "images/cardboard-box.svg",
		"icon-house": "images/icon-house.svg",
		"icon-chat": "images/icon-chat.svg",
		"icon-stop": "images/icon-stop.svg",
		"icon-nextGame": "images/icon-nextGame.svg",
		"icon-rulebook": "images/icon-rulebook.svg",
		"icon-notebook": "images/icon-notebook.svg",
		"icon-scroll": "images/icon-scroll.svg",
		"icon-replay": "images/icon-replay.svg",
		"icon-rewind": "images/icon-rewind.svg",
		"icon-info": "images/icon-info.svg",
		"icon-help": "images/icon-help.svg",
		"icon-danger": "images/icon-danger.svg",
		UNDbox: "images/box.jpg",
		resign: "images/resign.webp",
		und_icon: "images/und_icon.svg",
	}
	return map[name] ? STATIC_BASE + map[name] : ""
}

export function seatNames() {
	return Array.isArray(window.initData?.playerNames) ? window.initData.playerNames : []
}

export function seatName(seat) {
	if (seat === null || seat === undefined || seat < 0) return ""
	return seatNames()[seat] ?? ""
}

export function seatOfName(name) {
	return seatNames().indexOf(name)
}

export function displayName(name) {
	if (!name) return ""
	const store = useModelStore()
	return store.displayNames[name] ?? name
}

export function historyName(name) {
	if (!name) return ""
	const store = useModelStore()
	const real = store.displayNames[name] ?? name
	if (!store.missingPlayers.includes(name)) return real
	return `${real} (L)`
}

export function seatColour(seat) {
	return rf.SEATS[seat] === "AXIS" ? catalogColour("AXIS", "#245f65") : catalogColour("USA", "#315c42")
}

function catalogColour(faction, fallback) {
	const catalog = rf.getCatalog()
	return catalog?.theme?.factions?.[faction]?.color ?? fallback
}

export function seatLabel(seat) {
	return historyName(seatName(seat)) || rf.SEATS[seat]
}

export function actionLabel(type) {
	if (!type) return ""
	const key = `und.actions.${type}`
	return i18n.global.te(key) ? i18n.global.t(key) : String(type)
}

export function cardName(cardId) {
	try {
		return rf.cardOf(cardId).name || cardId
	} catch {
		return cardId
	}
}

export function cardRole(cardId) {
	try {
		const card = rf.cardOf(cardId)
		return [card.role, card.squad].filter(Boolean).join(" ")
	} catch {
		return ""
	}
}

export function unitName(unitId) {
	try {
		const unit = rf.unitOf(unitId)
		return `${rf.SEATS[seatForFaction(unit.faction)]} ${unit.role}${unit.squad ? ` ${unit.squad}` : ""}`
	} catch {
		return unitId
	}
}

function seatForFaction(faction) {
	return faction === "AXIS" ? 1 : 0
}

export function scenarioInfo(scenarioId) {
	return rf.SCENARIOS[scenarioId] ?? null
}

export function phaseLabel(phase, scenarioId) {
	const key = `und.phase.${phase}`
	return i18n.global.te(key) ? i18n.global.t(key) : phase ?? ""
}

export function actionTitleForStore(store) {
	const state = store.game
	if (!state) return ""
	if (state.phase === rf.PHASE.GAME_OVER) return ""
	if (state.pending) {
		const personal = usePersonalStore()
		const defender = state.pending.seat
		const controlling = personal.controlsSeat(defender)
		const names = state.pending.units.map(unitName).join(", ")
		return controlling ? i18n.global.t("und.instructions.resolveCasualty", { units: names }) : i18n.global.t("und.instructions.waitingCasualty")
	}
	if ([rf.PHASE.PRETURN, rf.PHASE.PLAY].includes(state.phase) && store.selectedAction && store.selectedCard) {
		return instructionForAction(store, state, store.selectedAction)
	}
	if (state.phase === rf.PHASE.PRETURN) {
		return i18n.global.t("und.instructions.preturn", { used: state.preturnUsed })
	}
	if (state.phase === rf.PHASE.COMMIT) {
		return state.current === 0 ? i18n.global.t("und.instructions.commitFirst") : i18n.global.t("und.instructions.commitSecond")
	}
	if (state.phase === rf.PHASE.REVEAL) return i18n.global.t("und.instructions.reveal")
	if (state.phase === rf.PHASE.PLAY) {
		if (state.seats[state.current]?.hand.length === 0) return i18n.global.t("und.instructions.endTurn")
		return i18n.global.t("und.instructions.playOrEnd")
	}
	return ""
}

export function instructionForAction(store, state, actionType) {
	const personal = usePersonalStore()
	const seat = state.current
	if (!personal.controlsSeat(seat)) return actionPanelTitleFor(store, state)
	switch (actionType) {
		case "MOVE":
		case "SCOUT":
		case "STALK":
			return i18n.global.t(`und.instructions.${actionType.toLowerCase()}`)
		case "GUIDE":
			return store.draftTarget ? i18n.global.t("und.instructions.guidePath") : i18n.global.t("und.instructions.guideTarget")
		case "ATTACK":
		case "SUPPRESS":
			return i18n.global.t("und.instructions.attackTarget")
		case "BLAST":
			return i18n.global.t("und.instructions.blast")
		case "BOLSTER":
			return i18n.global.t("und.instructions.bolster", { count: rf.actionValue(rf.cardAction(rf.cardOf(store.selectedCard), actionType)) })
		case "COMMAND":
			return i18n.global.t("und.instructions.command")
		case "INSPIRE":
			return i18n.global.t("und.instructions.inspire", { count: rf.actionValue(rf.cardAction(rf.cardOf(store.selectedCard), actionType)) })
		case "TARGET":
			return i18n.global.t("und.instructions.target")
		case "CONTROL":
			return i18n.global.t("und.instructions.control")
		case "CONCEAL":
			return i18n.global.t("und.instructions.conceal")
		case "RECON":
			return i18n.global.t("und.instructions.recon")
		case "HUNKER":
			return i18n.global.t("und.instructions.hunker")
		default:
			return actionPanelTitleFor(store, state)
	}
}

export function actionPanelTitle(store) {
	return actionTitleForStore(store) || actionPanelTitleFor(store, store.game)
}

export function statusActionTitle(store) {
	const state = store.game
	if (!state) return ""
	if (state.pending) return i18n.global.t("und.instructions.waitingCasualty")
	if (state.phase === rf.PHASE.PRETURN) return i18n.global.t("und.status.preturn")
	if (state.phase === rf.PHASE.COMMIT) return i18n.global.t("und.status.initiative")
	if (state.phase === rf.PHASE.REVEAL) return i18n.global.t("und.status.reveal")
	if (state.phase === rf.PHASE.PLAY) return i18n.global.t("und.status.playing")
	return ""
}

function actionPanelTitleFor(store, state) {
	if (!state) return ""
	if (state.phase === rf.PHASE.GAME_OVER) return i18n.global.t("und.phase.GAME_OVER")
	if (state.pending) return actionTitleForStore(store)
	if (state.phase === rf.PHASE.PRETURN) return i18n.global.t("und.instructions.preturn", { used: state.preturnUsed })
	if (state.phase === rf.PHASE.COMMIT) return state.current === 0 ? i18n.global.t("und.instructions.commitFirst") : i18n.global.t("und.instructions.commitSecond")
	if (state.phase === rf.PHASE.REVEAL) return i18n.global.t("und.instructions.reveal")
	if (state.phase === rf.PHASE.PLAY) return i18n.global.t("und.instructions.playOrEnd")
	return ""
}

export function finishReasonText(state, history = []) {
	if (state?.winReason) return winReasonText(state.winReason)
	for (let index = history.length - 1; index >= 0; index--) {
		const event = history[index]?.[0]
		if (event === rf.HIST_RESIGN) return i18n.global.t("und.win.RESIGN")
		if (event === rf.HIST_KICKOUT) return i18n.global.t("und.win.KICKOUT")
	}
	return ""
}

export function winReasonText(reason) {
	const key = `und.win.${reason}`
	return i18n.global.te(key) ? i18n.global.t(key) : reason ?? ""
}

export function winnerSeatOf(state) {
	if (state && state.winner !== null && state.winner !== undefined) return state.winner
	const store = useModelStore()
	const history = store.history ?? []
	for (let index = history.length - 1; index >= 0; index--) {
		const row = history[index]
		if (row?.[0] !== rf.HIST_RESIGN && row?.[0] !== rf.HIST_KICKOUT) continue
		const loser = row[1]
		if (loser === 0 || loser === 1) return 1 - loser
	}
	return null
}

export function pointsRows(state) {
	return [0, 1].map((seat) => ({ seat, points: eng.pointsFor(state, seat), riflemen: eng.riflemenOnBoard(state, seat) }))
}

export function attackerDefenceText(state, attackerTile, targetUnitId, actionType = "ATTACK") {
	return eng.defenceBreakdown(state, actionType, attackerTile, targetUnitId)
}

export function scenarioObjectives(state) {
	if ([14, 18, 21].includes(state.scenario)) {
		return [0, 1].map((seat) => ({ seat, text: i18n.global.t(`und.mission.objective${state.scenario}_${seat}`) }))
	}
	const win = rf.scenarioOf(state.scenario).win
	return [win.usa, win.axis].map((goal, seat) => ({
		seat,
		text: goal === 99 ? i18n.global.t("und.info.pin") : i18n.global.t("und.info.points", { points: goal }),
	}))
}

export function missionProgress(state) {
	const special = state.board.special
	if (state.scenario === 14) return [{ label: i18n.global.t("und.mission.rescueSquad"), units: special.rescueSquad ?? [] }]
	if (state.scenario === 18) return [{ label: i18n.global.t("und.mission.rescued", { count: special.rescued?.length ?? 0 }), units: special.rescued ?? [] }]
	if (state.scenario === 21) return [{ label: i18n.global.t("und.mission.escaped", { count: eng.escapeScore(state) }), units: special.escapedUnits ?? [] }]
	return []
}
