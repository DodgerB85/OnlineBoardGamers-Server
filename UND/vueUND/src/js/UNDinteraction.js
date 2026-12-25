import i18n from "../i18n"
import * as rf from "./UNDreference.js"
import * as eng from "./UNDengine.js"
import * as controller from "./UNDcontroller.js"
import { useModelStore } from "../stores/UNDstore.js"
import { usePersonalStore } from "../stores/UNDpersonal.js"

function selectedCardInfo(store) {
	if (!store.selectedCard) return null
	try {
		return rf.cardOf(store.selectedCard)
	} catch {
		return null
	}
}

function previewTile(state, side, unitId, path) {
	if (path?.length) return path[path.length - 1]
	const pos = state.board.units[unitId]
	if (pos) return pos.tile
	return eng.spawnTileFor(state, side, unitId)
}

export function chooseCardAction(cardId, actionType) {
	const store = useModelStore()
	const personal = usePersonalStore()
	const state = store.game
	if (!state || !controller.canLocalPlay()) {
		store.gameMessages.errorText = i18n.global.t("error.notYourTurn")
		return
	}
	const side = state.current
	if (!personal.controlsSeat(side)) return
	const card = rf.cardOf(cardId)
	if (card.fog) return
	store.clearMessages()
	const unavailable = eng.cardActionError(state, cardId, actionType)
	if (unavailable) {
		store.gameMessages.errorText = i18n.global.t(`und.errors.${unavailable}`)
		return
	}
	if (actionType === "HUNKER") {
		void controller.playCardAction(cardId, "HUNKER")
		return
	}
	const def = rf.cardAction(card, actionType)
	if (!def) return
	// Suppressed units immediately spend the card to flip ready; no target is required.
	const pos = card.unitId ? state.board.units[card.unitId] : null
	if (pos?.suppressed) {
		void controller.playCardAction(cardId, actionType)
		return
	}
	if (["CONTROL", "CONCEAL", "RECON"].includes(actionType)) {
		void controller.playCardAction(cardId, actionType)
		return
	}
	if (actionType === "BOLSTER") {
		store.viewSettings.showReserve = true
		store.viewSettings.reservePile = "supply"
	}
	store.selectedCard = cardId
	store.selectedAction = actionType
	store.draftPath = []
	store.draftTarget = null
	store.draftCards = []
	store.draftCount = null
	store.touch()
}

export function cancelAction() {
	const store = useModelStore()
	store.clearSelection()
}

export function clickTile(tileIndex) {
	const store = useModelStore()
	const state = store.game
	if (!state || !controller.canLocalPlay()) return
	const card = selectedCardInfo(store)
	if (!card || !store.selectedAction) return
	const side = state.current
	const actionType = store.selectedAction
	const def = rf.cardAction(card, actionType)
	const maxSteps = rf.actionValue(def) ?? 1
	if (actionType === "MOVE" || actionType === "SCOUT" || actionType === "STALK") {
		const unitId = card.unitId
		if (!unitId) return
		const start = previewTile(state, side, unitId, store.draftPath)
		if (start === null || start < 0) return
		if (!eng.canStep(state, side, unitId, start, tileIndex, actionType)) return
		const path = [...store.draftPath, tileIndex]
		if (path.length >= maxSteps) {
			void controller.playCardAction(card.id, actionType, { path })
		} else {
			store.draftPath = path
			store.touch()
		}
		return
	}
	if (actionType === "GUIDE") {
		if (!store.draftTarget) return
		const targetId = store.draftTarget
		const start = previewTile(state, side, targetId, store.draftPath)
		if (start === null || start < 0) return
		if (!eng.canStep(state, side, targetId, start, tileIndex, "GUIDE")) return
		const path = [...store.draftPath, tileIndex]
		if (path.length >= maxSteps) {
			void controller.playCardAction(card.id, "GUIDE", { targetUnitId: targetId, path })
		} else {
			store.draftPath = path
			store.touch()
		}
		return
	}
	if (actionType === "TARGET") {
		if (!card.unitId) return
		if (!eng.isValidTargetTile(state, side, card.unitId, tileIndex)) return
		void controller.playCardAction(card.id, "TARGET", { tileIndex })
		return
	}
	if (actionType === "BLAST") {
		const targetTile = state.board.tiles.findIndex((tile) => tile?.mortarTarget[side])
		if (tileIndex !== targetTile) return
		void controller.playCardAction(card.id, "BLAST")
	}
}

export function clickUnit(unitId) {
	const store = useModelStore()
	const state = store.game
	if (!state || !controller.canLocalPlay()) return
	const card = selectedCardInfo(store)
	if (!card || !store.selectedAction) return
	const side = state.current
	if (store.selectedAction === "ATTACK" || store.selectedAction === "SUPPRESS") {
		if (!card.unitId) return
		const simulated = eng.clone(state)
		if (!simulated.board.units[card.unitId]) {
			const spawn = eng.spawnTileFor(simulated, side, card.unitId)
			if (spawn < 0) return
			simulated.board.units[card.unitId] = { tile: spawn, suppressed: false }
		}
		const targets = eng.legalAttackTargets(simulated, side, card.unitId, store.selectedAction)
		if (!targets.includes(unitId)) return
		void controller.playCardAction(card.id, store.selectedAction, { targetUnitId: unitId })
		return
	}
	if (store.selectedAction === "GUIDE" && !store.draftTarget) {
		if (eng.guideTargets(state, side).includes(unitId)) {
			store.draftTarget = unitId
			store.draftPath = []
			store.touch()
		}
	}
}

export function confirmAction() {
	const store = useModelStore()
	const state = store.game
	const card = selectedCardInfo(store)
	if (!state || !card || !store.selectedAction) return
	const actionType = store.selectedAction
	const side = state.current
	if (actionType === "MOVE" || actionType === "SCOUT" || actionType === "STALK") {
		if (!store.draftPath.length) return
		void controller.playCardAction(card.id, actionType, { path: [...store.draftPath] })
		return
	}
	if (actionType === "GUIDE") {
		if (!store.draftTarget || !store.draftPath.length) return
		void controller.playCardAction(card.id, "GUIDE", { targetUnitId: store.draftTarget, path: [...store.draftPath] })
		return
	}
	if (actionType === "BOLSTER") {
		void controller.playCardAction(card.id, "BOLSTER", { cards: [...store.draftCards] })
		return
	}
	if (actionType === "INSPIRE") {
		void controller.playCardAction(card.id, "INSPIRE", { cards: [...store.draftCards] })
		return
	}
	void side
}

export function removeLastStep() {
	const store = useModelStore()
	if (!store.draftPath.length) return
	store.draftPath = store.draftPath.slice(0, -1)
	store.touch()
}

export function chooseCommandCount(count) {
	const store = useModelStore()
	const card = selectedCardInfo(store)
	if (!card || store.selectedAction !== "COMMAND") return
	void controller.playCardAction(card.id, "COMMAND", { count })
}

function occurrenceCount(list, cardId) {
	return list.filter((id) => id === cardId).length
}

export function toggleSupplyCard(cardId) {
	const store = useModelStore()
	const state = store.game
	const card = selectedCardInfo(store)
	if (!state || !card || store.selectedAction !== "BOLSTER") return
	const side = state.current
	const def = rf.cardAction(card, "BOLSTER")
	const max = rf.actionValue(def) ?? 0
	if (store.draftCards.length >= max && !store.draftCards.includes(cardId)) return
	const selectedSame = occurrenceCount(store.draftCards, cardId)
	const available = occurrenceCount(state.seats[side].supply, cardId)
	if (available === 0) return
	const actionDef = def
	const selectedCard = rf.cardOf(cardId)
	if (actionDef.squad && selectedCard.squad !== actionDef.squad) return
	const rules = rf.scenarioRules(state.scenario)
	if (state.scenario === 14 && side === 0 && !state.board.tiles.find((tile) => tile?.radio)?.controlled[0]) return
	if (state.scenario === 18 && side === 0 && rules.hillUnits?.includes(selectedCard.unitId)) return
	if (state.scenario === 21 && side === 0 && (state.board.special.escapedUnits ?? []).includes(selectedCard.unitId)) return
	if (store.draftCards.length < max && selectedSame < available) {
		store.draftCards = [...store.draftCards, cardId]
	} else if (selectedSame > 0) {
		const index = store.draftCards.indexOf(cardId)
		store.draftCards = store.draftCards.filter((_, i) => i !== index)
	}
	store.touch()
}

export function togglePlayAreaCard(cardId) {
	const store = useModelStore()
	const state = store.game
	const card = selectedCardInfo(store)
	if (!state || !card || store.selectedAction !== "INSPIRE") return
	const side = state.current
	const def = rf.cardAction(card, "INSPIRE")
	const max = rf.actionValue(def) ?? 0
	if (store.draftCards.length >= max && !store.draftCards.includes(cardId)) return
	const selectedSame = occurrenceCount(store.draftCards, cardId)
	const available = occurrenceCount(state.seats[side].playArea, cardId)
	if (available === 0) return
	const selectedCard = rf.cardOf(cardId)
	if (def.squad && selectedCard.squad !== def.squad) return
	if (store.draftCards.length < max && selectedSame < available) store.draftCards = [...store.draftCards, cardId]
	else if (selectedSame > 0) {
		const index = store.draftCards.indexOf(cardId)
		store.draftCards = store.draftCards.filter((_, i) => i !== index)
	}
	store.touch()
}

export function computeHighlights(state, store) {
	const result = { tiles: new Set(), units: new Set(), previewTile: null, previewUnit: null, targetTile: null }
	if (!state || store.inspectedCard || !store.selectedCard || !store.selectedAction) return result
	let card = null
	try {
		card = rf.cardOf(store.selectedCard)
	} catch {
		return result
	}
	const side = state.current
	const actionType = store.selectedAction
	if (state.phase !== rf.PHASE.PLAY && state.phase !== rf.PHASE.PRETURN) return result
	if (state.pending) return result
	const def = rf.cardAction(card, actionType)
	const maxSteps = rf.actionValue(def) ?? 1
	if (actionType === "MOVE" || actionType === "SCOUT" || actionType === "STALK") {
		const unitId = card.unitId
		if (!unitId) return result
		const start = previewTile(state, side, unitId, store.draftPath)
		result.previewUnit = unitId
		result.previewTile = start
		if (start === null || start < 0) return result
		if (store.draftPath.length < maxSteps) {
			for (const neighbor of eng.neighborsOf(state, start)) {
				if (eng.canStep(state, side, unitId, start, neighbor, actionType)) result.tiles.add(neighbor)
			}
		}
		return result
	}
	if (actionType === "GUIDE") {
		if (!store.draftTarget) {
			for (const unitId of eng.guideTargets(state, side)) result.units.add(unitId)
			return result
		}
		const targetId = store.draftTarget
		const start = previewTile(state, side, targetId, store.draftPath)
		result.previewUnit = targetId
		result.previewTile = start
		if (start === null || start < 0) return result
		if (store.draftPath.length < maxSteps) {
			for (const neighbor of eng.neighborsOf(state, start)) {
				if (eng.canStep(state, side, targetId, start, neighbor, "GUIDE")) result.tiles.add(neighbor)
			}
		}
		return result
	}
	if (actionType === "TARGET") {
		if (!card.unitId) return result
		for (let index = 0; index < state.board.tiles.length; index++) {
			if (state.board.tiles[index] && eng.isValidTargetTile(state, side, card.unitId, index)) result.tiles.add(index)
		}
		return result
	}
	if (actionType === "BLAST") {
		const target = state.board.tiles.findIndex((tile) => tile?.mortarTarget[side])
		if (target >= 0) {
			result.targetTile = target
			result.tiles.add(target)
		}
		return result
	}
	if (actionType === "ATTACK" || actionType === "SUPPRESS") {
		if (!card.unitId) return result
		const simulated = eng.clone(state)
		if (!simulated.board.units[card.unitId]) {
			const spawn = eng.spawnTileFor(simulated, side, card.unitId)
			if (spawn < 0) return result
			simulated.board.units[card.unitId] = { tile: spawn, suppressed: false }
		}
		result.previewUnit = card.unitId
		result.previewTile = simulated.board.units[card.unitId].tile
		for (const unitId of eng.legalAttackTargets(simulated, side, card.unitId, actionType)) result.units.add(unitId)
	}
	return result
}
