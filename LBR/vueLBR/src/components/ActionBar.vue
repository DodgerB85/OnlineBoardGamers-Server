<script setup>
import { computed, watch } from "vue";
import { useModelStore } from "../stores/LBRstore.js";
import { usePersonalStore } from "../stores/LBRpersonal.js";
import * as controller from "../js/LBRcontroller.js";
import * as model from "../js/LBRmodel.js";
import { cellName, getImage, historyTitle, historyTokens, leaderStyle, monumentName, monumentStyle, tileStyle } from "../js/LBRview.js";
import { historySeat } from "../js/LBRhistory.js";
import { conflictStanding } from "../js/LBRrules.js";
import GameOverPanel from "./GameOverPanel.vue";
import HistoryLine from "./HistoryLine.vue";
import TurnNudge from "./utils/TurnNudge.vue";

const store = useModelStore();
const personal = usePersonalStore();

const game = computed(() => store.game);
const pending = computed(() => game.value?.pending || null);
const myTurn = computed(() => store.replayIndex < 0 && model.isMyTurn());
const saving = computed(() => store.viewSettings.saving);
const canAct = computed(() => myTurn.value && !saving.value);
const mySeat = computed(() => model.mySeat());
const mode = computed(() => store.viewSettings.mode);
const selectedColour = computed(() => store.viewSettings.selectedColour);
const swapCount = computed(() => controller.swapTotal());
const selectedLeaderOnBoard = computed(() => {
	if (mode.value !== "leader" || !selectedColour.value || mySeat.value < 0) return false;
	return game.value?.players[mySeat.value]?.leaders[selectedColour.value] != null;
});
const canUndo = computed(() => myTurn.value && !saving.value && store.undoStack.length > 0);
const canReset = computed(() => myTurn.value && !saving.value && !!store.turnStart);
const canResign = computed(() => myTurn.value && !personal.trainingGame && !model.isSoloAiGame() && !store.finishedGame);
const resignOpen = computed(() => store.viewSettings.showResignPanel && canResign.value && !pending.value);
const showAiPause = computed(() => store.canPlayAi && store.aiSeats.length > 0);

watch(canResign, (value) => {
	if (!value) store.viewSettings.showResignPanel = false;
});

const support = computed(() => conflictStanding(game.value, pending.value));
const supportMax = computed(() => {
	if (!pending.value) return 0;
	const colour = pending.value.kind === "revoltSupport" ? "R" : pending.value.colour;
	return game.value.players[pending.value.seat].hand[colour] || 0;
});
const supportChoices = computed(() => Array.from({ length: supportMax.value + 1 }, (_, i) => i));
const monumentAt = computed(() => store.viewSettings.pendingMonumentAt);
const monumentOffer = computed(() => (pending.value?.offers || []).find((offer) => offer.at === monumentAt.value) || null);
const instruction = computed(() => (myTurn.value ? model.actionPanelTitle() : ""));
const aiAction = computed(() => store.viewSettings.aiAction);
const aiActionParts = computed(() => (aiAction.value ? historyTokens(aiAction.value) : []));
const aiActionTitle = computed(() => {
	if (!aiAction.value) return "";
	const labels = store.playerNames.map((_, seat) => model.historyName(seat));
	return historyTitle(aiAction.value, labels);
});

function sendSupport(count) {
	controller.sendSupport(count);
}

function build(at, type) {
	controller.buildMonument(at, type);
}

function decline() {
	controller.declineMonument();
}

async function confirmResign() {
	if (await controller.doResign()) store.viewSettings.showResignPanel = false;
}

function cancelResign() {
	store.viewSettings.showResignPanel = false;
}
</script>

<template>
	<div v-if="!game" class="action-bar waiting-bar">
		<b>{{ $t("board.creating") }}</b>
		<span>{{ $t("board.creatingHint") }}</span>
	</div>

	<GameOverPanel v-else-if="game.gameOver" />

	<div v-else-if="store.replayIndex >= 0" class="action-bar replay-bar">
		{{ $t("panel.replayPaused") }}
	</div>

	<div v-else class="action-bar" :class="{ idle: !pending && !myTurn }">
		<div v-if="resignOpen" class="resign-confirm">
			<p>{{ $t("action.resignConfirm") }}</p>
			<p>{{ $t("action.resignUnbalance") }}</p>
			<p>{{ $t("action.resignCarryOn") }}</p>
			<p>{{ $t("action.resignStillCompete") }}</p>
			<img class="resignImg" :src="getImage('resign')" alt="" />
			<button type="button" class="actionsLineButton" :disabled="saving" @click="cancelResign">{{ $t("action.carryOnPlaying") }}</button>
			<button type="button" class="actionsLineButton" :disabled="saving" @click="confirmResign">{{ $t("action.confirmResignation") }}</button>
		</div>

		<div v-else class="action-controls">
			<span v-if="instruction" class="decision-text decisionInstruction">{{ instruction }}</span>
			<!-- Treasure decision -->
			<template v-if="pending && pending.kind === 'treasure'">
				<template v-if="myTurn">
					<button v-if="canUndo" type="button" class="actionsLineButton" :disabled="saving" @click="controller.undoLastAction">{{ $t("action.undo") }}</button>
				</template>
				<span v-else class="decision-title">{{ $t("action.waitingTreasure", { name: model.seatName(pending.seat) }) }}</span>
			</template>

			<!-- Choose which conflict to resolve first -->
			<template v-else-if="pending && pending.kind === 'warOrder'">
				<div class="decision-row">
					<span v-if="!myTurn" class="decision-title">{{ $t("action.waitingFirstConflict", { name: model.seatName(pending.seat) }) }}</span>
					<button v-if="myTurn && canUndo" type="button" class="actionsLineButton" :disabled="saving" @click="controller.undoLastAction">{{ $t("action.undo") }}</button>
				</div>
			</template>

			<!-- Support decision -->
			<template v-else-if="pending && (pending.kind === 'warSupport' || pending.kind === 'revoltSupport')">
				<div class="decision-row support-row">
					<span class="decision-title">{{ $t(pending.kind === "revoltSupport" ? "action.revolt" : "action.war") }}</span>
					<div class="contender">
						<span class="leader-badge" :style="leaderStyle(support.attacker, support.leaderColour, 36)" aria-hidden="true"></span>
						<span class="contender-name">{{ model.seatName(support.attacker) }}</span>
						<span class="computation">{{ support.attackerBase }} + {{ support.attackerSupport }} = <b>{{ support.attackerTotal }}</b></span>
					</div>
					<span class="versus">vs</span>
					<div class="contender">
						<span class="leader-badge" :style="leaderStyle(support.defender, support.leaderColour, 36)" aria-hidden="true"></span>
						<span class="contender-name">{{ model.seatName(support.defender) }}</span>
						<span class="computation">{{ support.defenderBase }} + {{ support.defenderSupport }} = <b>{{ support.defenderTotal }}</b></span>
					</div>
					<span class="tie-note">{{ $t("action.tieDefender") }}</span>
					<div v-if="myTurn" class="send-group">
						<span class="decision-title">{{ $t("action.sendHowMany") }}</span>
						<button v-for="count in supportChoices" :key="count" type="button" class="support-button actionsLineButton" :disabled="saving" @click="sendSupport(count)">
							<span class="mini-tile" :style="tileStyle(support.colour, 22)"></span>
							{{ count }}
						</button>
					</div>
					<span v-else class="decision-title">{{ $t("action.waitingSupport", { name: model.seatName(pending.seat) }) }}</span>
					<button v-if="myTurn && canUndo" type="button" class="actionsLineButton" :disabled="saving" @click="controller.undoLastAction">{{ $t("action.undo") }}</button>
				</div>
			</template>

			<!-- Monument decision -->
			<template v-else-if="pending && pending.kind === 'monument'">
				<template v-if="myTurn">
					<button
						v-for="type in monumentOffer?.types || []"
						:key="type"
						type="button"
						class="actionsLineButton monument-button"
						:disabled="saving"
						@click="build(monumentOffer.at, type)"
					>
						<span class="mini-monument" :style="monumentStyle(type, 24)"></span>
						{{ $t("action.monumentAt", { monument: monumentName(type), cell: cellName(monumentOffer.at) }) }}
					</button>
					<button type="button" class="actionsLineButton" :disabled="saving" @click="decline">{{ $t("action.decline") }}</button>
					<button v-if="canUndo" type="button" class="actionsLineButton" :disabled="saving" @click="controller.undoLastAction">{{ $t("action.undo") }}</button>
				</template>
				<span v-else class="decision-title">{{ $t("action.waitingMonument", { name: model.seatName(pending.seat) }) }}</span>
			</template>

			<!-- Normal turn controls -->
			<template v-else-if="myTurn">
				<template v-if="mode === 'swap'">
					<button type="button" class="actionsLineButton" :disabled="!canAct || swapCount <= 0" @click="controller.swapSelected">
						{{ $t("action.confirmSwap", { count: swapCount }) }}
					</button>
					<button type="button" class="actionsLineButton" :disabled="!canAct" @click="controller.resetSelection">{{ $t("common.cancel") }}</button>
				</template>
				<template v-else>
					<button type="button" class="actionsLineButton" :disabled="!canAct" @click="controller.selectSwapMode">{{ $t("action.swapTiles") }}</button>
					<button v-if="selectedLeaderOnBoard" type="button" class="actionsLineButton" :disabled="!canAct" @click="controller.withdrawLeader(selectedColour)">
						{{ $t("action.withdrawLeader") }}
					</button>
					<button v-if="mode !== 'idle'" type="button" class="actionsLineButton" :disabled="!canAct" @click="controller.resetSelection">{{ $t("common.cancel") }}</button>
					<button type="button" class="actionsLineButton" :disabled="!canUndo" @click="controller.undoLastAction">{{ $t("action.undo") }}</button>
					<button type="button" class="actionsLineButton" :disabled="!canReset" @click="controller.resetTurn">{{ $t("action.resetTurn") }}</button>
					<button type="button" class="actionsLineButton" :disabled="!canAct" @click="controller.endTurn">{{ $t("action.passEndTurn") }}</button>
					<button v-if="canResign" type="button" class="actionsLineButton" :disabled="!canAct" @click="store.viewSettings.showResignPanel = true">
						{{ $t("action.resign") }}
					</button>
				</template>
			</template>
			<label v-if="showAiPause" class="ai-pause">
				<input v-model="store.viewSettings.pauseOnAi" type="checkbox" />
				{{ $t("action.pauseOnAi") }}
			</label>
			<button
				v-if="showAiPause && store.viewSettings.aiPaused"
				type="button"
				class="actionsLineButton"
				:disabled="saving"
				@click="store.viewSettings.aiPaused = false"
			>
				{{ $t("action.continueAi") }}
			</button>
			<span v-if="aiAction" class="ai-action" :title="aiActionTitle">
				<span class="ai-action-name" :style="{ backgroundColor: model.seatColour(historySeat(aiAction)) }">{{ model.historyName(historySeat(aiAction)) }}</span>
				<HistoryLine :parts="aiActionParts" />
			</span>
		</div>
		<TurnNudge
			v-if="store.gameID > 0 && personal.pov >= 0 && !personal.trainingGame && !store.finishedGame && store.replayIndex < 0 && !resignOpen"
			:game-id="store.gameID"
			:latest-update="store.latestUpdate"
		/>
	</div>
</template>

<style scoped>
.action-bar {
	display: flex;
	flex: 0 0 auto;
	flex-wrap: wrap;
	gap: 12px;
	align-items: center;
	justify-content: center;
	width: fit-content;
	max-width: 100%;
	align-self: center;
	margin: 0 auto;
	padding: 8px 10px;
	background: var(--lbr-panel);
	border: 2px solid var(--lbr-panel-edge);
	border-radius: 8px;
	max-height: 38vh;
	overflow: auto;
}

.waiting-bar {
	justify-content: flex-start;
	gap: 10px;
	color: #663931;
}

/* Nothing to decide and nothing to say: keep the space, drop the frame. */
.action-bar.idle {
	background: transparent;
	border-color: transparent;
}

.message {
	min-height: 1.3em;
	font-size: 13px;
}

.message.error {
	color: #8b1d1d;
	font-weight: bold;
}

.message.ok {
	color: #275d02;
}

.resign-confirm {
	text-align: center;
	max-width: 760px;
	font-size: 15px;
}
.resign-confirm p {
	margin: 4px 0;
}
.resignImg {
	width: 256px;
	height: 256px;
	margin: 10px;
	border: 2px solid black;
}

.action-bar :deep(.turnNudge) {
	flex-basis: 100%;
	text-align: center;
}
.action-controls {
	display: flex;
	flex-wrap: wrap;
	gap: 3px;
	align-items: center;
	justify-content: center;
	flex: 0 1 auto;
}

.action-controls :deep(.actionsLineButton),
.action-controls .actionsLineButton {
	margin: 2px;
}

.decision-text {
	font-size: 13px;
	font-weight: bold;
	margin: 0 4px;
}

.decisionInstruction {
	flex: 0 0 100%;
	text-align: center;
	margin: 0;
}

/* Decisions lay out across the whole bar so the bar is not a tall stack. */
.decision-row {
	display: flex;
	align-items: center;
	gap: 16px;
	flex-wrap: wrap;
	width: 100%;
	font-size: 18px;
}

.decision-title {
	font-weight: bold;
	font-size: 18px;
	white-space: nowrap;
}

.leader-badge {
	flex: 0 0 auto;
	background-repeat: no-repeat;
	border-radius: 50%;
}

.contender {
	display: flex;
	align-items: center;
	gap: 10px;
}

.contender-name {
	font-weight: bold;
}

.computation {
	font-size: 20px;
	font-variant-numeric: tabular-nums;
}

.versus {
	font-size: 16px;
	font-weight: bold;
	opacity: 0.6;
}

.tie-note {
	font-size: 14px;
	opacity: 0.75;
	margin-right: auto;
}

.send-group {
	display: flex;
	align-items: center;
	gap: 10px;
	flex-wrap: wrap;
}

.support-button {
	display: inline-flex;
	align-items: center;
	justify-content: center;
	gap: 8px;
	min-width: 64px;
	min-height: 46px;
	padding: 6px 12px;
	font-size: 20px;
}

.support-button:disabled {
	opacity: 0.45;
	cursor: default;
}

.mini-tile,
.mini-monument {
	display: inline-block;
	background-repeat: no-repeat;
	flex: 0 0 auto;
}

.monument-button {
	display: inline-flex;
	align-items: center;
	gap: 4px;
}

.ai-pause {
	display: inline-flex;
	align-items: center;
	gap: 5px;
	margin: 0 6px;
	font-size: 14px;
	cursor: pointer;
}

.ai-pause input {
	margin: 0;
}

.ai-action {
	display: inline-flex;
	align-items: center;
	gap: 5px;
	margin: 0 6px;
	font-size: 15px;
}

.ai-action-name {
	display: inline-block;
	max-width: 120px;
	overflow: hidden;
	white-space: nowrap;
	text-overflow: ellipsis;
	padding: 0 4px;
	border: 1px solid black;
	color: #fff;
	font-size: 14px;
}

</style>
