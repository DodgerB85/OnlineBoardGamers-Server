<script setup>
import { computed, onMounted, onBeforeUnmount, ref } from "vue"
import * as view from "../js/NTRview"
import * as controller from "../js/NTRcontroller"
import * as IO from "../backend/NTR_IO"
import { sideKey, sideOfSeat } from "../js/NTRui"

import { useModelStore } from "../stores/NTRstore.js"
import { usePersonalStore } from "../stores/NTRpersonal.js"
const store = useModelStore()
const personal = usePersonalStore()
const menuElement = ref(null)
let menuObserver = null
onMounted(() => {
	menuObserver = new ResizeObserver(() => {
		document.documentElement.style.setProperty("--ntr-menu-height", `${menuElement.value.getBoundingClientRect().height}px`)
	})
	menuObserver.observe(menuElement.value)
})
onBeforeUnmount(() => {
	menuObserver.disconnect()
	document.documentElement.style.removeProperty("--ntr-menu-height")
})

// Seat order, fixed: the sides do not swap places as the turn passes.
const turnOrder = computed(() => store.players.map((_, seat) => seat))
const sideColor = (seat, fallback = "#7f8c8d") => {
	const side = sideKey(sideOfSeat(store.engineState, seat))
	return side ? view.getMoraleColor(side) : fallback
}

function clearPanels() {
	store.gameMessages.successText = ""
	store.gameMessages.errorText = ""
}

function toggleBug() {
	clearPanels()
	store.viewSettings.showNotes = false
	store.viewSettings.showBug = !store.viewSettings.showBug
}

function toggleNotes() {
	store.viewSettings.showBug = false
	store.viewSettings.showNotes = !store.viewSettings.showNotes
}

function toggleChat() {
	store.viewSettings.showHistory = false
	if (store.viewSettings.showChat) store.viewSettings.showChat = false
	else {
		store.viewSettings.showChat = true
		IO.loadChat(store.gameID)
	}
}

function toggleHistory() {
	store.viewSettings.showChat = false
	if (store.viewSettings.showHistory) store.viewSettings.showHistory = false
	else {
		store.viewSettings.showHistory = true
	}
}

function toggleReplay() {
	store.viewSettings.showReplay = !store.viewSettings.showReplay
}

// Practice games have no votes to cast, so rewind straight away; normal games open the rewind/votes panel.
function loadRewind() {
	if (!store.practice) store.viewSettings.showRewindPanel = !store.viewSettings.showRewindPanel
	else IO.rewindGame()
}

function nextGame() {
	window.location.href = window.initData.nextURL
}

function clickedLoggedInDiv() {
	if (!IO.SUPER_USERS.includes(personal.name) || !store.players.length) return
	store.pov = store.pov < 0 ? 0 : (store.pov + 1) % store.players.length
	store.gameName = `${store.pov}  :  ${store.players[store.pov].name}`
}

function getKickoutTimerText() {
	const seconds = Math.max(0, store.secondsToNextKickout)
	return " " + String(Math.floor(seconds / 60)) + " : " + ("0" + String(Math.floor(seconds % 60))).slice(-2)
}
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

			<button type="button" v-if="personal.name" :class="['topMenuItem', { topMenuItemSelected: store.viewSettings.showChat }]" :aria-expanded="store.viewSettings.showChat" @click="toggleChat">
				<img :src="view.getImage('icon-chat')" alt="" />
				<span>{{ $t("topMenu.chat") }}</span>
			</button>

			<button type="button" v-if="store.pov >= 0" :class="['topMenuItem', { topMenuItemSelected: store.viewSettings.showBug }]" :aria-expanded="store.viewSettings.showBug" @click="toggleBug">
				<img :src="view.getImage('icon-stop')" alt="" />
				<span>{{ $t("topMenu.bug") }}</span>
			</button>

			<button type="button" v-if="personal.name" class="topMenuItem" :disabled="store.viewSettings.showLoader || store.viewSettings.performingRewind" :title="store.viewSettings.showLoader ? $t('topMenu.savingMove') : $t('topMenu.nextGame')" @click="nextGame">
				<img :src="view.getImage('icon-nextGame')" alt="" />
				<span>{{ $t("topMenu.next") }}</span>
			</button>

			<div class="menuDivider"></div>

			<a href="/NTR/help/" target="_blank">
				<span class="topMenuItem">
					<img :src="view.getImage('icon-rulebook')" alt="" />
					<span>{{ $t("topMenu.rules") }}</span>
				</span>
			</a>

			<button type="button" v-if="store.pov >= 0" :class="['topMenuItem', { hasNotes: store.notes.length > 0 }, { topMenuItemSelected: store.viewSettings.showNotes }]" :aria-expanded="store.viewSettings.showNotes" @click="toggleNotes">
				<img :src="view.getImage('icon-notebook')" alt="" />
				<span>{{ $t("topMenu.notes") }}</span>
			</button>

			<div class="menuDivider"></div>

			<button type="button" :class="['topMenuItem', { topMenuItemSelected: store.viewSettings.showHistory }]" :aria-expanded="store.viewSettings.showHistory" @click="toggleHistory">
				<img :src="view.getImage('icon-scroll')" alt="" />
				<span>{{ $t("topMenu.history") }}</span>
			</button>

			<button type="button" :class="['topMenuItem', { topMenuItemSelected: store.viewSettings.showReplay }]" :aria-expanded="store.viewSettings.showReplay" @click="toggleReplay">
				<img :src="view.getImage('icon-replay')" alt="" />
				<span>{{ $t("topMenu.replay") }}</span>
			</button>

			<div class="menuDivider"></div>

			<button type="button" v-if="store.pov >= 0 && !store.isGameOver" :class="['topMenuItem', { topMenuItemSelected: store.viewSettings.showRewindPanel }]" :aria-expanded="store.viewSettings.showRewindPanel" @click="loadRewind()">
				<img :src="view.getImage('icon-rewind')" alt="" />
				<span>{{ $t("topMenu.rewind") }}</span>
			</button>
		</div>

		<div id="topInfos">
			<span class="gameInfoSpan">
				<span>{{ store.gameName }}</span>
				<template v-if="store.isPregame">&nbsp;| {{ $t("phases.pregame") }}</template>
				<template v-else>&nbsp;| {{ view.turnLabel(store.turn) }} · {{ view.phaseLabel(store.phase) }}</template>
			</span>
			<div class="playerLineDiv">
				<span v-for="seat in turnOrder" :key="seat" class="turnOrderSpan"><span class="sideChip" :style="{ backgroundColor: sideColor(seat) }"></span><span class="turnOrderName">{{ store.players[seat].name }}</span></span>
			</div>
		</div>

		<div id="topRight">
			<div id="loggedInDiv" v-if="personal.name" @click="clickedLoggedInDiv()">
				<span class="viewerName"><span v-if="store.pov >= 0 && store.players[store.pov]" class="viewerChip" :style="{ backgroundColor: sideColor(store.pov) }"></span>{{ personal.name }}<template v-if="store.pov >= 0 && store.players[store.pov] && store.players[store.pov].name !== personal.name"> ({{ store.players[store.pov].name }})</template></span>
				<div id="WSstatus" :class="store.connected ? 'WSconnected' : 'WSdisconnected'"></div>
				<br alt="" />
				<template v-if="store.pov >= 0 && !store.practice && store.secondsToNextKickout > 0 && store.secondsToNextKickout <= 1200 && !store.isGameOver">
					<span id="kickoutTimerSpan" :class="{ kickoutTimerBlink: store.secondsToNextKickout < 60 }">{{ $t("topMenu.timeToNextKickout") }} <span id="kickoutTimerTimer">{{ getKickoutTimerText() }}</span></span>
				</template>
				<span v-else-if="!store.isGameOver && store.kickoutRequired > 0" class="kickoutTimerBlink">{{ $t("topMenu.kickoutImminent") }}</span>
			</div>
			<div id="zoomDiv" class="mapZoom">
				<button type="button" @click="controller.fitMap" :title="$t('topMenu.fitMapTitle')" :aria-label="$t('topMenu.fitMap')">{{ $t("topMenu.fitMap") }}</button>
				<button type="button" @click="controller.zoomMap(1.25)" :disabled="store.viewSettings.mapView.scale >= 8" :aria-label="$t('topMenu.zoomIn')">+</button>
				<button type="button" @click="controller.zoomMap(0.8)" :disabled="store.viewSettings.mapView.scale <= 1" :aria-label="$t('topMenu.zoomOut')">−</button>
			</div>
		</div>
	</div>
</template>

<style scoped>
.kickoutTimerBlink {
	animation: kickoutTimerBlink 1s step-end infinite;
}

@keyframes kickoutTimerBlink {
	0%, 100% { color: red; }
	50% { color: inherit; }
}

#WSstatus {
	border: 2px solid white;
	border-radius: 100%;
	width: 15px;
	height: 15px;
	display: inline-block;
	vertical-align: middle;
}
.WSconnecting { background-color: #ff9900; }
.WSconnected { background-color: green; }
.WSdisconnected { background-color: darkred; }

#top {
	background-color: #333;
	color: white;
	padding: 0px;
	width: 100%;
	height: 60px;
	top: 0px;
	z-index: 2;
	position: relative;
	display: flex;
	white-space: nowrap;
	box-sizing: border-box;
}
#menu { flex-shrink: 0; color: white; }
#menu a { color: white; }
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
.topMenuItem:disabled { opacity: .45; cursor: wait; }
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

#topRight { flex-shrink: 0; height: 100%; font-size: 16px; font-weight: 400; text-align: center; margin-right: 5px; }
#loggedInDiv { display: flex; flex-direction: column; align-items: flex-end; gap: 2px; }
.viewerName { display: inline-flex; align-items: center; gap: 4px; }
.viewerChip { width: 12px; height: 12px; border: 1px solid #fff; border-radius: 50%; display: inline-block; }
#zoomDiv { display: flex; justify-content: flex-end; gap: 4px; margin-top: 3px; }#zoomDiv button { min-height: 25px; font: inherit; font-size: 16px; font-weight: 400; cursor: pointer; }#zoomDiv button:disabled { opacity: .4; cursor: default; }
#topInfos { display: flex; flex-direction: column; justify-content: center; align-items: center; height: 100%; min-width: 0; flex: 1 1 auto; overflow: hidden; }
.menuDivider { display: inline-block; width: 5px; height: 50px; background-color: darkgray; margin: 0px 10px 0px 10px; }
.turnOrderSpan { display: inline-block; padding: 5px; max-width: 150px; overflow: hidden; text-overflow: ellipsis; }
.turnOrderName { margin-left: 4px; vertical-align: middle; }
.sideChip { display: inline-block; width: 16px; height: 16px; border: 1px solid black; vertical-align: middle; }
.gameInfoSpan { white-space: nowrap; max-width: 100%; overflow: hidden; text-overflow: ellipsis; }
.playerLineDiv { white-space: nowrap; max-width: 100%; overflow: hidden; text-overflow: ellipsis; }
</style>
