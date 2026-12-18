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
		<div v-if="buildingOptions && buildingOptions.length" class="group">
			<div class="supply">
				<img v-for="b in buildingOptions" :key="b" class="buildingTile display" :src="buildingImageFor(b)" :alt="b" :title="buildingLabel(b)" draggable="false" />
			</div>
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
.supply { display: flex; flex-wrap: wrap; gap: 3px; }
.buildingTile { width: 44px; height: 52px; border: 2px solid #ffffff; border-radius: 4px; cursor: pointer; background: #fff; }
.buildingTile:hover { border-color: black; }
/* Twice the size, display only: the building is picked in the chooser on the map. */
.buildingTile.display { width: 88px; height: 104px; cursor: default; }
.buildingTile.display:hover { border-color: #ffffff; }
</style>
