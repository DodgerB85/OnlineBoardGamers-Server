<script setup>
import { computed } from "vue"
import { useI18n } from "vue-i18n"
import * as rf from "../js/ROWreference"
import * as controller from "../js/ROWcontroller"
import * as map from "../js/ROWmap"
import * as view from "../js/ROWview"
import { playerBuildingInfo } from "../js/ROWdata"
import { AI_NAME } from "../js/automa/index"
import { useModelStore } from "../stores/ROWstore.js"
import { usePersonalStore } from "../stores/ROWpersonal.js"
import NextStepHint from "./NextStepHint.vue"
import EndedDialog from "./EndedDialog.vue"
import PermanentActionDialog from "./PermanentActionDialog.vue"
import TurnNudge from "./utils/TurnNudge.vue"

const { ActionType, Hand, Status } = rf
const { t } = useI18n()
const store = useModelStore()
const personal = usePersonalStore()

const g = () => store.getGame()
const actions = computed(() => store.actions)
/** Actions whose targets/choices may light up now (building regions gate the rest). */
const focusedActions = computed(() => (store.game ? map.focusedActions(store.game, actions.value, store.focusedBuildingAction) : []))
const canCancelFocus = computed(() => !!store.selectedAction || (!!store.focusedBuildingAction && focusedActions.value.includes(store.focusedBuildingAction.action)))
function cancelFocus() {
	store.clearAction()
	store.focusedBuildingAction = null
}
function openResign() {
	store.viewSettings.showResignConfirm = true
}
async function confirmResign() {
	store.gameMessages.errorText = ""
	await controller.resignGame()
	if (!store.gameMessages.errorText) store.viewSettings.showResignConfirm = false
}
const canResign = computed(() => {
	store.version
	const activePlayers = (store.state?.players ?? []).filter((player) => !store.missingPlayers.includes(player.name))
	return (
		personal.pov >= 0 &&
		!personal.automaGame &&
		!personal.trainingGame &&
		!store.viewSettings.showReplay &&
		!store.game?.isEnded() &&
		activePlayers.length > 1 &&
		!store.missingPlayers.includes(personal.name)
	)
})
/** The job market token is gone or on one of the last two rows. */
const gameNearlyOver = computed(() => {
	store.version
	const jm = store.game?.getJobMarket?.()
	return !!jm && (jm.isClosed() || jm.currentRowIndex >= jm.rows.length - 2)
})
const isBidding = computed(() => store.game?.state?.status === Status.BIDDING)
const automaThinking = computed(() => store.game?.currentPlayer === AI_NAME)
/** Draw-up-to / discard-as-many flow counters (null when not in that flow). */
const drawDiscard = computed(() => {
	store.version
	return store.game ? store.game.getDrawDiscardState?.() ?? null : null
})
const discardsPending = computed(() => (drawDiscard.value?.discardsNeeded ?? 0) > 0)
const drawDiscardLabel = computed(() => {
	const state = drawDiscard.value
	if (!state) return ""
	if (state.drawsLeft > 0 && state.discardsNeeded > 0)
		return t("row.actionArea.drawDiscardBoth", { draws: state.drawsLeft, discards: state.discardsNeeded })
	if (state.drawsLeft > 0)
		return t("row.actionArea.drawDiscardDraw", { draws: state.drawsLeft })
	return t("row.actionArea.drawDiscardDiscard", { discards: state.discardsNeeded })
})
const DRAW_DISCARD_UI_ACTIONS = new Set([
	ActionType.DRAW_UP_TO_COWBOYS,
	ActionType.DRAW_UP_TO_CARD,
])

// --- Moves on the trail (done by clicking the map, not from here) ---
const canMove = computed(() => focusedActions.value.includes(ActionType.MOVE) && store.moveStepsLeft > 0)
const stepsLeft = computed(() => store.moveStepsLeft)
const armedMove = computed(() => (store.game ? map.armedTrailMove(store.game, focusedActions.value, store.selectedAction) : null))

// --- Hire worker ---
const hiring = computed(() => map.WORKER_ACTIONS.some((a) => focusedActions.value.includes(a)))
/** DRAW_2_CATTLE_CARDS is performed by clicking the cattle draw pile. */
const drawingTwo = computed(() => controller.canAct() && focusedActions.value.includes(ActionType.DRAW_2_CATTLE_CARDS))

// --- Buildings ---
const buildingActions = computed(() => focusedActions.value.filter((a) => a === ActionType.PLACE_BUILDING || a === ActionType.PLACE_CHEAP_BUILDING || a === ActionType.PLACE_BUILDING_FOR_FREE))
// Display only: a building is listed when it fits at least one spot the player may
// build on. The choice itself is made in the chooser that opens on the map.
const buildingOptions = computed(() => {
	if (buildingActions.value.length === 0) return null
	const game = g()
	const ps = game.currentPlayerState()
	const action = buildingActions.value[0]
	const locations = [...game.getTrail().locations.values()].filter((l) => l.kind === "BUILDING" && (!l.building || l.building.player === ps.player))
	return ps.buildings.filter((b) => locations.some((l) => map.canPlaceBuilding(game, ps.player, l, b, action)))
})

const HAND_LABEL = {
	[Hand.NONE]: "row.buildingInfo.handNone",
	[Hand.GREEN]: "row.buildingInfo.handGreen",
	[Hand.BLACK]: "row.buildingInfo.handBlack",
	[Hand.BOTH]: "row.buildingInfo.handBoth",
}

function buildingImageFor(building) {
	const color = view.displayColour(g().state.players.find((p) => p.name === g().currentPlayer))
	return view.buildingImage(g().edition, building, color)
}
function buildingLabel(building) {
	const info = playerBuildingInfo(building, g().edition)
	if (!info) return building
	return t("row.buildingInfo.label", { building, craftsmen: info.craftsmen, hand: t(HAND_LABEL[info.hand]), points: info.points })
}

// --- Engine moves ---
const engineActive = computed(() => focusedActions.value.some((a) => map.engineMoveRange(a, g())))

// --- Actions with no extra target ---
const TARGET_ACTIONS = new Set([
	ActionType.MOVE, ActionType.DELIVER_TO_CITY, ActionType.CHOOSE_FORESIGHT_1, ActionType.CHOOSE_FORESIGHT_2, ActionType.CHOOSE_FORESIGHT_3,
	ActionType.BUY_CATTLE, ActionType.HIRE_WORKER, ActionType.HIRE_WORKER_PLUS_2, ActionType.HIRE_WORKER_MINUS_1, ActionType.HIRE_WORKER_MINUS_2,
	ActionType.UNLOCK_WHITE, ActionType.UNLOCK_BLACK_OR_WHITE, ActionType.REMOVE_HAZARD, ActionType.REMOVE_HAZARD_FOR_2_DOLLARS, ActionType.REMOVE_HAZARD_FOR_5_DOLLARS, ActionType.REMOVE_HAZARD_FOR_FREE,
	ActionType.TRADE_WITH_TRIBES, ActionType.PLACE_BUILDING, ActionType.PLACE_CHEAP_BUILDING, ActionType.PLACE_BUILDING_FOR_FREE,
	ActionType.REMOVE_CARD, ActionType.DISCARD_CARD, ActionType.TAKE_OBJECTIVE_CARD, ActionType.PLAY_OBJECTIVE_CARD,
	ActionType.DISCARD_1_OBJECTIVE_CARD_TO_GAIN_2_CERTIFICATES, ActionType.DISCARD_1_CATTLE_CARD_TO_GAIN_1_CERTIFICATE,
	ActionType.DISCARD_1_CATTLE_CARD_TO_GAIN_3_DOLLARS_AND_ADD_1_OBJECTIVE_CARD_TO_HAND, ActionType.DISCARD_1_CATTLE_CARD_TO_GAIN_6_DOLLARS_AND_ADD_1_OBJECTIVE_CARD_TO_HAND,
	ActionType.DISCARD_CATTLE_CARD_TO_GAIN_7_DOLLARS, ActionType.DISCARD_PAIR_TO_GAIN_3_DOLLARS, ActionType.DISCARD_PAIR_TO_GAIN_4_DOLLARS,
	ActionType.TAKE_BREEDING_VALUE_3_CATTLE_CARD, ActionType.APPOINT_STATION_MASTER, ActionType.DOWNGRADE_STATION,
	ActionType.UPGRADE_ANY_STATION_BEHIND_ENGINE, ActionType.USE_ADJACENT_BUILDING,
	ActionType.UPGRADE_SIMMENTAL, ActionType.TAKE_BONUS_STATION_MASTER,
])
// Actions offered by a placed building are shown on the board (hover the building), not here.
const buildingActionSet = computed(() => map.activeBuildingActions(g(), actions.value))

// Card-target actions: click the matching card on the player table.
const CARD_TARGET_ACTIONS = new Set([
	ActionType.DISCARD_CARD, ActionType.REMOVE_CARD,
	ActionType.DISCARD_1_OBJECTIVE_CARD_TO_GAIN_2_CERTIFICATES, ActionType.PLAY_OBJECTIVE_CARD,
	ActionType.DISCARD_1_CATTLE_CARD_TO_GAIN_1_CERTIFICATE,
	ActionType.DISCARD_1_CATTLE_CARD_TO_GAIN_3_DOLLARS_AND_ADD_1_OBJECTIVE_CARD_TO_HAND,
	ActionType.DISCARD_1_CATTLE_CARD_TO_GAIN_6_DOLLARS_AND_ADD_1_OBJECTIVE_CARD_TO_HAND,
	ActionType.DISCARD_CATTLE_CARD_TO_GAIN_7_DOLLARS,
	ActionType.DISCARD_PAIR_TO_GAIN_3_DOLLARS, ActionType.DISCARD_PAIR_TO_GAIN_4_DOLLARS,
	ActionType.DISCARD_CATTLE_CARD_TO_PLACE_BRANCHLET,
	ActionType.DISCARD_1_JERSEY_TO_GAIN_2_DOLLARS, ActionType.DISCARD_1_JERSEY_TO_GAIN_4_DOLLARS,
	ActionType.DISCARD_1_JERSEY_TO_GAIN_1_CERTIFICATE, ActionType.DISCARD_1_JERSEY_TO_GAIN_2_CERTIFICATES,
	ActionType.DISCARD_1_JERSEY_TO_GAIN_1_CERTIFICATE_AND_2_DOLLARS, ActionType.DISCARD_1_JERSEY_FOR_SINGLE_AUXILIARY_ACTION,
	ActionType.DISCARD_1_JERSEY_TO_MOVE_ENGINE_1_FORWARD, ActionType.DISCARD_1_DUTCH_BELT_TO_MOVE_ENGINE_2_FORWARD,
	ActionType.DISCARD_1_DUTCH_BELT_TO_GAIN_2_DOLLARS, ActionType.DISCARD_1_DUTCH_BELT_TO_GAIN_3_DOLLARS,
	ActionType.DISCARD_1_GUERNSEY, ActionType.DISCARD_1_GUERNSEY_TO_GAIN_4_DOLLARS,
	ActionType.DISCARD_1_BLACK_ANGUS_TO_GAIN_2_DOLLARS, ActionType.DISCARD_1_BLACK_ANGUS_TO_GAIN_2_CERTIFICATES,
	ActionType.DISCARD_1_HOLSTEIN_TO_GAIN_10_DOLLARS,
	ActionType.UPGRADE_SIMMENTAL,
])

// Taking an objective card: pick one of the visible cards or draw a random one.
const objectiveActive = computed(() =>
	focusedActions.value.includes(ActionType.TAKE_OBJECTIVE_CARD) ||
	focusedActions.value.includes(ActionType.ADD_1_OBJECTIVE_CARD_TO_HAND)
)

// When the auxiliary wrapper is active, the player must choose on the player board,
// not via action area buttons. An objective choice supersedes this hint.
const auxiliaryWrapperActive = computed(() =>
	!objectiveActive.value && (
		focusedActions.value.includes(ActionType.SINGLE_AUXILIARY_ACTION) ||
		focusedActions.value.includes(ActionType.SINGLE_OR_DOUBLE_AUXILIARY_ACTION)
	)
)
/** A non-skippable action that must be finished before End Turn can work. */
const pendingAction = computed(() => {
	store.version
	const game = store.game
	if (!game || game.isEnded()) return null
	const stack = game.getActionStack()
	if (stack.isEmpty() || game.canSkip()) return null
	return game.pendingMandatoryAction() ?? "REQUIRED"
})
const pendingActionLabel = computed(() => {
	switch (pendingAction.value) {
		case ActionType.CHOOSE_FORESIGHT_1: return t("row.actionArea.pickTile", { n: 1 })
		case ActionType.CHOOSE_FORESIGHT_2: return t("row.actionArea.pickTile", { n: 2 })
		case ActionType.CHOOSE_FORESIGHT_3: return t("row.actionArea.pickTile", { n: 3 })
		case ActionType.DELIVER_TO_CITY: return t("row.actionArea.pickDeliveryCity")
		case ActionType.UNLOCK_WHITE:
		case ActionType.UNLOCK_BLACK_OR_WHITE: return t("row.actionArea.removePlayerDisc")
		case ActionType.TAKE_BONUS_STATION_MASTER: return t("row.actionArea.pickStationMaster")
		case ActionType.APPOINT_STATION_MASTER: return t("row.actions.buttons.APPOINT_STATION_MASTER")
		case ActionType.DOWNGRADE_STATION: return t("row.actionArea.removeStationDisc")
		case ActionType.MOVE: return t("row.actions.buttons.MOVE")
		case ActionType.PLACE_BID: return t("row.actions.buttons.PLACE_BID")
		case ActionType.DISCARD_CARD: return t("row.actions.buttons.DISCARD_CARD")
		case ActionType.REMOVE_CARD: return t("row.actions.buttons.REMOVE_CARD")
		case ActionType.TAKE_OBJECTIVE_CARD: return t("row.actions.buttons.TAKE_OBJECTIVE_CARD")
		default: return t("row.actionArea.completeRequiredAction")
	}
})
// Standing on (or just activated) a building whose actions are still live: its own
// action is an alternative to the auxiliary one on the player board.
const onUsableBuilding = computed(() => {
	if (!store.game) return false
	const game = g()
	const ps = game.currentPlayerState()
	for (const locName of [game.getTrail().currentLocation(game.currentPlayer), ps.getLastActivatedLocation()]) {
		if (locName && map.buildingInteraction(locName, game, actions.value)?.mode === "activate") return true
	}
	return false
})

const directActions = computed(() => {
	if (auxiliaryWrapperActive.value) return []
	return focusedActions.value.filter((a) => a !== ActionType.PLACE_BRANCHLET && a !== ActionType.PLACE_BID && !map.MARKET_DRAW_ACTIONS.has(a) && !DRAW_DISCARD_UI_ACTIONS.has(a) && !TARGET_ACTIONS.has(a) && !CARD_TARGET_ACTIONS.has(a) && !map.engineMoveRange(a, g()) && !buildingActionSet.value.has(a))
})

const cardActions = computed(() => focusedActions.value.filter((a) => CARD_TARGET_ACTIONS.has(a)))
/** A draw-then-discard leaves DISCARD_CARD as the only card action: clicking a card discards it. */
const discardOnly = computed(() => cardActions.value.length === 1 && cardActions.value[0] === ActionType.DISCARD_CARD)

</script>

<template>
	<EndedDialog />
	<PermanentActionDialog />
	<div v-if="!store.game?.isEnded()" id="actionBar">
		<NextStepHint />
		<div v-if="!controller.canAct()" class="group">
			<div class="label">{{ store.saving ? t('app.saving') : automaThinking ? t('row.status.garthThinking') : t('app.waitingForOthers') }}</div>
		</div>
		<div v-else-if="store.viewSettings.showResignConfirm" class="group resignConfirm">
			<div class="label">{{ t('topMenu.resign') }}</div>
			<div class="note">{{ t('app.confirmResign') }}</div>
			<div class="note">{{ t('app.resignUnbalance') }}</div>
			<div class="note">{{ t('app.resignCarryOn') }}</div>
			<div class="note">{{ t('app.resignStillCompete') }}</div>
			<img class="resignImg" :src="view.getImage('resign')" alt="" />
			<button class="actionsLineButton" @click="store.viewSettings.showResignConfirm = false">{{ t('app.carryOnPlaying') }}</button>
			<button class="actionsLineButton" @click="confirmResign">{{ t('app.confirmResignation') }}</button>
		</div>
		<template v-else>
		<template v-if="!isBidding">
		<div v-if="canMove" class="group">
			<div class="label">{{ t('row.actionArea.moveStepsLeft', { steps: stepsLeft }) }}</div>
		</div>

		<div v-if="armedMove" class="group">
			<div class="label">{{ t('row.actionArea.moveAtMost', { limit: armedMove.limit }) }}</div>
		</div>

		<div v-if="hiring" class="group">
			<div class="label">{{ t('row.actionArea.hireWorker') }}</div>
			<div class="note">{{ t('row.actionArea.hireHint') }}</div>
		</div>

		<div v-if="buildingOptions && buildingOptions.length" class="group">
			<div class="label">{{ t('row.actionArea.placeBuildingHint') }}</div>
			<div class="supply">
				<img v-for="b in buildingOptions" :key="b" class="buildingTile display" :src="buildingImageFor(b)" :alt="b" :title="buildingLabel(b)" draggable="false" />
			</div>
		</div>

		<div v-if="focusedActions.includes(ActionType.PLACE_BRANCHLET)" class="group">
			<div class="label">{{ t('row.actionArea.placeBranchletHint') }}</div>
		</div>

		<div v-if="focusedActions.includes(ActionType.APPOINT_STATION_MASTER)" class="group">
			<div class="label">{{ t('row.actions.buttons.APPOINT_STATION_MASTER') }}</div>
			<div class="note">{{ t('row.actionArea.clickWorker') }}</div>
		</div>

		<div v-if="focusedActions.includes(ActionType.TAKE_BONUS_STATION_MASTER)" class="group">
			<div class="label">{{ t('row.actions.buttons.TAKE_BONUS_STATION_MASTER') }}</div>
			<div class="note">{{ t('row.actionArea.bonusStationMasterHint') }}</div>
		</div>

		<div v-if="engineActive" class="group">
			<div class="label">{{ t('row.actionArea.engineHint') }}</div>
		</div>

		<div v-if="objectiveActive" class="group">
			<div class="label">{{ t('row.actionArea.objectiveHint') }}</div>
		</div>

		<div v-if="auxiliaryWrapperActive" class="group">
			<div class="label">{{ t(onUsableBuilding ? 'row.actionArea.auxiliaryWrapperBuildingHint' : 'row.actionArea.auxiliaryWrapperHint') }}</div>
			<div class="note">{{ t('row.actionArea.clickHighlighted') }}</div>
		</div>

		<div v-if="drawDiscard" class="group">
			<div class="label">{{ drawDiscardLabel }}</div>
			<div class="permanentWarning">{{ t('row.actionArea.permanentDrawWarning') }}</div>
		</div>

		<div v-if="cardActions.length" class="group">
			<div class="label">{{ discardOnly ? t('row.actionArea.clickCardToDiscard') : t('row.actionArea.cardActionsHint') }}</div>
			<div v-for="a in cardActions" :key="a" class="note">{{ view.humanizeAction(a) }}</div>
		</div>

		<div v-if="directActions.length || drawingTwo" class="group">
			<div class="label">{{ t('row.actionArea.otherActions') }}</div>
			<div v-for="a in directActions" :key="a" class="note">{{ view.humanizeAction(a) }}</div>
			<div v-if="drawingTwo" class="note">{{ t('row.cattleMarket.drawTwoHint', { cowboys: g().currentPlayerState().cowboysRemaining() }) }}</div>
			<div v-if="directActions.length" class="note">{{ t('row.actionArea.clickHighlighted') }}</div>
		</div>
		</template>

		<div class="group">
			<button v-if="canCancelFocus" class="actionsLineButton" @click="cancelFocus">{{ t('panels.cancel') }}</button>
			<span v-if="canResign" class="resignSlot">
				<button v-if="!gameNearlyOver" class="actionsLineButton resignButton" @click="openResign">{{ t('topMenu.resign') }}</button>
				<span v-else class="resignBlocked">{{ t('row.actionArea.cannotResign') }}</span>
			</span>
			<button class="actionsLineButton" :disabled="!store.canUndo" @click="controller.undo()">{{ t('app.undo') }}</button>
			<button class="actionsLineButton" @click="controller.resetWholeTurn()">{{ t('app.resetWholeTurn') }}</button>
			<button v-if="!pendingAction" class="actionsLineButton" :disabled="store.saving || store.game?.isEnded() || !!drawDiscard" @click="controller.endTurn()">{{ t('action.endTurn') }}</button>
			<span v-else class="mustActHint">{{ pendingActionLabel }}</span>
			<button v-if="store.canSkip && !discardsPending" class="actionsLineButton" :disabled="store.saving" @click="controller.skip()">{{ t('action.skip') }}</button>
		</div>
		</template>
		<TurnNudge v-if="!store.viewSettings.showReplay && personal.gameID > 0 && personal.pov >= 0 && !personal.trainingGame" :game-id="personal.gameID" :latest-update="personal.latestUpdate" />
	</div>
</template>

<style scoped>
#actionBar { display: flex; flex-wrap: wrap; justify-content: center; gap: 10px; padding: 6px; }
.group { border: 1px solid #999; border-radius: 5px; padding: 5px; background: #f4f7d7; max-width: 460px; }
.group .actionsLineButton { margin: 4px; }
.resignSlot { display: inline-flex; align-items: center; margin-right: 14px; }
.resignBlocked { padding: 4px; color: darkred; font-size: 12px; font-weight: bold; }
.resignImg { display: block; width: 100px; height: 100px; margin: 8px auto; }
/* Confirmation text reads at button size, not as fine print. */
.resignConfirm .label, .resignConfirm .note { font-size: 15px; }
.mustActHint { display: inline-flex; align-items: center; padding: 4px 8px; color: #5a1a00; font-size: 12px; font-weight: bold; }
.label { font-weight: bold; font-size: 12px; margin-bottom: 3px; }
.note { font-size: 12px; }
.permanentWarning { margin-top: 3px; padding: 3px 5px; border-radius: 4px; background: #ffd400; color: #000; font-size: 12px; font-weight: bold; }
.supply { display: flex; flex-wrap: wrap; gap: 3px; }
.buildingTile { width: 44px; height: 52px; border: 2px solid #ffffff; border-radius: 4px; cursor: pointer; background: #fff; }
.buildingTile:hover { border-color: black; }
/* Twice the size, display only: the building is picked in the chooser on the map. */
.buildingTile.display { width: 88px; height: 104px; cursor: default; }
.buildingTile.display:hover { border-color: #ffffff; }
</style>
