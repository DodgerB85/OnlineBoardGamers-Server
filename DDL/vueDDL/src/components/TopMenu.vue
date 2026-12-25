<script setup>
import { computed, watch } from "vue"
import { useI18n } from "vue-i18n"
import * as rf from "../js/DDLreference"
import * as view from "../js/DDLview"
import * as IO from "../backend/DDL_IO"
import * as replay from "../js/DDLreplay.js"

import { useModelStore } from "../stores/DDLstore.js"
import { usePersonalStore } from "../stores/DDLpersonal.js"
const { t } = useI18n()
const store = useModelStore()
const personal = usePersonalStore()

const MIN_ZOOM = 40
const MAX_ZOOM = 220
const PANEL_FLAGS = ["showChat", "showBug", "showNotes", "showInfo", "showHistory", "showRewindPanel"]

const isLoggedIn = computed(() => {
	const initName = typeof window !== "undefined" ? window.initData?.name : ""
	if (typeof initName === "string" && initName.length > 0) return true
	return !!(personal.name && personal.name !== "NAME")
})

const isPracticeGame = computed(() => !!(personal.trainingGame || personal.trainingOwner === true))
const isSuperUser = computed(() => rf.SUPER_USERS.includes(personal.name))
const isGameActive = computed(() => !personal.finishedGame && store.gameflow.phase !== rf.PHASE_GAME_OVER)

const nextUrl = computed(() => (typeof window !== "undefined" ? window.initData?.nextURL || "" : ""))

const viewerName = computed(() => {
	if (personal.name && personal.name !== "NAME") return personal.name
	const initName = typeof window !== "undefined" ? window.initData?.name : ""
	return initName || personal.name
})

const viewerAlias = computed(() => {
	if (!isLoggedIn.value || personal.pov < 0) return ""
	const seat = store.players[personal.pov]
	const name = seat?.name
	return name && name !== viewerName.value ? name : ""
})

const viewerLabel = computed(() => {
	if (!isLoggedIn.value) return t("topMenu.spectator")
	return viewerAlias.value ? `${viewerName.value} (${viewerAlias.value})` : viewerName.value
})

const showWsDot = computed(() => isLoggedIn.value && !isPracticeGame.value)
const wsStatusLabel = computed(() => {
	if (personal.WSstatus === "WSconnected" || personal.WSstatus === "online") return t("topMenu.connected")
	if (personal.WSstatus === "WSdisconnected" || personal.WSstatus === "offline") return t("topMenu.disconnected")
	return t("topMenu.connecting")
})

const canRewind = computed(() => {
	if (!isGameActive.value) return false
	return personal.pov >= 0 || isPracticeGame.value || isSuperUser.value
})

const hasNotes = computed(() => !!(personal.notes && String(personal.notes).trim()))
const hasChat = computed(() => !!personal.chatNotification)

const flexiSeconds = computed(() => {
	if (typeof view.getFlexiSecondsToNextKickout === "function") {
		const value = Number(view.getFlexiSecondsToNextKickout())
		if (Number.isFinite(value)) return value
	}
	if (typeof personal.flexiSecondsToNextKickout === "number") return personal.flexiSecondsToNextKickout
	const seconds = Number(personal.secondsToNextKickout)
	return Number.isFinite(seconds) ? seconds : 0
})

const flexiTimerText = computed(() => {
	const fromView = typeof view.getFlexiKickoutTimerText === "function" ? view.getFlexiKickoutTimerText() : ""
	if (fromView) return fromView
	const seconds = Math.max(0, Math.floor(Number(flexiSeconds.value) || 0))
	const hours = String(Math.floor(seconds / 3600))
	const minutes = String(Math.floor((seconds % 3600) / 60)).padStart(2, "0")
	const secs = String(seconds % 60).padStart(2, "0")
	return `${hours}:${minutes}:${secs}`
})

const showFlexiTimer = computed(() => isGameActive.value && !isPracticeGame.value && personal.kickoutRequired > 0)
const showRegularKickoutTimer = computed(() => {
	const seconds = Number(personal.secondsToNextKickout)
	return isGameActive.value && !isPracticeGame.value && !(personal.kickoutRequired > 0) && Number.isFinite(seconds) && seconds <= 1200
})

function doZoom(step) {
	store.viewSettings.zoomPct = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, store.viewSettings.zoomPct + step))
}

function wholeMapZoom() {
	store.viewSettings.zoomFitToken += 1
}

function clearPanels() {
	store.gameMessages.successText = ""
	store.gameMessages.errorText = ""
}

function closeOtherPanels(keep = null) {
	for (const flag of PANEL_FLAGS) {
		if (flag === keep) continue
		if (store.viewSettings[flag]) {
			store.viewSettings[flag] = false
			if (flag === "showHistory") store.clearHistoryHelpers?.()
		}
	}
}

function togglePanel(flag) {
	const opening = !store.viewSettings[flag]
	if (opening) closeOtherPanels(flag)
	store.viewSettings[flag] = opening
	if (flag === "showHistory" && !opening) store.clearHistoryHelpers?.()
	return opening
}

function toggleBug() {
	if (!store.viewSettings.showBug) clearPanels()
	togglePanel("showBug")
}

function toggleNotes() {
	togglePanel("showNotes")
}

function toggleChat() {
	const opening = !store.viewSettings.showChat
	if (opening) closeOtherPanels("showChat")
	store.viewSettings.showChat = opening
	if (opening) personal.chatNotification = false
}

function toggleInfo() {
	togglePanel("showInfo")
}

function toggleHistory() {
	togglePanel("showHistory")
}

function toggleReplay() {
	if (store.viewSettings.showReplay) replay.exitReplay()
	else {
		closeOtherPanels()
		store.viewSettings.showReplay = true
	}
}

function nextGame(event) {
	if (!nextUrl.value || personal.haltPlay) {
		event?.preventDefault?.()
		return
	}
	// Let the anchor navigate normally; this keeps the link keyboard and
	// middle-click friendly while still honouring haltPlay.
}

function toggleRewind() {
	if (store.viewSettings.performingRewind) return
	if (isPracticeGame.value) {
		closeOtherPanels()
		store.viewSettings.showRewindPanel = false
		store.viewSettings.performingRewind = true
		Promise.resolve(IO.loadRewind()).catch(() => {
			store.viewSettings.performingRewind = false
			store.gameMessages.errorText = t("errors.rewind")
		})
		return
	}
	togglePanel("showRewindPanel")
}

function clickedLoggedInDiv() {
	if (!isSuperUser.value || !store.players.length) return
	personal.pov = personal.pov < 0 ? 0 : (personal.pov + 1) % store.players.length
	store.gameName = `${personal.pov}  :  ${store.players[personal.pov]?.name ?? ""}`
}

function getKickoutTimerText() {
	const seconds = Math.max(0, Number(personal.secondsToNextKickout) || 0)
	const minsToGo = String(Math.floor(seconds / 60))
	const secsToGo = String(Math.floor(seconds % 60)).padStart(2, "0")
	return " " + minsToGo + " : " + secsToGo
}

let lastChatLength = store.chatData.length
watch(
	() => store.chatData.length,
	(length) => {
		if (length > lastChatLength && !store.viewSettings.showChat) personal.chatNotification = true
		lastChatLength = length
	}
)
</script>

<template>
	<div id="top">
		<div id="menu">
			<a href="/" class="topMenuItem">
				<img :src="view.getImage('icon-house')" alt="" />
				<span>{{ $t("topMenu.home") }}</span>
			</a>

			<button type="button" v-if="isLoggedIn" :class="['topMenuItem', { topMenuItemSelected: store.viewSettings.showChat, hasChat }]" :aria-expanded="store.viewSettings.showChat" aria-controls="wholeChat" @click="toggleChat">
				<img :src="view.getImage('icon-chat')" alt="" />
				<span>{{ $t("topMenu.chat") }}</span>
			</button>

			<button type="button" v-if="personal.pov >= 0" :class="['topMenuItem', { topMenuItemSelected: store.viewSettings.showBug }]" :aria-expanded="store.viewSettings.showBug" aria-controls="bugReport" @click="toggleBug">
				<img :src="view.getImage('icon-stop')" alt="" />
				<span>{{ $t("topMenu.bug") }}</span>
			</button>

			<a v-if="isLoggedIn" :href="nextUrl || '#'" :class="['topMenuItem', { topMenuItemDisabled: personal.haltPlay || !nextUrl }]" :aria-disabled="personal.haltPlay || !nextUrl ? 'true' : undefined" :tabindex="personal.haltPlay || !nextUrl ? -1 : undefined" @click="nextGame">
				<img :src="view.getImage('icon-nextGame')" alt="" />
				<span>{{ $t("topMenu.next") }}</span>
			</a>

			<div class="menuDivider" aria-hidden="true"></div>

			<a href="/DDL/help/" target="_blank" rel="noopener" class="topMenuItem">
				<img :src="view.getImage('icon-rulebook')" alt="" />
				<span>{{ $t("topMenu.rules") }}</span>
			</a>

			<button type="button" v-if="personal.pov >= 0 || isPracticeGame" :class="['topMenuItem', { topMenuItemSelected: store.viewSettings.showNotes, hasNotes }]" :aria-expanded="store.viewSettings.showNotes" aria-controls="notesBox" @click="toggleNotes">
				<img :src="view.getImage('icon-notebook')" alt="" />
				<span>{{ $t("topMenu.notes") }}</span>
			</button>

			<button type="button" :class="['topMenuItem', { topMenuItemSelected: store.viewSettings.showInfo }]" :aria-expanded="store.viewSettings.showInfo" aria-controls="info" @click="toggleInfo">
				<img :src="view.getImage('icon-info')" alt="" />
				<span>{{ $t("topMenu.info") }}</span>
			</button>

			<div class="menuDivider" aria-hidden="true"></div>

			<button type="button" :class="['topMenuItem', { topMenuItemSelected: store.viewSettings.showHistory }]" :aria-expanded="store.viewSettings.showHistory" aria-controls="history" @click="toggleHistory">
				<img :src="view.getImage('icon-scroll')" alt="" />
				<span>{{ $t("topMenu.history") }}</span>
			</button>

			<button type="button" :class="['topMenuItem', { topMenuItemSelected: store.viewSettings.showReplay }]" :aria-expanded="store.viewSettings.showReplay" @click="toggleReplay">
				<img :src="view.getImage('icon-replay')" alt="" />
				<span>{{ $t("topMenu.replay") }}</span>
			</button>

			<div class="menuDivider" aria-hidden="true"></div>

			<button type="button" v-if="canRewind" :class="['topMenuItem', { topMenuItemSelected: !isPracticeGame && store.viewSettings.showRewindPanel }]" :aria-expanded="isPracticeGame ? undefined : store.viewSettings.showRewindPanel" :disabled="isPracticeGame && store.viewSettings.performingRewind" aria-controls="rewindPanel" @click="toggleRewind">
				<img :src="view.getImage('icon-rewind')" alt="" />
				<span>{{ $t("topMenu.rewind") }}</span>
			</button>
		</div>

		<div id="topInfos">
			<span class="gameInfoSpan">
				<span class="gameName" :title="store.gameName">{{ store.gameName }}</span>
				| {{ $t("topMenu.turn") }}: {{ store.gameflow.turn }} - {{ view.phaseStr(store.gameflow.phase) }}
			</span>
			<div class="playerLineDiv">
				<template v-for="(playerIndex, idx) in store.gameflow.turnOrder" :key="idx">
					<span v-if="playerIndex !== -1 && store.players[playerIndex]" class="turnOrderSpan">
						<span class="turnOrderChip" :style="{ backgroundColor: personal.getCorrectedColourHex(store.players[playerIndex].colour) }"></span>
						<span class="turnOrderName">{{ store.players[playerIndex].displayName }}</span>
					</span>
				</template>
			</div>
		</div>

		<div id="topRight">
			<div id="loggedInDiv" v-if="isLoggedIn" :class="{ superuserView: isSuperUser }" @click="clickedLoggedInDiv()">
				<span class="viewerName" :title="viewerLabel">{{ viewerLabel }}</span>
				<div id="WSstatus" v-if="showWsDot" :class="personal.WSstatus" role="img" :aria-label="wsStatusLabel"></div>
				<br />
				<template v-if="isGameActive && !isPracticeGame">
					<span v-if="showFlexiTimer" id="kickoutTimerSpan" class="flexiKickoutTimerSpan" :class="{ kickoutTimerBlink: Number(flexiSeconds) < 60 }" :title="$t('topMenu.remainingFlexiTime')">{{ flexiTimerText }}</span>
					<span v-else-if="showRegularKickoutTimer" id="kickoutTimerSpan" :title="$t('topMenu.timeToNextKickout')"><span class="kickoutTimerLabel">{{ $t("topMenu.timeToNextKickout") }}</span> <span id="kickoutTimerTimer" :class="{ kickoutTimerBlink: Number(personal.secondsToNextKickout) < 60 }">{{ getKickoutTimerText() }}</span></span>
				</template>
			</div>
			<div id="loggedInDiv" v-else class="spectatorView">
				<span>{{ $t("topMenu.spectator") }}</span>
			</div>

			<div id="zoomDiv">
				<button type="button" class="tableZoomButton" :title="$t('topMenu.map')" @click="wholeMapZoom">{{ $t("topMenu.map") }}</button>
				<button type="button" class="zoomButton" :title="$t('topMenu.zoomIn')" :aria-label="$t('topMenu.zoomIn')" @click="doZoom(15)">+</button>
				<button type="button" class="zoomButton" :title="$t('topMenu.zoomOut')" :aria-label="$t('topMenu.zoomOut')" @click="doZoom(-15)">−</button>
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
	background-color: #ff9900;
}
.WSconnecting { background-color: #ff9900; }
.WSconnected, .online { background-color: green; }
.WSdisconnected, .offline { background-color: darkred; }

#zoomDiv {
	display: flex;
	justify-content: center;
	gap: 3px;
	margin-top: 2px;
}
.zoomButton,
.tableZoomButton {
	min-width: 22px;
	font-weight: bolder;
	font-size: 14px;
	cursor: pointer;
}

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
#menu { flex-shrink: 0; color: white; display: flex; align-items: flex-start; }
#menu a { color: white; text-decoration: none; }
#menu a:hover, #menu a:focus-visible { color: lightblue; text-decoration: none; }

.topMenuItem {
	display: inline-flex;
	flex-direction: column;
	align-items: center;
	justify-content: center;
	width: 62px;
	height: 55px;
	border-radius: 5px;
	cursor: pointer;
	text-align: center;
	background: transparent;
	border: 0;
	padding: 0;
	color: white;
	font-family: inherit;
	font-size: inherit;
	text-decoration: none;
	box-sizing: border-box;
	vertical-align: top;
	position: relative;
}
.topMenuItem:focus-visible {
	outline: 2px solid lightblue;
	outline-offset: -2px;
}
.topMenuItem:disabled,
.topMenuItemDisabled {
	opacity: 0.45;
	cursor: default;
	pointer-events: none;
}
.topMenuItem:disabled:hover,
.topMenuItemDisabled:hover { color: white; }
.topMenuItem:disabled:hover img,
.topMenuItemDisabled:hover img { filter: none; }
.topMenuItem:hover,
.topMenuItem:hover span,
.topMenuItemSelected { color: lightblue; }
.topMenuItem:hover img,
.topMenuItemSelected img {
	filter: brightness(0) saturate(100%) invert(100%) sepia(17%) saturate(6440%) hue-rotate(174deg) brightness(98%) contrast(102%);
}
.topMenuItem img { width: 38px; height: 38px; }
.topMenuItem span { font-size: 14px; font-weight: bold; display: block; }
.hasChat::after {
	content: "";
	position: absolute;
	top: 5px;
	right: 7px;
	width: 9px;
	height: 9px;
	border-radius: 50%;
	background: #ffb000;
	border: 1px solid #fff;
	box-sizing: border-box;
}
.hasNotes img {
	filter: brightness(0) saturate(100%) invert(75%) sepia(78%) saturate(1050%) hue-rotate(359deg) brightness(102%) contrast(104%);
}
.hasNotes:hover img {
	filter: brightness(0) saturate(100%) invert(100%) sepia(17%) saturate(6440%) hue-rotate(174deg) brightness(98%) contrast(102%);
}

#topRight { flex-shrink: 0; height: 100%; font-size: 14px; text-align: center; margin-right: 5px; }
#loggedInDiv { cursor: default; }
#loggedInDiv.superuserView { cursor: pointer; }
.viewerName { display: inline-block; vertical-align: middle; max-width: 180px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; margin-right: 4px; }
#topInfos { display: flex; flex-direction: column; justify-content: center; align-items: center; height: 100%; min-width: 0; flex: 1 1 auto; overflow: hidden; }
.menuDivider { display: inline-block; width: 5px; height: 50px; background-color: darkgray; margin: 0px 10px 0px 10px; flex: 0 0 auto; }
.turnOrderSpan { display: inline-flex; align-items: center; gap: 4px; padding: 5px; max-width: 150px; }
.turnOrderChip { width: 11px; height: 11px; border-radius: 50%; border: 1px solid #000; display: inline-block; flex: 0 0 auto; }
.turnOrderName { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.gameInfoSpan { white-space: nowrap; max-width: 100%; overflow: hidden; text-overflow: ellipsis; display: block; }
.playerLineDiv { white-space: nowrap; max-width: 100%; overflow: hidden; text-overflow: ellipsis; }
.spectatorView { opacity: 0.85; }
@media (prefers-reduced-motion: reduce) {
	.kickoutTimerBlink { animation: none; color: red; }
}
</style>
