<script setup>
import GameMessages from "./components/GameMessages.vue"
import { computed, onMounted, onUnmounted, watch } from "vue";

import TopMenu from "./components/TopMenu.vue";
import TopMenuViews from "./components/TopMenuViews.vue";
import KickoutDialog from "./components/KickoutDialog.vue";
import FooterBar from "./components/FooterBar.vue";
import BoardArea from "./components/BoardArea.vue";
import ActionBar from "./components/ActionBar.vue";
import PlayerPanel from "./components/PlayerPanel.vue";
import HistoryPanel from "./components/HistoryPanel.vue";
import ReplayPanel from "./components/ReplayPanel.vue";
import ChatPanel from "./components/ChatPanel.vue";
import NotesPanel from "./components/NotesPanel.vue";
import GameStatusBanner from "../../../Lobby/static/Lobby/common/GameStatusBanner.vue";
import ReplaySinceBanner from "../../../Lobby/static/Lobby/common/ReplaySinceBanner.vue";
import { getStatusBannerLabels } from "../../../Lobby/static/Lobby/common/statusBannerLabels.js";

import { useModelStore } from "./stores/LBRstore.js";
import { usePersonalStore } from "./stores/LBRpersonal.js";
import i18n from "./i18n";
import * as model from "./js/LBRmodel.js";
import * as controller from "./js/LBRcontroller.js";
import * as IO from "./backend/LBR_IO.js";
import * as WS from "./backend/LBRwebsocket.js";
import * as replay from "./js/LBRreplay.js";
import * as view from "./js/LBRview.js";
import { createAiPolicy } from "./js/LBRai.js";
import { defaultAiAction } from "./js/LBRaiActions.js";

const store = useModelStore();
const personal = usePersonalStore();

model.initGame();
watch(
	() => !!store.game?.gameOver,
	(over) => { if (over) store.finishedGame = true },
);
store.canPlayAi = !!window.initData.canPlayAi;
if (store.chatData) store.chatMessages = IO.decompressChat(store.chatData);
// A copied replay link opens straight into replay and does not start the live socket.
if (window.initData.spoilerFree && store.game) {
	replay.startReplay(Math.max(0, (Number(window.initData.replayStep) || 1) - 1)).then((started) => {
		if (started) store.viewSettings.showReplayPanel = true;
		else store.gameMessages.errorText = i18n.global.t("panel.replayUnavailable");
	});
}

const isSpectator = computed(() => personal.pov < 0);
const seats = computed(() => Array.from({ length: store.game?.numSeats || 0 }, (_, i) => i));
const mySeat = computed(() => personal.pov);
// Your own card sits on the right, alone; every other player stacks on the left.
const rightSeats = computed(() => (seats.value.includes(mySeat.value) ? [mySeat.value] : []));
const leftSeats = computed(() => seats.value.filter((seat) => seat !== mySeat.value));

// Grey while a seated player waits for someone else, and while replaying; blue
// on your own turn, in a solo AI game, for spectators, for practice games and at game over.
const waitingBackground = computed(() => {
	if (!store.game) return false;
	if (store.replayIndex >= 0) return true;
	if (store.game.gameOver || store.finishedGame) return false;
	if (personal.trainingGame) return false;
	if (personal.pov < 0) return false;
	return !model.isMyTurn() && !model.isSoloAiGame();
});
const statusBanner = computed(() => {
	const actor = model.actorSeat();
	const isMyTurn = model.isMyTurn();
	const isGameOver = !!store.game?.gameOver || store.finishedGame;
	const isReplay = store.replayIndex >= 0;
	return {
		labels: getStatusBannerLabels(window.initData.locale, { turn: store.game?.turnNumber }),
		phase: "",
		action: isGameOver || isReplay ? "" : model.actionPanelTitle(),
		isMyTurn: isMyTurn && !isReplay,
		isReplay,
		isGameOver: isGameOver && !isReplay,
		player: !isMyTurn && !isGameOver && !isReplay && actor >= 0 ? { name: model.seatName(actor), background: model.seatColour(actor) } : null,
	};
});

async function openSinceReplay({ lastOwnIndex }) {
	if (store.replayIndex >= 0 || store.viewSettings.generatingReplay || !replay.isReplayable(store.game)) return;
	const lastStep = Math.max(0, (store.game?.history?.length || 1) - 1);
	if (await replay.startReplay(Math.max(0, Math.min(lastStep, lastOwnIndex)))) store.viewSettings.showReplayPanel = true;
}

const replayPlayerNames = computed(() =>
	store.playerNames.map((_, seat) =>
		view.historyNameFor(seat, { playerNames: store.playerNames, displayNames: store.displayNames, missingPlayers: store.missingPlayers }),
	),
);

let aiPolicy = null;
let aiRunning = false;
let passiveRunning = false;
let aiClosed = false;
let failedAiVersion;
let failedPassiveVersion;
const aiToAct = computed(() => {
	if (!store.game || !store.canPlayAi || store.finishedGame || store.game.gameOver || store.viewSettings.saving || store.replayIndex >= 0 || window.initData.spoilerFree) {
		return false;
	}
	return store.aiSeats.includes(model.actorSeat());
});
const passiveToAct = computed(() => {
	if (!store.game || !store.canPlayAi || store.finishedGame || store.game.gameOver || store.viewSettings.saving || store.replayIndex >= 0 || window.initData.spoilerFree) {
		return false;
	}
	return model.isMissing(model.actorSeat());
});

async function playAi() {
	if (store.viewSettings.pauseOnAi && store.viewSettings.aiPaused) return;
	if (aiClosed || aiRunning || passiveRunning || !aiToAct.value || document.hidden) return;
	const latestUpdate = store.latestUpdate;
	if (latestUpdate === failedAiVersion) return;
	aiRunning = true;
	try {
		const position = await IO.loadAiPosition(latestUpdate);
		if (!position || aiClosed || document.hidden || !aiToAct.value || store.latestUpdate !== latestUpdate) return;
		aiPolicy ||= createAiPolicy(window.initData.aiPolicy);
		const move = await aiPolicy.decide(position, model.actorSeat());
		if (!aiClosed && !document.hidden && aiToAct.value && store.latestUpdate === latestUpdate) {
			await IO.submitAiMove(move, latestUpdate);
			if (store.gameMessages.errorText === window.initData.aiError) store.gameMessages.errorText = "";
		}
	} catch (error) {
		if (!aiClosed && store.latestUpdate === latestUpdate) {
			failedAiVersion = latestUpdate;
			console.error("LBR AI move failed", error);
			store.gameMessages.errorText = window.initData.aiError;
		}
	} finally {
		aiRunning = false;
		if (store.latestUpdate !== latestUpdate) continueLiveGame();
	}
}

async function playPassive() {
	if (aiClosed || aiRunning || passiveRunning || !passiveToAct.value || document.hidden) return;
	const latestUpdate = store.latestUpdate;
	if (latestUpdate === failedPassiveVersion) return;
	passiveRunning = true;
	try {
		await IO.submitAiMove(defaultAiAction(store.game), latestUpdate);
	} catch (error) {
		if (!aiClosed && store.latestUpdate === latestUpdate) {
			failedPassiveVersion = latestUpdate;
			console.error("LBR pass bot move failed", error);
			store.gameMessages.errorText = window.initData.aiError;
		}
	} finally {
		passiveRunning = false;
		if (store.latestUpdate !== latestUpdate) continueLiveGame();
	}
}

let legacyFinishVersion;
async function continueLiveGame() {
	if (aiClosed || window.initData.spoilerFree || store.latestUpdate === legacyFinishVersion) return;
	if (store.viewSettings.pauseOnAi && store.viewSettings.aiPaused) return;
	if (await controller.finishIfLastHumanStanding()) legacyFinishVersion = store.latestUpdate;
	else if (passiveToAct.value) await playPassive();
	else playAi();
}

watch([aiToAct, passiveToAct, () => store.latestUpdate], continueLiveGame);
watch(aiToAct, (active) => {
	if (!active) store.viewSettings.aiPaused = false;
});
watch(
	() => store.viewSettings.pauseOnAi,
	(enabled) => {
		if (!enabled) store.viewSettings.aiPaused = false;
	},
);
watch(
	() => store.viewSettings.aiPaused,
	(paused) => {
		if (!paused) continueLiveGame();
	},
);
watch(() => store.replayIndex, (index) => {
	if (index < 0 && !window.initData.spoilerFree) IO.checkForLatestData().then(continueLiveGame);
});

let kickoutTimer = null;

function onKeydown(event) {
	if (event.key !== "Escape") return;
	const target = event.target;
	if (target instanceof HTMLElement && target.closest("input, textarea, select, [contenteditable='true']")) return;
	controller.resetSelection();
}

onMounted(async () => {
	document.addEventListener("visibilitychange", continueLiveGame);
	const ready = IO.checkForLatestData(true);
	if (!window.initData.spoilerFree && !personal.trainingGame) WS.startWebSocket();
	if (!store.finishedGame && !store.game?.gameOver) {
		kickoutTimer = setInterval(() => {
			if (store.finishedGame || store.game?.gameOver) {
				clearInterval(kickoutTimer);
				kickoutTimer = null;
				return;
			}
			if (store.secondsToNextKickout > 0) store.secondsToNextKickout--;
		}, 1000);
	}
	document.addEventListener("keydown", onKeydown);
	await ready;
	continueLiveGame();
});

onUnmounted(() => {
	aiClosed = true;
	aiPolicy?.close();
	document.removeEventListener("visibilitychange", continueLiveGame);
	if (kickoutTimer) clearInterval(kickoutTimer);
	document.removeEventListener("keydown", onKeydown);
});
</script>

<template>
	<GameMessages />
	<TopMenu />
	<GameStatusBanner v-bind="statusBanner" :is-busy="store.viewSettings.saving || store.viewSettings.generatingReplay" />
	<ReplaySinceBanner
		:is-busy="store.viewSettings.saving || store.viewSettings.generatingReplay"
		:history="store.game?.history || []"
		:pov="personal.pov"
		:player-names="replayPlayerNames"
		:disabled="!replay.isReplayable(store.game)"
		:is-replay="statusBanner.isReplay"
		:is-game-over="statusBanner.isGameOver"
		@open="openSinceReplay"
	/>
	<TopMenuViews />
	<KickoutDialog />
	<ReplayPanel />
	<div v-if="isSpectator" class="observer-note">{{ $t("app.spectatorNote") }}</div>
	<div v-if="store.finishedGame && store.game && !store.game.gameOver" class="observer-note">{{ $t("app.finishedNote") }}</div>
	<Transition name="fade-history">
		<HistoryPanel v-if="store.viewSettings.showHistory" />
	</Transition>
	<ChatPanel v-if="store.viewSettings.showChat" />
	<NotesPanel v-if="store.viewSettings.showNotes && personal.pov >= 0" />
	<div id="wholeMiddleArea" class="game-area" :class="{ waiting: waitingBackground, 'history-open': store.viewSettings.showHistory }">
		<aside class="player-rail left">
			<PlayerPanel :seats="leftSeats" />
		</aside>
		<div class="center-column">
			<ActionBar />
			<BoardArea />
		</div>
		<aside v-if="rightSeats.length" class="player-rail right">
			<PlayerPanel :seats="rightSeats" />
		</aside>
	</div>
	<FooterBar />
</template>

<style scoped>
#wholeMiddleArea {
	background-color: #d4eafd;
	transition: background-color 1s, margin-left 0.2s ease-in-out;
}

.fade-history-enter-active,
.fade-history-leave-active {
	transition: opacity 0.5s ease-in-out;
}

.fade-history-leave-active {
	pointer-events: none;
}

.fade-history-enter-from,
.fade-history-leave-to {
	opacity: 0;
}

@media (width > 1300px) {
	#wholeMiddleArea.history-open {
		margin-left: 460px;
	}
}

@media (prefers-reduced-motion: reduce) {
	#wholeMiddleArea {
		transition: background-color 1s;
	}

	.fade-history-enter-active,
	.fade-history-leave-active {
		transition: none;
	}
}

#wholeMiddleArea.waiting {
	background-color: #d7d7d7;
}

.observer-note {
	background: #fff9e9;
	border-bottom: 1px solid #aa9b77;
	color: #302f27;
	padding: 5px 14px;
	font-size: 16px;
	text-align: center;
}

</style>
