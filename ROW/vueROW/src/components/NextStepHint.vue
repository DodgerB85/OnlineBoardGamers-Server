<script setup>
/**
 * Green "what to click next" prompt for the step the engine is waiting on.
 * Prompts for a mandatory or granted step, an armed trail move, or the turn's
 * move instruction while the player is still choosing among actions.
 */
import { computed } from "vue"
import { useI18n } from "vue-i18n"
import * as rf from "../js/ROWreference"
import * as controller from "../js/ROWcontroller"
import * as map from "../js/ROWmap"
import * as view from "../js/ROWview"
import { useModelStore } from "../stores/ROWstore.js"

const { ActionType } = rf
const { t } = useI18n()
const store = useModelStore()

const HIRE_ACTIONS = new Set([ActionType.HIRE_WORKER, ActionType.HIRE_WORKER_PLUS_2, ActionType.HIRE_WORKER_MINUS_1, ActionType.HIRE_WORKER_MINUS_2])
const BUILDING_ACTIONS = new Set([ActionType.PLACE_BUILDING, ActionType.PLACE_CHEAP_BUILDING, ActionType.PLACE_BUILDING_FOR_FREE])
const CARD_ACTION = /^(DISCARD_|REMOVE_CARD$|PLAY_OBJECTIVE_CARD$|UPGRADE_SIMMENTAL$)/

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
			return t("row.actionArea.objectiveHint")
		case ActionType.PLACE_BRANCHLET:
			return t("row.actionArea.placeBranchletHint")
		case ActionType.PLACE_BID:
			return t("row.actions.buttons.PLACE_BID")
	}
	return `${view.humanizeAction(action)} — ${t("row.actionArea.clickHighlighted")}`
}

const focusedActions = computed(() => (store.game ? map.focusedActions(store.game, store.actions, store.focusedBuildingAction) : []))
const armedMove = computed(() => (store.game ? map.armedTrailMove(store.game, focusedActions.value, store.selectedAction) : null))
const canMove = computed(() => focusedActions.value.includes(ActionType.MOVE) && store.moveStepsLeft > 0)

const hint = computed(() => {
	store.version
	const game = store.game
	if (!game || game.isEnded() || !controller.canAct()) return ""
	if (store.viewSettings.showReplay || store.viewSettings.showResignConfirm) return ""
	if (armedMove.value) return t("row.actionArea.moveAtMost", { limit: armedMove.value.limit })
	const stack = game.getActionStack?.()
	if (!stack) return ""
	// An immediate step is what the last action left to resolve. A regular step
	// only gets a prompt when it is the single remaining action; with several
	// live actions the player still has a free choice.
	const immediate = (stack.immediateActions?.length ?? 0) > 0
	const top = immediate ? stack.immediateActions[0] : stack.actions?.[0]
	const nextActions = top ? [...top.getPossibleActions()] : []
	if (!nextActions.length) return canMove.value ? describe(ActionType.MOVE) : ""
	if (!immediate && nextActions.length > 1) return canMove.value ? describe(ActionType.MOVE) : ""
	if (nextActions.length === 1) return describe(nextActions[0])
	if (nextActions.some((action) => CARD_ACTION.test(action))) return t("row.actionArea.cardActionsHint")
	if (canMove.value) return describe(ActionType.MOVE)
	return t("row.actionArea.clickHighlighted")
})
</script>

<template>
	<div v-if="hint" class="nextStep" role="status">
		<span class="nextStepArrow" aria-hidden="true">➜</span>
		{{ hint }}
	</div>
</template>

<style scoped>
.nextStep {
	flex-basis: 100%;
	width: fit-content;
	max-width: min(760px, calc(100vw - 20px));
	margin: 0 auto;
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
</style>
