<script setup>
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from "vue"
import { useI18n } from "vue-i18n"
import * as model from "../js/DDLmodel.js"
import BugReportForm from "../../../../Lobby/static/Lobby/common/BugReportForm.vue"
import TurnNudge from "./utils/TurnNudge.vue"
import * as view from "../js/DDLview.js"
import * as rf from "../js/DDLreference.js"
import * as IO from "../backend/DDL_IO.js"
import * as controller from "../js/DDLcontroller.js"

import { useModelStore } from "../stores/DDLstore.js"
import { usePersonalStore } from "../stores/DDLpersonal.js"
import PlayerTable from "./PlayerTable.vue"
import ReferencePanel from "./ReferencePanel.vue"
const { t } = useI18n()
const store = useModelStore()
const personal = usePersonalStore()

const PANEL_FLAGS = ["showChat", "showBug", "showNotes", "showInfo", "showHistory", "showRewindPanel"]
const WELCOME_BOT = "WelcomeBot"

const chatMessage = ref("")
const sendingChat = ref(false)
const chatErrorText = ref("")
const rewindError = ref("")

const isPractice = computed(() => !!(personal.trainingGame || personal.trainingOwner === true))

const welcomeTimestamp = computed(() => {
	const created = Number(personal.gameCreationTimestamp)
	if (Number.isFinite(created) && created > 0) return created
	const oldest = store.chatData.length ? Number(store.chatData[store.chatData.length - 1]?.[1]) : 0
	if (Number.isFinite(oldest) && oldest > 0) return oldest
	return Math.floor(Date.now() / 1000)
})

const chatMessages = computed(() => {
	const messages = [...store.chatData]
	const hasWelcome = messages.some((message) => Array.isArray(message) && message[0] === WELCOME_BOT)
	if (!hasWelcome) {
		messages.push([WELCOME_BOT, welcomeTimestamp.value, t("topMenuViews.chat.welcomeBot")])
	}
	return messages
})

function closePanel(flag) {
	if (!flag) return
	store.viewSettings[flag] = false
	if (flag === "showHistory") store.clearHistoryHelpers?.()
}

let rewindOpener = null
watch(
	() => store.viewSettings.showRewindPanel,
	async (open) => {
		if (typeof document === "undefined") return
		if (open) {
			rewindOpener = document.activeElement instanceof HTMLElement ? document.activeElement : null
			await nextTick()
			document.getElementById("rewindPanel")?.focus?.({ preventScroll: true })
		} else {
			if (rewindOpener && document.contains(rewindOpener)) rewindOpener.focus?.()
			rewindOpener = null
		}
	}
)

function trapFocus(event) {
	if (event.key !== "Tab" || !event.currentTarget) return
	const nodes = [...event.currentTarget.querySelectorAll('button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')]
	if (!nodes.length) return
	const first = nodes[0]
	const last = nodes[nodes.length - 1]
	if (!nodes.includes(document.activeElement)) {
		event.preventDefault()
		first.focus()
		return
	}
	if (event.shiftKey && document.activeElement === first) {
		event.preventDefault()
		last.focus()
	} else if (!event.shiftKey && document.activeElement === last) {
		event.preventDefault()
		first.focus()
	}
}

function closeAllPanels() {
	for (const flag of PANEL_FLAGS) {
		if (store.viewSettings[flag]) {
			store.viewSettings[flag] = false
			if (flag === "showHistory") store.clearHistoryHelpers?.()
		}
	}
}

// One utility panel at a time, even when another component (for example the
// build reference link) opens one while a different panel is visible.
let lastOpenPanels = []
watch(
	() => PANEL_FLAGS.filter((flag) => store.viewSettings[flag]),
	(open, previous) => {
		if (open.length <= 1) {
			lastOpenPanels = [...open]
			return
		}
		const previousSet = new Set(previous || lastOpenPanels)
		const newlyOpened = open.filter((flag) => !previousSet.has(flag))
		const keep = newlyOpened.length === 1 ? newlyOpened[0] : open[open.length - 1]
		for (const flag of PANEL_FLAGS) {
			if (flag === keep || !store.viewSettings[flag]) continue
			store.viewSettings[flag] = false
			if (flag === "showHistory") store.clearHistoryHelpers?.()
		}
		lastOpenPanels = PANEL_FLAGS.filter((flag) => store.viewSettings[flag])
	},
	{ flush: "post" }
)

// Keep a single panel even when a parent mounts with several flags set.
{
	const openAtStart = PANEL_FLAGS.filter((flag) => store.viewSettings[flag])
	if (openAtStart.length > 1) {
		const keep = openAtStart[openAtStart.length - 1]
		for (const flag of PANEL_FLAGS) {
			if (flag === keep || !store.viewSettings[flag]) continue
			store.viewSettings[flag] = false
			if (flag === "showHistory") store.clearHistoryHelpers?.()
		}
	}
}

function hasOpenModal() {
	const settings = store.viewSettings
	return !!(settings.showAuction || settings.showTrade || settings.showDiscardCargo || settings.showDiscardEnergy || settings.showGearPicker)
}

function onGlobalKeydown(event) {
	if (event.key !== "Escape" || event.defaultPrevented || hasOpenModal()) return
	const open = PANEL_FLAGS.filter((flag) => store.viewSettings[flag])
	if (open.length) {
		event.preventDefault()
		closeAllPanels()
	}
}

onMounted(() => {
	if (typeof window !== "undefined") window.addEventListener("keydown", onGlobalKeydown)
})
onUnmounted(() => {
	if (typeof window !== "undefined") window.removeEventListener("keydown", onGlobalKeydown)
})

function toggleBug() {
	if (store.viewSettings.showNotes) closePanel("showNotes")
	const opening = !store.viewSettings.showBug
	if (opening) closeAllPanels()
	store.viewSettings.showBug = opening
}

function toggleNotes() {
	if (store.viewSettings.showBug) closePanel("showBug")
	const opening = !store.viewSettings.showNotes
	if (opening) closeAllPanels()
	store.viewSettings.showNotes = opening
}

function playerIndexByName(name) {
	return store.players.findIndex((player) => player.name === name || player.displayName === name)
}

function playerStyle(name) {
	const index = playerIndexByName(name)
	if (index < 0) return {}
	const player = store.players[index]
	return { backgroundColor: personal.getCorrectedColourHex(player.colour), color: player.colour === rf.YELLOW ? "black" : "white" }
}

function formatChatDate(time) {
	const seconds = Number(time)
	if (!Number.isFinite(seconds)) return ""
	return new Date(seconds * 1000).toLocaleString()
}

async function sendChatMessage() {
	const message = chatMessage.value.trim()
	if (message === "" || sendingChat.value) return
	sendingChat.value = true
	chatErrorText.value = ""
	const now = Math.round(new Date().getTime() / 1000)
	const last = store.chatData.length > 0 ? store.chatData[0][1] : (personal.gameCreationTimestamp ?? 0)
	const newEntry = [personal.name, Math.max(0, now - last), message]
	try {
		if (await IO.sendChatMessage(newEntry)) {
			if (chatMessage.value.trim() === message) chatMessage.value = ""
			personal.chatNotification = false
		} else {
			chatErrorText.value = t("errors.sendChat")
		}
	} catch (error) {
		console.error("Error sending chat:", error)
		chatErrorText.value = t("errors.sendChat")
	} finally {
		sendingChat.value = false
	}
}

function clearNotes() {
	personal.notes = ""
	IO.saveNotes()
}

async function loadRewind() {
	if (store.viewSettings.performingRewind) return
	store.viewSettings.showRewindPanel = false
	store.viewSettings.performingRewind = true
	rewindError.value = ""
	try {
		await IO.loadRewind()
	} catch (error) {
		console.error("Error rewinding:", error)
		rewindError.value = t("errors.rewind")
		store.gameMessages.errorText = t("errors.rewind")
		store.viewSettings.performingRewind = false
	}
}

function getStatsExcludeVotes(returnPlayers = false) {
	let votes = 0
	let players = t("common.none")
	for (const player in store.statsExcludeVotesData) {
		if (store.statsExcludeVotesData[player] === true) {
			votes += 1
			if (players === t("common.none")) players = String(player)
			else players += ", " + player
		}
	}
	return returnPlayers ? players : votes
}

function getDeleteVotes(returnPlayers = false) {
	let votes = 0
	let players = t("common.none")
	for (const player in store.deleteVotesData) {
		if (store.deleteVotesData[player] === true) {
			votes += 1
			if (players === t("common.none")) players = String(player)
			else players += ", " + player
		}
	}
	return returnPlayers ? players : votes
}

function localCastVote(topic) {
	IO.castVote(topic)
}
</script>

<template>
	<TurnNudge v-if="personal.gameID > 0 && personal.pov >= 0 && !isPractice && store.gameflow.phase !== rf.PHASE_GAME_OVER" :game-id="personal.gameID" :latest-update="personal.latestUpdate" />

	<!-- BUG REPORT -->
	<transition name="slideBug">
		<div id="bugReport" v-if="store.viewSettings.showBug" class="utilityPanel centred bugPanel" role="dialog" aria-modal="false" :aria-label="$t('topMenuViews.bug.title')" @keydown.esc.stop="closePanel('showBug')">
			<div class="panelHeader">
				<h2>{{ $t("topMenuViews.bug.title") }}</h2>
				<button type="button" class="panelClose" :aria-label="$t('common.close')" @click="closePanel('showBug')">×</button>
			</div>
			<BugReportForm game-code="DDL" :game-id="personal.gameID" :get-game-data="() => model.exportGameData()" @close="closePanel('showBug')" />
		</div>
	</transition>

	<!-- NOTES -->
	<div id="notesBox" v-if="store.viewSettings.showNotes" class="utilityPanel centred notesPanel" role="dialog" aria-modal="false" :aria-label="$t('topMenuViews.notes.title')" @keydown.esc.stop="closePanel('showNotes')">
		<div class="panelHeader">
			<h2>{{ $t("topMenuViews.notes.title") }}</h2>
			<button type="button" class="panelClose" :aria-label="$t('common.close')" @click="closePanel('showNotes')">×</button>
		</div>
		<p>{{ $t("topMenuViews.notes.private") }}</p>
		<div><textarea cols="120" rows="10" maxlength="5000" v-model="personal.notes" :aria-label="$t('topMenuViews.notes.title')"></textarea></div>
		<div class="panelButtons">
			<button type="button" class="actionsLineButton" @click="IO.saveNotes()">{{ $t("topMenuViews.notes.save") }}</button>
			<button type="button" class="actionsLineButton" @click="clearNotes">{{ $t("topMenuViews.notes.clear") }}</button>
			<button type="button" class="actionsLineButton" @click="closePanel('showNotes')">{{ $t("topMenuViews.notes.close") }}</button>
		</div>
	</div>

	<!-- CHAT -->
	<div id="wholeChat" v-if="store.viewSettings.showChat" class="utilityPanel side chatPanel" role="dialog" aria-modal="false" :aria-label="$t('topMenu.chat')" @keydown.esc.stop="closePanel('showChat')">
		<div class="panelHeader">
			<h2>{{ $t("topMenuViews.chat.title") }}</h2>
			<span class="chatUser">{{ personal.name }}</span>
			<button type="button" class="panelClose" :aria-label="$t('common.close')" @click="closePanel('showChat')">×</button>
		</div>
		<div id="chatBox">
			<form @submit.prevent="sendChatMessage">
				<p v-if="chatErrorText" class="chatErrorText" role="alert">{{ chatErrorText }}</p>
				<textarea rows="6" maxlength="2000" v-model="chatMessage" :aria-label="$t('topMenuViews.chat.title')"></textarea>
				<div><button type="submit" class="actionsLineButton" :disabled="sendingChat || !chatMessage.trim()">{{ sendingChat ? $t("nudge.sending") : $t("topMenuViews.chat.send") }}</button></div>
			</form>
		</div>
		<div id="messageList">
			<div class="chatentry" v-for="(message, index) in chatMessages" :key="index" :class="{ welcomeBot: message[0] === 'WelcomeBot' }">
				<div class="header">
					<span class="bold" :style="playerStyle(message[0])">{{ message[0] }}</span>
					<span v-if="playerIndexByName(message[0]) >= 0" class="chatMarker chatMarkerSwatch" :style="playerStyle(message[0])"></span>
					<time class="date">{{ formatChatDate(message[1]) }}</time>
				</div>
				<div class="messageBody">{{ message[2] }}</div>
			</div>
		</div>
	</div>

	<!-- REWIND PANEL -->
	<div id="rewindPanel" v-if="store.viewSettings.showRewindPanel" role="dialog" aria-modal="true" :aria-label="$t('topMenu.rewind')" tabindex="-1" @keydown="trapFocus" @keydown.esc.stop.prevent="closePanel('showRewindPanel')">
		<p>{{ $t("topMenuViews.rewind.intro") }}</p>
		<p>{{ $t("topMenuViews.rewind.courtesy") }}</p>
		<p class="rewindCaution">{{ $t("topMenuViews.rewind.hiddenInfo") }}</p>
		<p class="rewindWarning" v-html="$t('topMenuViews.rewind.warning')"></p>
		<button type="button" class="topMenuItem" :disabled="store.viewSettings.performingRewind" @click="loadRewind">
			<img :src="view.getImage('icon-rewind')" alt="" />
			<span>{{ $t("topMenu.rewind") }}</span>
		</button>
		<p v-if="rewindError" class="errorText" role="alert">{{ rewindError }}</p>
		<template v-if="!isPractice && personal.pov >= 0 && store.gameflow.phase !== rf.PHASE_GAME_OVER">
			<hr />
			<div class="voteBlock">
				<p>{{ $t("topMenuViews.rewind.statsIntro") }}</p>
				<p>{{ $t("topMenuViews.rewind.votesPlayers", { votes: getStatsExcludeVotes(false), players: getStatsExcludeVotes(true) }) }}</p>
				<button v-if="!personal.votedToExclude" type="button" class="actionsLineButton" @click="localCastVote(rf.STATS_EXCLUDE_VOTE_TOPIC)">{{ $t("topMenuViews.rewind.voteExclude") }}</button>
			</div>
			<div class="voteBlock">
				<p>{{ $t("topMenuViews.rewind.deleteIntro") }}</p>
				<p>{{ $t("topMenuViews.rewind.votesPlayers", { votes: getDeleteVotes(false), players: getDeleteVotes(true) }) }}</p>
				<button v-if="!personal.votedToDelete" type="button" class="actionsLineButton" @click="localCastVote(rf.DELETE_VOTE_TOPIC)">{{ $t("topMenuViews.rewind.voteDelete") }}</button>
			</div>
		</template>
	</div>

	<!-- Info / player aid -->
	<div id="info" v-if="store.viewSettings.showInfo" class="utilityPanel centred infoPanel" role="dialog" aria-modal="false" :aria-label="$t('topMenu.info')" @keydown.esc.stop="closePanel('showInfo')">
		<div class="panelHeader">
			<h2>{{ $t("topMenu.info") }}</h2>
			<button type="button" class="panelClose" :aria-label="$t('common.close')" @click="closePanel('showInfo')">×</button>
		</div>
		<PlayerTable :minimiseInfoForMainScreen="false" />
		<p><b>{{ $t("topMenuViews.info.gameName") }}</b> {{ store.gameName }}</p>
		<p>{{ $t("topMenuViews.info.description") }}</p>
		<ReferencePanel />
		<h3>{{ $t("topMenuViews.info.playerAid") }}</h3>
		<img :src="view.playerAidImage()" :alt="$t('topMenuViews.info.aidAlt')" class="playerAidImage" />
		<p><a href="/DDL/help/" target="_blank" rel="noopener">{{ $t("topMenuViews.info.rulesHelp") }}</a></p>
		<button v-if="rf.SUPER_USERS.includes(personal.name) && store.gameflow.phase !== rf.PHASE_GAME_OVER" type="button" class="actionsLineButton" @click="controller.gameOverNow">{{ $t("topMenuViews.info.endNow") }}</button>
	</div>
</template>

<style scoped>
.actionsLineButton { margin: 4px; width: fit-content; border: 2px solid green; border-radius: 5px; font-weight: bolder; padding: 4px 10px; cursor: pointer; background: #f7fff7; }
.actionsLineButton:hover:enabled { background-color: lightgrey; }
.actionsLineButton:disabled { opacity: 0.6; cursor: default; }
.errorText { width: 100%; font-weight: bolder; text-align: center; background-color: lightgoldenrodyellow; color: darkred; padding: 4px; box-sizing: border-box; }

.utilityPanel {
	position: fixed;
	top: var(--game-panel-top, 60px);
	z-index: 4000;
	box-sizing: border-box;
	max-height: calc(100vh - var(--game-panel-top, 60px));
	max-height: calc(100dvh - var(--game-panel-top, 60px));
	overflow-y: auto;
	border: 2px solid #333;
	background: #d4eafd;
	color: #172f42;
	padding: 0 10px 10px;
	text-align: center;
}
.utilityPanel.side { left: 2px; width: min(450px, calc(100vw - 4px)); }
.utilityPanel.centred { left: 50%; transform: translateX(-50%); width: min(900px, calc(100vw - 4px)); background: #e6f2fd; }
.utilityPanel.infoPanel { width: min(1000px, calc(100vw - 4px)); }
.utilityPanel.bugPanel { padding-bottom: 12px; }
.utilityPanel.bugPanel :deep(.reportForm > h2:first-child) { display: none; }
.panelHeader {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 10px;
	position: sticky;
	top: 0;
	z-index: 1;
	padding: 4px 6px;
	margin: 0 -10px 6px;
	background: #eef6fd;
	border-bottom: 1px solid #8bb8d8;
	text-align: left;
}
.panelHeader h2 { margin: 6px 0; font-size: 19px; }
.panelClose {
	border: 0;
	background: transparent;
	color: #172f42;
	font-size: 26px;
	line-height: 1;
	cursor: pointer;
	padding: 2px 6px;
	border-radius: 4px;
}
.panelClose:hover { background: #d4eafd; }
.panelClose:focus-visible { outline: 2px solid #177daf; outline-offset: 1px; }
.panelButtons { display: flex; flex-wrap: wrap; justify-content: center; gap: 4px; }

/* Chat */
#wholeChat { background-color: #d4eafd; }
.chatUser { font-size: 13px; font-weight: bold; opacity: 0.75; margin-left: auto; max-width: 140px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#chatBox { text-align: center; padding-top: 6px; }
#chatBox form { margin: 0; }
#chatBox textarea { width: 92%; max-width: 100%; resize: vertical; font: inherit; box-sizing: border-box; }
.chatErrorText { color: darkred; font-weight: bold; margin: 4px; }
.chatentry { margin: 5px 0; border: #000 1px solid; text-align: left; padding: 5px; background-color: #eef7ff; }
.chatentry .header { display: flex; align-items: center; gap: 4px; margin-bottom: 7px; border-bottom: #000 1px solid; }
.chatentry .header .date { margin-left: auto; font-size: 0.7em; font-style: italic; }
.chatentry .header .bold { font-weight: bold; line-height: 1.2; padding: 0 4px; }
.chatentry .messageBody { overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere; text-align: left; }
.chatentry.welcomeBot { background: #fffbe8; border-color: #7a5b19; }
.chatentry.welcomeBot .bold { background: #7a5b19; color: #fff; }
.chatMarker { display: inline-block; width: 18px; height: 18px; object-fit: contain; vertical-align: middle; margin-left: 4px; }
.chatMarkerSwatch { width: 13px; height: 13px; border: 1px solid #333; }

/* Rewind */
#rewindPanel {
	position: fixed;
	background-color: black;
	border: 1px solid white;
	padding: 5px;
	width: 400px;
	max-width: calc(100vw - 4px);
	max-height: calc(100vh - var(--game-panel-top, 60px));
	overflow-y: auto;
	top: var(--game-panel-top, 60px);
	left: 440px;
	font-size: 18px;
	z-index: 10000;
	color: white;
	box-sizing: border-box;
	text-align: left;
}
#rewindPanel:focus-visible { outline: 2px solid lightblue; outline-offset: -2px; }
#rewindPanel p { margin: 4px 0; }
#rewindPanel hr { border: 0; border-top: 1px solid #888; margin: 8px 0; }
.rewindCaution { background-color: lightgoldenrodyellow; color: darkred; }
.rewindWarning { color: #ffb3b3; font-weight: bold; }
#rewindPanel .topMenuItem {
	display: inline-block;
	width: 62px;
	height: 55px;
	border: 0;
	border-radius: 5px;
	background: transparent;
	color: inherit;
	font: inherit;
	padding: 0;
	margin-left: 0;
	cursor: pointer;
	text-align: center;
}
#rewindPanel .topMenuItem:hover { color: lightblue; }
#rewindPanel .topMenuItem:hover img { filter: brightness(0) saturate(100%) invert(100%) sepia(17%) saturate(6440%) hue-rotate(174deg) brightness(98%) contrast(102%); }
#rewindPanel .topMenuItem:focus-visible { outline: 2px solid lightblue; outline-offset: 1px; }
#rewindPanel .topMenuItem:disabled { opacity: 0.5; cursor: default; }
#rewindPanel .topMenuItem img { width: 38px; height: 38px; }
#rewindPanel .topMenuItem span { display: block; font-size: 14px; font-weight: bold; }
#rewindPanel .actionsLineButton { color: #1b1b1b; background: #f7fff7; }
.voteBlock { margin: 8px 0; font-size: 14px; }
.voteBlock p { margin: 4px 0; }

/* Notes / Info */
#notesBox textarea { width: 92%; max-width: 100%; resize: vertical; font: inherit; box-sizing: border-box; }
.playerAidImage { width: 100%; max-width: 700px; border: 1px solid #333; height: auto; }

.slideBug-enter-active,
.slideBug-leave-active {
	transition: all 0.2s ease-in-out, opacity 0.2s ease-in-out;
	overflow: hidden;
	max-height: 2000px;
}
.slideBug-enter-from,
.slideBug-leave-to { opacity: 0; max-height: 0; }
@media (prefers-reduced-motion: reduce) {
	.slideBug-enter-active, .slideBug-leave-active { transition: none; }
}
</style>
