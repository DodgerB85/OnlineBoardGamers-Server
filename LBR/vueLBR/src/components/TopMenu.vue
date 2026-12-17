<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from "vue";

import { useModelStore } from "../stores/LBRstore.js";
import { usePersonalStore } from "../stores/LBRpersonal.js";
import * as controller from "../js/LBRcontroller.js";
import * as model from "../js/LBRmodel.js";
import * as view from "../js/LBRview.js";
import * as replay from "../js/LBRreplay.js";
import * as IO from "../backend/LBR_IO.js";
import { SUPER_USERS } from "../../../../Lobby/static/Lobby/common/superUsers.js";

const store = useModelStore();
const personal = usePersonalStore();
const menuElement = ref(null);
let menuObserver = null;

onMounted(() => {
	menuObserver = new ResizeObserver(() => {
		document.documentElement.style.setProperty("--lbr-menu-height", `${menuElement.value.getBoundingClientRect().height}px`);
	});
	menuObserver.observe(menuElement.value);
});
onBeforeUnmount(() => {
	menuObserver.disconnect();
	document.documentElement.style.removeProperty("--lbr-menu-height");
});

const isLoggedIn = computed(() => !!personal.name);
const isInvolved = computed(() => personal.pov >= 0);
const hasNext = computed(() => !!window.initData?.nextURL);
const seats = computed(() => Array.from({ length: store.game?.numSeats || 0 }, (_, i) => i));
const actorSeat = computed(() => (store.game ? model.actorSeat() : -1));
const finished = computed(() => store.finishedGame || !!store.game?.gameOver);
const replaying = computed(() => store.replayIndex >= 0);

const canRewind = computed(() => isInvolved.value && store.game && !finished.value && !replaying.value);
const canReplay = computed(() => !!store.game && replay.isReplayable(store.game));
// Practice and automa games have nobody to consult before a rewind.
const soloLike = computed(() => {
	if (personal.trainingGame) return true;
	const seats = store.game?.numSeats || 0;
	return seats > 0 && store.aiSeats.length + store.missingPlayers.length >= seats - 1;
});

function closePanels() {
	store.viewSettings.showHistory = false;
	store.viewSettings.showChat = false;
	store.viewSettings.showNotes = false;
	store.viewSettings.showBug = false;
	store.viewSettings.showRewindPanel = false;
	store.viewSettings.showResignPanel = false;
}

function toggleChat() {
	const open = store.viewSettings.showChat;
	closePanels();
	store.viewSettings.showChat = !open;
}

function toggleHistory() {
	const open = store.viewSettings.showHistory;
	closePanels();
	store.viewSettings.showHistory = !open;
}

function toggleNotes() {
	const open = store.viewSettings.showNotes;
	closePanels();
	store.viewSettings.showNotes = !open;
}

function toggleBug() {
	const open = store.viewSettings.showBug;
	closePanels();
	store.gameMessages.errorText = "";
	store.gameMessages.successText = "";
	store.viewSettings.showBug = !open;
}

async function toggleReplay() {
	if (store.viewSettings.showReplayPanel) {
		store.viewSettings.showReplayPanel = false;
		replay.stopReplay();
		return;
	}
	if (store.viewSettings.generatingReplay) return;
	closePanels();
	const lastStep = Math.max(0, (store.game?.history?.length || 1) - 1);
	if (await replay.startReplay(lastStep)) store.viewSettings.showReplayPanel = true;
}

function nextGame() {
	if (window.initData?.nextURL) window.location.href = window.initData.nextURL;
}

async function toggleRewind() {
	if (soloLike.value) {
		await controller.doRewind();
		return;
	}
	const open = store.viewSettings.showRewindPanel;
	closePanels();
	store.viewSettings.showRewindPanel = !open;
}

// SUPER_USERS may view any seat; clicking the name cycles it. Everyone else
// keeps the seat the server gave them.
async function clickedLoggedIn() {
	if (!personal.isAdmin && !SUPER_USERS.includes(personal.name)) return;
	const seatCount = store.playerNames.length;
	if (!seatCount) return;
	personal.pov = personal.pov < 0 ? 0 : (personal.pov + 1) % seatCount;
	store.gameName = `${personal.pov}  :  ${model.seatName(personal.pov)}`;
	await IO.loadGame();
}

const currentZoom = computed(() => store.viewSettings.boardZoom);

function zoomBy(delta) {
	const next = Math.round(Math.min(3, Math.max(0.5, currentZoom.value + delta)) * 100) / 100;
	if (next === currentZoom.value) return;
	store.viewSettings.boardZoom = next;
	IO.saveZoom(next);
}

function fitMap() {
	store.viewSettings.boardZoom = 1;
	IO.saveZoom(1);
}

function kickoutText() {
	const seconds = Math.max(0, store.secondsToNextKickout);
	return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

const showKickoutTimer = computed(
	() => isInvolved.value && !personal.trainingGame && !finished.value && !replaying.value && store.secondsToNextKickout > 0 && store.secondsToNextKickout <= 1200,
);
</script>

<template>
	<div id="top" ref="menuElement">
		<div id="menu">
			<a href="/">
				<span class="topMenuItem">
					<img :src="view.getImage('icon-house')" alt="" />
					<span>{{ $t("topMenu.home") }}</span>
				</span>
			</a>

			<button type="button" v-if="isLoggedIn" :class="['topMenuItem', { topMenuItemSelected: store.viewSettings.showChat }]" :aria-expanded="store.viewSettings.showChat" @click="toggleChat">
				<img :src="view.getImage('icon-chat')" alt="" />
				<span>{{ $t("topMenu.chat") }}<span v-if="store.chatNotification" class="chatNotification" :aria-label="$t('topMenu.newMessages')">●</span></span>
			</button>

			<button type="button" v-if="isInvolved && !replaying" :class="['topMenuItem', { topMenuItemSelected: store.viewSettings.showBug }]" :aria-expanded="store.viewSettings.showBug" @click="toggleBug">
				<img :src="view.getImage('icon-stop')" alt="" />
				<span>{{ $t("topMenu.bug") }}</span>
			</button>

			<button type="button" v-if="isLoggedIn && hasNext" class="topMenuItem" :disabled="store.viewSettings.saving" :title="$t('topMenu.next')" @click="nextGame">
				<img :src="view.getImage('icon-nextGame')" alt="" />
				<span>{{ $t("topMenu.next") }}</span>
			</button>

			<div class="menuDivider"></div>

			<a href="/LBR/help/" target="_blank" rel="noopener">
				<span class="topMenuItem">
					<img :src="view.getImage('icon-rulebook')" alt="" />
					<span>{{ $t("topMenu.rules") }}</span>
				</span>
			</a>

			<button type="button" v-if="isInvolved && !replaying" :class="['topMenuItem', { hasNotes: store.notes.length > 0, topMenuItemSelected: store.viewSettings.showNotes }]" :aria-expanded="store.viewSettings.showNotes" @click="toggleNotes">
				<img :src="view.getImage('icon-notebook')" alt="" />
				<span>{{ $t("topMenu.notes") }}</span>
			</button>

			<div class="menuDivider"></div>

			<button type="button" :class="['topMenuItem', { topMenuItemSelected: store.viewSettings.showHistory }]" :aria-expanded="store.viewSettings.showHistory" @click="toggleHistory">
				<img :src="view.getImage('icon-scroll')" alt="" />
				<span>{{ $t("topMenu.history") }}</span>
			</button>

			<button type="button" v-if="canReplay" :class="['topMenuItem', { topMenuItemSelected: store.viewSettings.showReplayPanel }]" :aria-expanded="store.viewSettings.showReplayPanel" :disabled="store.viewSettings.saving" @click="toggleReplay">
				<img :src="view.getImage('icon-replay')" alt="" />
				<span>{{ $t("topMenu.replay") }}</span>
			</button>

			<div class="menuDivider"></div>

			<button type="button" v-if="canRewind" :class="['topMenuItem', { topMenuItemSelected: store.viewSettings.showRewindPanel }]" :aria-expanded="!soloLike && store.viewSettings.showRewindPanel" @click="toggleRewind">
				<img :src="view.getImage('icon-rewind')" alt="" />
				<span>{{ $t("topMenu.rewind") }}</span>
			</button>

		</div>

		<div id="topInfos">
			<span class="gameInfoSpan">{{ store.gameName }} <template v-if="store.gameID">#{{ store.gameID }}</template> | {{ model.turnText() }}</span>
			<div class="playerLineDiv" v-if="seats.length">
				<span v-for="seat in seats" :key="seat" class="turnOrderSpan" :class="{ currentPlayer: seat === actorSeat }">
					<span class="seatMarker" :style="{ backgroundColor: model.seatColour(seat) }" aria-hidden="true"></span>{{ model.seatName(seat) }}
				</span>
			</div>
		</div>

		<div id="topRight">
			<div id="loggedInDiv" v-if="isLoggedIn" @click="clickedLoggedIn()">
				<span class="viewerName">{{ personal.name }}</span>
				<span id="WSstatus" :class="store.connection" aria-hidden="true"></span>
				<br />
				<span class="viewerRole" v-if="isInvolved">{{ model.seatName(personal.pov) }}</span>
				<span class="viewerRole" v-else>{{ $t("topMenu.spectator") }}</span>
				<span v-if="showKickoutTimer" id="kickoutTimerSpan" :class="{ kickoutTimerBlink: store.secondsToNextKickout < 60 }">
					{{ $t("topMenu.timeToNextKickout") }}
					<span id="kickoutTimerTimer">{{ kickoutText() }}</span>
				</span>
			</div>
			<div id="zoomDiv" class="mapZoom">
				<button type="button" class="zoomButton" @click="fitMap" :title="$t('topMenu.fitTitle')">{{ $t("topMenu.fit") }}</button>
				<button type="button" class="zoomButton" @click="zoomBy(0.25)" :disabled="currentZoom >= 3" :aria-label="$t('topMenu.zoomIn')">+</button>
				<button type="button" class="zoomButton" @click="zoomBy(-0.25)" :disabled="currentZoom <= 0.5" :aria-label="$t('topMenu.zoomOut')">−</button>
			</div>
		</div>
	</div>
</template>

<style scoped>
#top {
	background-color: #333;
	color: white;
	padding: 0;
	width: 100%;
	height: 60px;
	top: 0;
	z-index: 20;
	position: relative;
	display: flex;
	white-space: nowrap;
	box-sizing: border-box;
}
#menu { flex-shrink: 0; color: white; }
#menu a { color: white; text-decoration: none; }
#menu a:focus-visible { outline: 2px solid lightblue; outline-offset: -2px; }
#menu a:hover, #menu span:hover { color: lightblue; }

.topMenuItem {
	display: inline-block;
	min-width: 62px;
	width: max-content;
	box-sizing: border-box;
	height: 55px;
	border-radius: 5px;
	border: 0;
	background: transparent;
	color: inherit;
	font: inherit;
	padding: 0 8px;
	vertical-align: top;
	cursor: pointer;
	text-align: center;
}
.topMenuItem:focus-visible { outline: 2px solid lightblue; outline-offset: -2px; }
.topMenuItem:disabled { opacity: 0.45; cursor: wait; }
.topMenuItem:hover img {
	filter: brightness(0) saturate(100%) invert(100%) sepia(17%) saturate(6440%) hue-rotate(174deg) brightness(98%) contrast(102%);
}
.hasNotes {
	filter: brightness(0) saturate(100%) invert(83%) sepia(61%) saturate(1522%) hue-rotate(359deg) brightness(105%) contrast(108%);
}
.topMenuItemSelected {
	filter: brightness(0) saturate(100%) invert(100%) sepia(17%) saturate(6440%) hue-rotate(174deg) brightness(98%) contrast(102%);
	color: lightblue;
}
.topMenuItem img { width: 38px; height: 38px; }
.topMenuItem span { font-size: 16px; font-weight: bold; display: block; }
.chatNotification { color: #d9534f; font-size: 12px; margin-left: 2px; }

#topRight { flex-shrink: 0; max-width: 220px; height: 100%; font-size: 16px; font-weight: 400; text-align: center; margin-right: 5px; }
#loggedInDiv { height: 40px; max-width: 220px; overflow: hidden; cursor: default; }
.viewerName { display: inline-block; max-width: 170px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; vertical-align: bottom; font-weight: bold; }
#WSstatus {
	display: inline-block;
	width: 9px;
	height: 9px;
	border-radius: 50%;
	margin-left: 5px;
	vertical-align: middle;
	background-color: #3fa33f;
}
#WSstatus.offline { background-color: #d9534f; }
.viewerRole { font-size: 13px; color: #d4eafd; }
#kickoutTimerSpan { display: block; font-size: 12px; }
.kickoutTimerBlink { animation: kickoutTimerBlink 1s step-end infinite; }
@keyframes kickoutTimerBlink { 0%, 100% { color: red; } 50% { color: inherit; } }
#zoomDiv { display: flex; justify-content: flex-end; gap: 4px; margin-top: 3px; }
#zoomDiv button { min-height: 22px; height: 22px; padding: 0 6px; font: inherit; font-size: 16px; font-weight: 400; cursor: pointer; border: 1px solid #998a67; border-radius: 3px; background: #fffdf4; color: #302f27; }
#zoomDiv button:hover:enabled { background: #f1e9d7; }
#zoomDiv button:focus-visible { outline: 2px solid lightblue; outline-offset: 1px; }
#zoomDiv button:disabled { opacity: 0.4; cursor: default; }
#topInfos {
	display: flex;
	flex-direction: column;
	justify-content: center;
	align-items: center;
	height: 100%;
	flex: 1 1 auto;
	min-width: 0;
	overflow: hidden;
	margin: 0 8px;
	font-size: 16px;
}
.menuDivider { display: inline-block; width: 5px; height: 50px; background-color: darkgray; margin: 0 10px; }
.gameInfoSpan { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.playerLineDiv { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 13px; }
.turnOrderSpan { display: inline-block; padding: 0 6px; max-width: 150px; overflow: hidden; text-overflow: ellipsis; vertical-align: middle; }
.turnOrderSpan + .turnOrderSpan { border-left: 1px solid darkgray; }
.seatMarker { display: inline-block; width: 10px; height: 10px; margin-right: 4px; border: 1px solid white; vertical-align: middle; }
.currentPlayer { color: lightblue; font-weight: bold; }
</style>
