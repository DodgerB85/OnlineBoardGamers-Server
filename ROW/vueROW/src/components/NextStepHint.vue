<script setup>
/**
 * Green "what to click next" instruction bar. This is the single place for
 * action instructions and available-building art. Prompts for a mandatory or
 * granted step, an armed trail move, draw/discard counters, or the currently
 * focused action.
 */
import { computed } from "vue"
import { useI18n } from "vue-i18n"
import * as rf from "../js/ROWreference"
import * as controller from "../js/ROWcontroller"
import * as map from "../js/ROWmap"
import * as view from "../js/ROWview"
import { playerBuildingInfo } from "../js/ROWdata"
import { useModelStore } from "../stores/ROWstore.js"

const { ActionType, Hand } = rf
const { t } = useI18n()
const store = useModelStore()

const HIRE_ACTIONS = new Set([ActionType.HIRE_WORKER, ActionType.HIRE_WORKER_PLUS_2, ActionType.HIRE_WORKER_MINUS_1, ActionType.HIRE_WORKER_MINUS_2])
const BUILDING_ACTIONS = new Set([ActionType.PLACE_BUILDING, ActionType.PLACE_CHEAP_BUILDING, ActionType.PLACE_BUILDING_FOR_FREE])
const CARD_ACTION = /^(DISCARD_|REMOVE_CARD$|PLAY_OBJECTIVE_CARD$|UPGRADE_SIMMENTAL$)/
const HAND_LABEL = {
	[Hand.NONE]: "row.buildingInfo.handNone",
	[Hand.GREEN]: "row.buildingInfo.handGreen",
	[Hand.BLACK]: "row.buildingInfo.handBlack",
	[Hand.BOTH]: "row.buildingInfo.handBoth",
}

function describe(action) {
	const game = store.game
	if (CARD_ACTION.test(action)) {
		if (action === ActionType.DISCARD_CARD) return t("row.actionArea.clickCardToDiscard")
		return t("row.actionArea.clickCardForAction", { action: view.humanizeAction(action) })
	}
	if (action === ActionType.MOVE) return t("row.actionArea.moveStepsLeft", { steps: store.moveStepsLeft })
	if (HIRE_ACTIONS.has(action)) return t("row.actionArea.hireHint")
	if (BUILDING_ACTIONS.has(action)) return t("row.actionArea.placeBuildingHint")
	if (game && map.engineMoveRange(action, game)) return t("row.actionArea.engineHint")
	switch (action) {
		case ActionType.UNLOCK_WHITE:
			return t("row.actionArea.placeWhiteDisc")
		case ActionType.UNLOCK_BLACK_OR_WHITE:
			return t("row.actionArea.placeBlackOrWhiteDisc")
		case ActionType.DOWNGRADE_STATION:
			return t("row.actionArea.clickStationDisc")
		case ActionType.APPOINT_STATION_MASTER:
			return t("row.actionArea.optionalHint", { hint: t("row.actionArea.clickWorker") })
		case ActionType.TAKE_BONUS_STATION_MASTER:
			return t("row.actionArea.bonusStationMasterHint")
		case ActionType.CHOOSE_FORESIGHT_1:
			return t("row.actionArea.pickTile", { n: 1 })
		case ActionType.CHOOSE_FORESIGHT_2:
			return t("row.actionArea.pickTile", { n: 2 })
		case ActionType.CHOOSE_FORESIGHT_3:
			return t("row.actionArea.pickTile", { n: 3 })
		case ActionType.DELIVER_TO_CITY:
			return t("row.actionArea.pickDeliveryCity")
		case ActionType.TAKE_OBJECTIVE_CARD:
		case ActionType.ADD_1_OBJECTIVE_CARD_TO_HAND:
			return t("row.actionArea.objectiveHint")
		case ActionType.PLACE_BRANCHLET:
			return t("row.actionArea.placeBranchletHint")
		case ActionType.PLACE_BID:
			return t("row.actions.buttons.PLACE_BID")
		case ActionType.DRAW_2_CATTLE_CARDS:
			return t("row.cattleMarket.drawTwoHint", { cowboys: game ? game.currentPlayerState().cowboysRemaining() : 0 })
	}
	return `${view.humanizeAction(action)} — ${t("row.actionArea.clickHighlighted")}`
}

const focusedActions = computed(() => (store.game ? map.focusedActions(store.game, store.actions, store.focusedBuildingAction) : []))
/** Optional station upgrade that can be completed straight from a player-board disc. */
const stationUpgradeOffer = computed(() => (store.game ? map.stationUpgradeByDisc(store.game, focusedActions.value) : null))
const buildingActions = computed(() => (store.game ? focusedActions.value.filter((a) => BUILDING_ACTIONS.has(a)) : []))
// Display only: a building is listed when it fits at least one spot the player may
// build on. The choice itself is made in the chooser that opens on the map.
const buildingOptions = computed(() => {
	if (buildingActions.value.length === 0) return []
	const game = store.game
	const ps = game.currentPlayerState()
	const action = buildingActions.value[0]
	const locations = [...game.getTrail().locations.values()].filter((l) => l.kind === "BUILDING" && (!l.building || l.building.player === ps.player))
	return ps.buildings.filter((b) => locations.some((l) => map.canPlaceBuilding(game, ps.player, l, b, action)))
})
function buildingImageFor(building) {
	const game = store.game
	const color = view.displayColour(game.state.players.find((p) => p.name === game.currentPlayer))
	return view.buildingImage(game.edition, building, color)
}
function buildingLabel(building) {
	const info = playerBuildingInfo(building, store.game.edition)
	if (!info) return building
	return t("row.buildingInfo.label", { building, craftsmen: info.craftsmen, hand: t(HAND_LABEL[info.hand]), points: info.points })
}
const unfocusedActions = computed(() => (store.game ? map.unfocusedBuildingActions(store.game, store.actions, store.focusedBuildingAction) : []))
const armedMove = computed(() => (store.game ? map.armedTrailMove(store.game, focusedActions.value, store.selectedAction) : null))
const canMove = computed(() => focusedActions.value.includes(ActionType.MOVE) && store.moveStepsLeft > 0)
const objectiveActive = computed(() => focusedActions.value.includes(ActionType.TAKE_OBJECTIVE_CARD) || focusedActions.value.includes(ActionType.ADD_1_OBJECTIVE_CARD_TO_HAND))
const auxiliaryWrapperActive = computed(
	() =>
		!objectiveActive.value &&
		(focusedActions.value.includes(ActionType.SINGLE_AUXILIARY_ACTION) || focusedActions.value.includes(ActionType.SINGLE_OR_DOUBLE_AUXILIARY_ACTION)),
)
const onUsableBuilding = computed(() => {
	if (!store.game) return false
	const game = store.game
	const ps = game.currentPlayerState()
	for (const locName of [game.getTrail().currentLocation(game.currentPlayer), ps.getLastActivatedLocation()]) {
		if (locName && map.buildingInteraction(locName, game, store.actions)?.mode === "activate") return true
	}
	return false
})
const wrapperActionLive = computed(() =>
	store.game
		? store.actions.some((action) => action === ActionType.SINGLE_AUXILIARY_ACTION || action === ActionType.SINGLE_OR_DOUBLE_AUXILIARY_ACTION)
		: false,
)
/** A printed building region click is currently focusing a live action. */
const focusedBuilding = computed(() => {
	const focus = store.focusedBuildingAction
	const game = store.game
	if (!focus || !game) return null
	const current = game.getTrail().currentLocation(game.currentPlayer)
	if (focus.location !== current && focus.location !== game.currentPlayerState().getLastActivatedLocation()) return null
	return focusedActions.value.includes(focus.action) ? focus : null
})
/** Stopped on a usable building: use it, or take the single auxiliary action instead. */
const showBuildingWrapperHint = computed(() => onUsableBuilding.value && wrapperActionLive.value && !focusedBuilding.value)
const drawDiscard = computed(() => {
	store.version
	return store.game ? store.game.getDrawDiscardState?.() ?? null : null
})
const drawDiscardLabel = computed(() => {
	const state = drawDiscard.value
	if (!state) return ""
	if (state.drawsLeft > 0 && state.discardsNeeded > 0)
		return t("row.actionArea.drawDiscardBoth", { draws: state.drawsLeft, discards: state.discardsNeeded })
	if (state.drawsLeft > 0) return t("row.actionArea.drawDiscardDraw", { draws: state.drawsLeft })
	return t("row.actionArea.drawDiscardDiscard", { discards: state.discardsNeeded })
})

const instruction = computed(() => {
	store.version
	const game = store.game
	if (!game || game.isEnded() || !controller.canAct()) return { text: "", note: "" }
	if (store.viewSettings.showReplay || store.viewSettings.showResignConfirm) return { text: "", note: "" }
	if (armedMove.value) return { text: t("row.actionArea.moveAtMost", { limit: armedMove.value.limit }), note: "" }
	if (drawDiscard.value) return { text: drawDiscardLabel.value, note: t("row.actionArea.permanentDrawWarning") }
	if (showBuildingWrapperHint.value) return { text: t("row.actionArea.auxiliaryWrapperBuildingHint"), note: "" }
	if (stationUpgradeOffer.value) {
		const hint = t(stationUpgradeOffer.value.unlock === ActionType.UNLOCK_WHITE ? "row.actionArea.placeWhiteDisc" : "row.actionArea.placeBlackOrWhiteDisc")
		return { text: t("row.actionArea.optionalHint", { hint }), note: "" }
	}

	const focused = focusedActions.value
	const unfocused = unfocusedActions.value
	if (canMove.value) return { text: describe(ActionType.MOVE), note: "" }
	if (focused.some((action) => HIRE_ACTIONS.has(action))) return { text: t("row.actionArea.hireHint"), note: "" }
	if (focused.some((action) => BUILDING_ACTIONS.has(action))) return { text: t("row.actionArea.placeBuildingHint"), note: "" }
	if (focused.some((action) => map.engineMoveRange(action, game))) return { text: t("row.actionArea.engineHint"), note: "" }
	if (objectiveActive.value) return { text: t("row.actionArea.objectiveHint"), note: "" }
	if (focused.includes(ActionType.PLACE_BRANCHLET)) return { text: t("row.actionArea.placeBranchletHint"), note: "" }
	if (focused.includes(ActionType.APPOINT_STATION_MASTER)) return { text: t("row.actionArea.optionalHint", { hint: t("row.actionArea.clickWorker") }), note: "" }
	if (focused.includes(ActionType.TAKE_BONUS_STATION_MASTER)) return { text: t("row.actionArea.bonusStationMasterHint"), note: "" }
	if (focused.includes(ActionType.DRAW_2_CATTLE_CARDS))
		return { text: t("row.cattleMarket.drawTwoHint", { cowboys: game.currentPlayerState().cowboysRemaining() }), note: "" }
	const focusedCards = focused.filter((action) => CARD_ACTION.test(action))
	if (focusedCards.length) return { text: focusedCards.length === 1 ? describe(focusedCards[0]) : t("row.actionArea.cardActionsHint"), note: "" }
	if (auxiliaryWrapperActive.value) {
		return { text: t(onUsableBuilding.value ? "row.actionArea.auxiliaryWrapperBuildingHint" : "row.actionArea.auxiliaryWrapperHint"), note: "" }
	}

	const stack = game.getActionStack?.()
	const immediate = (stack?.immediateActions?.length ?? 0) > 0
	const top = stack ? (immediate ? stack.immediateActions[0] : stack.actions?.[0]) : null
	const nextActions = top ? [...top.getPossibleActions()] : []

	// Every remaining choice is a building action whose printed region has not
	// been picked yet; its target clicks only light up after that first click.
	const actionable = nextActions.filter((action) => map.canAffordAction(game, action))
	const waiting = actionable.length ? actionable.filter((action) => unfocused.includes(action)) : []
	if (!focused.length && actionable.length && waiting.length === actionable.length) {
		if (actionable.length === 1) return { text: t("row.actionArea.selectTileAction", { action: view.humanizeAction(actionable[0]) }), note: "" }
		return { text: t("row.actionArea.selectBuildingAction"), note: "" }
	}
	if (!nextActions.length) return { text: focused.length === 1 ? describe(focused[0]) : "", note: "" }
	if (nextActions.length === 1) return { text: describe(nextActions[0]), note: "" }
	if (!immediate) return { text: focused.length === 1 ? describe(focused[0]) : "", note: "" }
	if (nextActions.some((action) => CARD_ACTION.test(action))) return { text: t("row.actionArea.cardActionsHint"), note: "" }
	return { text: t("row.actionArea.clickHighlighted"), note: "" }
})
const hint = computed(() => instruction.value.text)
const note = computed(() => instruction.value.note)
</script>

<template>
	<div v-if="hint" class="nextStep" role="status">
		<div class="nextStepText"><span class="nextStepArrow" aria-hidden="true">➜</span>{{ hint }}</div>
		<div v-if="note" class="nextStepNote">{{ note }}</div>
		<div v-if="buildingOptions.length" class="nextStepBuildings">
			<img v-for="b in buildingOptions" :key="b" class="nextStepBuilding" :src="buildingImageFor(b)" :alt="b" :title="buildingLabel(b)" draggable="false" />
		</div>
	</div>
</template>

<style scoped>
.nextStep {
	width: fit-content;
	max-width: min(900px, calc(100vw - 20px));
	min-width: 0;
	display: flex;
	flex-direction: column;
	align-items: center;
	padding: 7px 14px;
	border: 2px solid #2e7d32;
	border-radius: 6px;
	background: #d9f2c4;
	color: #1b5e20;
	font-size: 15px;
	font-weight: bold;
	text-align: center;
	box-shadow: 0 2px 6px rgba(0, 0, 0, 0.18);
}
.nextStepArrow {
	margin-right: 6px;
}
.nextStepNote {
	margin-top: 2px;
	font-size: 14px;
	font-weight: 600;
}
.nextStepBuildings {
	display: flex;
	flex-wrap: wrap;
	justify-content: center;
	gap: 6px;
	margin-top: 8px;
}
.nextStepBuilding {
	display: block;
	width: 88px;
	height: 104px;
	object-fit: contain;
	border: 2px solid #ffffff;
	border-radius: 4px;
	background: #ffffff;
	cursor: default;
}
</style>
