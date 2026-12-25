<script setup>
import CombatFeedback from "./CombatFeedback.vue"
import { computed } from "vue"
import { useI18n } from "vue-i18n"
import * as rf from "../js/UNDreference.js"
import * as controller from "../js/UNDcontroller.js"
import * as interaction from "../js/UNDinteraction.js"
import * as view from "../js/UNDview.js"
import { useModelStore } from "../stores/UNDstore.js"
import { usePersonalStore } from "../stores/UNDpersonal.js"

const { t } = useI18n()
const store = useModelStore()
const personal = usePersonalStore()

const state = computed(() => {
	void store.version
	return store.game
})
const phase = computed(() => state.value?.phase ?? "")
const isEnded = computed(() => !store.viewSettings.showReplay && (phase.value === rf.PHASE.GAME_OVER || personal.finishedGame))
const canActNow = computed(() => controller.canAct())
const canPlay = computed(() => controller.canLocalPlay())
const pendingMine = computed(() => {
	if (!state.value?.pending) return false
	return personal.controlsSeat(state.value.pending.seat) && state.value.current === state.value.pending.seat
})
const selectedCard = computed(() => {
	if (!store.selectedCard) return null
	try {
		return rf.cardOf(store.selectedCard)
	} catch {
		return null
	}
})
const selectedDef = computed(() => {
	if (!selectedCard.value || !store.selectedAction) return null
	return rf.cardAction(selectedCard.value, store.selectedAction)
})
const actionValue = computed(() => rf.actionValue(selectedDef.value))
const instruction = computed(() => {
	void store.version
	void store.selectedAction
	void store.draftPath.length
	if (!isEnded.value && !canActNow.value) return view.statusActionTitle(store)
	return view.actionTitleForStore(store)
})
const pathNeeded = computed(() => ["MOVE", "SCOUT", "STALK", "GUIDE"].includes(store.selectedAction))
const choiceNeeded = computed(() => ["BOLSTER", "INSPIRE"].includes(store.selectedAction))
const commandNeeded = computed(() => store.selectedAction === "COMMAND")
const canConfirm = computed(() => {
	if (choiceNeeded.value) return true
	if (pathNeeded.value) return store.draftPath.length > 0 && (store.selectedAction !== "GUIDE" || !!store.draftTarget)
	if (["CONTROL", "CONCEAL", "RECON", "HUNKER"].includes(store.selectedAction)) return true
	return false
})
const hasLocalChanges = computed(() => {
	const snap = store.wholeTurnResetData
	if (!snap) return false
	return store.history.length > snap.historyLength
})
const showResignButton = computed(
	() =>
		!isEnded.value &&
		!personal.trainingGame &&
		!store.viewSettings.showReplay &&
		personal.pov >= 0 &&
		!state.value?.pending &&
		["PLAY", "PRETURN"].includes(phase.value) &&
		personal.controlsSeat(state.value?.current) &&
		state.value?.current === state.value?.active,
)
const canEndTurn = computed(
	() =>
		phase.value === rf.PHASE.PLAY &&
		!state.value?.pending &&
		personal.controlsSeat(state.value?.current) &&
		state.value?.current === state.value?.active &&
		!store.saving,
)
const canEndPreturn = computed(() => phase.value === rf.PHASE.PRETURN && personal.controlsSeat(0) && !state.value?.pending && !store.saving)
const revealChoice = computed(() => state.value?.seats?.[0]?.secret?.initChoice ?? null)
const canRevealNow = computed(() => phase.value === rf.PHASE.REVEAL && state.value?.current === 0 && personal.controlsSeat(0) && !!revealChoice.value && !store.saving)
const canCommitNow = computed(() => phase.value === rf.PHASE.COMMIT && personal.controlsSeat(state.value?.current) && !store.saving)

const commandOptions = computed(() => {
	const max = Math.min(10, Math.max(0, Number(actionValue.value ?? 0)))
	return Array.from({ length: max + 1 }, (_, index) => index)
})

function confirm() {
	interaction.confirmAction()
}
function cancel() {
	interaction.cancelAction()
}
function removeStep() {
	interaction.removeLastStep()
}
function endTurn() {
	void controller.submitEndTurn()
}
function endPreturn() {
	void controller.submitEndPreturn()
}
function resolveCasualty() {
	void controller.submitResolveCasualty()
}
function reveal() {
	void controller.submitReveal()
}
function undo() {
	controller.undo()
}
function resetTurn() {
	controller.resetTurn()
}
function chooseCount(count) {
	interaction.chooseCommandCount(count)
}
function startResign() {
	store.viewSettings.showResignConfirm = true
}
function cancelResign() {
	store.viewSettings.showResignConfirm = false
}
function confirmResign() {
	void controller.resignGame()
}
</script>

<template>
	<section v-if="state" id="actionArea" :aria-label="t('und.sections.actions')">
		<template v-if="store.viewSettings.showResignConfirm && showResignButton">
			<div class="resignConfirm">
				<p class="resignLine">{{ t("und.controls.resignSure") }}</p>
				<p class="resignLine">{{ t("und.controls.resignUnbalance") }}</p>
				<p class="resignLine">{{ t("und.controls.resignPlease") }}</p>
				<p class="resignLine">{{ t("und.controls.resignCompete") }}</p>
				<img class="resignImg" :src="view.getImage('resign')" :alt="t('und.controls.resign')" />
				<div class="buttonRow">
					<button type="button" class="actionsLineButton" @click="cancelResign">{{ t("und.controls.carryOn") }}</button>
					<button type="button" class="actionsLineButton" :disabled="store.saving" @click="confirmResign">{{ t("und.controls.confirmResign") }}</button>
				</div>
			</div>
		</template>
		<template v-else-if="isEnded">
			<div class="instruction">{{ t("und.phase.GAME_OVER") }}</div>
			<div v-if="view.winnerSeatOf(state) !== null" class="winnerLine">{{ t("und.ended.winner", { name: view.seatLabel(view.winnerSeatOf(state)) }) }}</div>
			<div class="reasonLine">{{ view.finishReasonText(state, store.history) }}</div>
		</template>
		<template v-else-if="state.pending">
			<div class="instruction">{{ instruction }}</div>
			<div v-if="pendingMine" class="buttonRow">
				<button type="button" class="actionsLineButton" :disabled="store.saving" @click="resolveCasualty">{{ t("und.controls.resolveCasualty") }}</button>
			</div>
		</template>
		<template v-else>
			<div class="instruction">{{ instruction }}</div>
			<div v-if="phase === rf.PHASE.REVEAL && canRevealNow" class="buttonRow">
				<button type="button" class="actionsLineButton" :disabled="store.saving" @click="reveal">{{ t("und.controls.reveal") }}</button>
			</div>
			<template v-if="canPlay && store.selectedAction">
				<div v-if="selectedCard" class="selectedCardLine">
					<span class="selectedCardName">{{ view.cardName(store.selectedCard) }}</span>
					<span class="selectedActionName"> — {{ view.actionLabel(store.selectedAction) }}<template v-if="actionValue !== null"> {{ actionValue }}</template></span>
				</div>
				<div v-if="commandNeeded" class="buttonRow">
					<button v-for="count in commandOptions" :key="count" type="button" class="actionsLineButton" :disabled="store.saving" @click="chooseCount(count)">
						{{ count }}
					</button>
					<button type="button" class="actionsLineButton" @click="cancel">{{ t("und.controls.cancel") }}</button>
				</div>
				<div v-else-if="choiceNeeded" class="choiceArea">
					<div class="counterLine">
						<span>{{ t("und.player.selected") }}: {{ store.draftCards.length }}<template v-if="actionValue !== null"> / {{ actionValue }}</template></span>
					</div>
					<div class="buttonRow">
						<button type="button" class="actionsLineButton" :disabled="store.saving || !canConfirm" @click="confirm">{{ t("und.controls.confirm") }}</button>
						<button type="button" class="actionsLineButton" @click="cancel">{{ t("und.controls.cancel") }}</button>
					</div>
				</div>
				<div v-else-if="pathNeeded" class="pathArea">
					<div v-if="store.selectedAction === 'GUIDE' && store.draftTarget" class="counterLine">{{ view.unitName(store.draftTarget) }} · {{ store.draftPath.length }} / {{ actionValue ?? 1 }}</div>
					<div v-else class="counterLine">{{ store.draftPath.length }} / {{ actionValue ?? 1 }}</div>
					<div class="buttonRow">
						<button type="button" class="actionsLineButton" :disabled="store.saving || !canConfirm" @click="confirm">{{ t("und.controls.stopMove") }}</button>
						<button type="button" class="actionsLineButton" :disabled="!store.draftPath.length" @click="removeStep">{{ t("und.controls.removeStep") }}</button>
						<button type="button" class="actionsLineButton" @click="cancel">{{ t("und.controls.cancel") }}</button>
					</div>
				</div>
				<div v-else class="buttonRow">
					<button v-if="['CONTROL', 'CONCEAL', 'RECON', 'HUNKER'].includes(store.selectedAction)" type="button" class="actionsLineButton" :disabled="store.saving" @click="confirm">{{ t("und.controls.confirm") }}</button>
					<button type="button" class="actionsLineButton" @click="cancel">{{ t("und.controls.cancel") }}</button>
				</div>
			</template>
			<div class="buttonRow mainControls">
				<button v-if="canEndTurn" type="button" class="actionsLineButton" :disabled="store.saving" @click="endTurn">{{ t("und.controls.endTurn") }}</button>
				<button v-if="canEndPreturn" type="button" class="actionsLineButton" :disabled="store.saving" @click="endPreturn">{{ t("und.controls.endPreturn") }}</button>
				<button v-if="canPlay" type="button" class="actionsLineButton" :disabled="!store.undoSnapshot || store.saving" @click="undo">{{ t("und.controls.undo") }}</button>
				<button v-if="canPlay" type="button" class="actionsLineButton" :disabled="!store.wholeTurnResetData || store.saving || !hasLocalChanges" @click="resetTurn">{{ t("und.controls.resetTurn") }}</button>
				<button v-if="showResignButton" type="button" class="actionsLineButton" :disabled="store.saving" @click="startResign">{{ t("und.controls.resign") }}</button>
			</div>
			<div v-if="!canActNow && !isEnded" class="waitingHint">{{ t("und.instructions.waiting") }}</div>
		</template>
		<CombatFeedback />
	</section>
</template>

<style scoped>
#actionArea {
	background: rgba(255, 255, 255, 0.72);
	border: 2px solid #7da5c1;
	border-radius: 6px;
	padding: 8px 10px;
	text-align: center;
	display: flex;
	flex-direction: column;
	gap: 6px;
}
.instruction { font-size: 15px; font-weight: bold; color: #17384d; }
.hint, .counterLine, .preTurnMeta { font-size: 13px; color: #31566e; font-weight: bold; }
.waitingHint { font-size: 13px; color: #666; font-style: italic; }
.selectedCardLine { font-size: 13px; color: #17384d; }
.selectedCardName { font-weight: bold; }
.buttonRow { display: flex; flex-wrap: wrap; justify-content: center; align-items: center; gap: 4px; }
.buttonRow .actionsLineButton { margin: 3px 4px; }
.mainControls { margin-top: 2px; padding-top: 4px; border-top: 1px dashed #a9c4d8; }
.winnerLine { font-size: 17px; font-weight: bold; color: #17384d; }
.reasonLine { font-size: 13px; color: #31566e; }
.resignConfirm { display: flex; flex-direction: column; align-items: center; gap: 6px; }
.resignLine { margin: 0; font-size: 15px; font-weight: bold; color: #6c1b16; }
.resignImg { width: 140px; max-width: 50%; height: auto; border-radius: 4px; }
</style>
