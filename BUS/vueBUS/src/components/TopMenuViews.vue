<script setup>
import * as rf from "../js/BUSreference.js"
import * as funcs from "../js/BUSfuncs.js"
import * as IO from "../backend/BUS_IO"
import * as view from "../js/BUSview.js"

import HistoryEntry from "./HistoryEntry.vue"

import { useModelStore } from "../stores/BUSstore.js"
const store = useModelStore()

import { usePersonalStore } from "../stores/BUSpersonal.js"
const personal = usePersonalStore()

import i18n from "../i18n"

import { onMounted, onUnmounted, ref } from "vue"

const chatMessage = ref("")
const sendingChat = ref(false)
const chatErrorText = ref("")

function toggleBug() {
	store.topMenuViews.showNotes = false
	store.topMenuViews.showBug = !store.topMenuViews.showBug
}

async function submitBug() {
	let bugContent = document.getElementById("bugContent").value
	if (bugContent.length === 0) {
		store.gameMessages.errorText = i18n.global.t("topMenuViews.bugErrorRequired")
		return
	}

	store.topMenuViews.showLoader = true
	var csrftoken = funcs.getCookie("csrftoken")

	try {
		const response = await fetch("/BUS/bugEntry/", {
			method: "POST",
			body: JSON.stringify({
				gameID: personal.gameID,
				action: "bugentry",
				description: bugContent,
				gameData: funcs.exportBUSmodel(false),
			}),
			headers: { "X-CSRFToken": csrftoken },
		})
		if (!response.ok) {
			throw new Error("Network response was not ok")
		}
		const data = await response.json()
		if (data.bugEntrySuccess) store.gameMessages.successText = i18n.global.t("io.bugReportSubmitted")
		else store.gameMessages.errorText = i18n.global.t("io.webmasterProblem")
	} catch (error) {
		console.error("Error fetching data:", error)
		store.gameMessages.errorText = i18n.global.t("io.webmasterProblem")
	}

	store.topMenuViews.showLoader = false
	store.topMenuViews.showBug = false
}

function toggleNotes() {
	store.topMenuViews.showBug = false
	store.topMenuViews.showNotes = !store.topMenuViews.showNotes
}
function parseMessage(message) {
	message = message.replace(/SNLB/g, "\n")
	return message
}

function playerIndexByName(name) {
	return store.players.findIndex((player) => player.name === name || player.displayName === name)
}

function playerNameClass(name) {
	const index = playerIndexByName(name)
	return index < 0 ? "bold" : "mainEntryPlayer mainEntryPlayer" + personal.getCorrectedColour(store.players[index].colour)
}

function playerMarkerSrc(name) {
	const index = playerIndexByName(name)
	return index < 0 ? "" : view.getImage("bus" + personal.getCorrectedColour(store.players[index].colour))
}

function updateHistoryHeight() {
	const el = document.getElementById("history")
	if (!el) return
	const cs = getComputedStyle(el)
	const footerTop = document.getElementById("footer").getBoundingClientRect().top
	const historyTop = el.getBoundingClientRect().top + parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom) + parseFloat(cs.borderTopWidth) + parseFloat(cs.borderBottomWidth)
	el.style["max-height"] = String(Math.max(0, parseInt(footerTop - historyTop))) + "px"
}

function findReplayPosition() {
	document.getElementById("history")?.querySelector(".replayCurrent .log")?.scrollIntoView({ block: "center" })
}

function historyToggle() {
	setTimeout(function () {
		const mainDiv = document.getElementById("historyMainDiv")
		if (mainDiv.classList.contains("reverseHistory")) mainDiv.classList.remove("reverseHistory")
		else mainDiv.classList.add("reverseHistory")
		updateHistoryHeight()
	}, 400)
}

function resizeHistory() {
	if (store.topMenuViews.showHistory) updateHistoryHeight()
}

onMounted(() => window.addEventListener("resize", resizeHistory))
onUnmounted(() => window.removeEventListener("resize", resizeHistory))

async function sendChatMessage() {
	const message = chatMessage.value.trim()
	if (message === "" || sendingChat.value) return
	sendingChat.value = true
	chatErrorText.value = ""
	let newEntry = [personal.name, Math.round(new Date().getTime() / 1000 - personal.gameCreationTimestamp), message]
	try {
		if (await IO.sendChatMessage([...newEntry])) {
			if (chatMessage.value.trim() === message) chatMessage.value = ""
		} else {
			chatErrorText.value = i18n.global.t("io.chatError")
		}
	} catch (error) {
		console.error("Error sending chat:", error)
		chatErrorText.value = i18n.global.t("io.chatError")
	} finally {
		sendingChat.value = false
	}
}
function clearNotes() {
	personal.notes = ""
	IO.saveNotes()
}

function loadRewind() {
	if (store.performingRewind) return
	store.performingRewind = true
	setTimeout(function () {
		store.topMenuViews.showRewindPanel = false
		IO.loadRewind()
	}, 500)
}

function getRewindPanelLeft() {
	return document.getElementById("menuButtonRewindPos").getBoundingClientRect().left + document.getElementById("menuButtonRewindPos").getBoundingClientRect().width / 2 - 200
}

function getStatsExcludeVotes(returnPlayers = false) {
	let votes = 0
	let players = i18n.global.t("topMenuViews.none")

	for (const player in store.statsExcludeVotesData) {
		// Use const or let for player
		if (store.statsExcludeVotesData[player] === true) {
			votes += 1
			if (players === i18n.global.t("topMenuViews.none")) players = String(player)
			else players += ", " + player
		}
	}
	if (returnPlayers) return players
	return votes
}

function getDeleteVotes(returnPlayers = false) {
	let votes = 0
	let players = i18n.global.t("topMenuViews.none")

	for (const player in store.deleteVotesData) {
		// Use const or let for player
		if (store.deleteVotesData[player] === true) {
			votes += 1
			if (players === i18n.global.t("topMenuViews.none")) players = String(player)
			else players += ", " + player
		}
	}
	if (returnPlayers) return players
	return votes
}

function localCastVote(topic) {
	IO.castVote(topic)
}

</script>

<template>
	<!-- BUG REPORT -->
	<div id="bugReport" v-if="store.topMenuViews.showBug">
		<h2>{{ $t('topMenuViews.bugReportTitle') }}</h2>
		<p>
			{{ $t('topMenuViews.bugIntro') }}
			<br />
			{{ $t('topMenuViews.bugData') }}
			<br />
			{{ $t('topMenuViews.discordInvite') }}
			<a href="https://discord.gg/hCU7Fr77yV" class="linkOther" target="_blank">{{ $t('topMenuViews.here') }}</a>
			{{ $t('topMenuViews.toJoin') }}
		</p>

		<div><textarea cols="150" rows="10" name="bugContent" id="bugContent"></textarea></div>
		<div>
			<button class="actionsLineButton" id="submitBug" @click="submitBug()">{{ $t('topMenuViews.submit') }}</button>
			&nbsp;&nbsp;&nbsp;&nbsp;
			<button class="actionsLineButton" id="resetBug" @click="toggleBug()">{{ $t('topMenuViews.cancel') }}</button>
		</div>
	</div>

	<!-- NOTES -->
	<div id="notesBox" v-if="store.topMenuViews.showNotes">
		<h2>{{ $t('topMenuViews.notesTitle') }}</h2>
		<p>{{ $t('topMenuViews.notesPrivate') }}</p>
		<div><textarea cols="120" rows="10" id="notes" v-model="personal.notes" maxlength="5000"></textarea></div>
		<div>
			<button class="actionsLineButton" id="submitNotes" @click="IO.saveNotes()">{{ $t('topMenuViews.save') }}</button>
			<button class="actionsLineButton" id="clearNotes" @click="clearNotes()">{{ $t('topMenuViews.clear') }}</button>
			<button class="actionsLineButton" id="closeNotes" @click="toggleNotes">{{ $t('topMenuViews.close') }}</button>
		</div>
	</div>

	<!-- CHAT -->
	<transition name="fade">
		<div id="wholeChat" v-if="store.topMenuViews.showChat">
			<div class="chatUser">{{ personal.name }}</div>
			<div id="chatBox">
				<h2>{{ $t('topMenuViews.chatTitle') }}</h2>
				<p v-if="chatErrorText" class="chatErrorText" role="alert">{{ chatErrorText }}</p>
				<div><textarea rows="6" name="chatMessage" id="chatMessage" v-model="chatMessage"></textarea></div>
				<div><button class="actionsLineButton" :disabled="sendingChat || !chatMessage.trim()" @click="sendChatMessage">{{ sendingChat ? $t('turnNudge.sending') : $t('topMenuViews.send') }}</button></div>
			</div>
			<div id="messageList">
				<div class="chatentry" v-for="(message, index) in store.chatData" v-bind:key="index">
					<div class="header">
						<span :class="playerNameClass(message[0])">{{ message[0] }}</span>
						<img v-if="playerIndexByName(message[0]) >= 0" class="chatMarker" :src="playerMarkerSrc(message[0])" :alt="message[0]" />
						<span class="date">
							{{ funcs.timestampToString((personal.gameCreationTimestamp + message[1]) * 1000) }}
						</span>
					</div>
					<div class="messageBody">{{ parseMessage(message[2]) }}</div>
				</div>
			</div>
		</div>
	</transition>

	<!-- REWIND PANEL -->
	<transition name="fade">
		<div id="rewindPanel" v-if="store.topMenuViews.showRewindPanel" :style="{
			left: getRewindPanelLeft() + 'px',
		}">
			{{ $t('topMenuViews.rewindAnyone') }}
			<br />
			{{ $t('topMenuViews.rewindCourtesy') }}
			<br />
			{{ $t('topMenuViews.rewindMisuse') }}

			<br />
			<br />

			<span class="topMenuItem" @click="loadRewind()">
				<img :src="view.getImage('icon-rewind')" />
				<span>{{ $t('topMenuViews.rewind') }}</span>
			</span>
			<hr />
			<div
				v-if="store.gameflow.phase !== rf.PHASE_GAME_OVER && !personal.trainingGame && personal.pov != undefined && personal.pov >= 0">
				{{ $t('topMenuViews.statsExcludeIntro') }}
				<br />
				{{ $t('topMenuViews.votesPlayers', { votes: getStatsExcludeVotes(false), players: getStatsExcludeVotes(true) }) }}
				<br />
				<button v-if="!personal.votedToExclude" class="actionsLineButton"
					@click="localCastVote(rf.STATS_EXCLUDE_VOTE_TOPIC)">{{ $t('topMenuViews.voteExclude') }}</button>
			</div>
			<div
				v-if="store.gameflow.phase !== rf.PHASE_GAME_OVER && !personal.trainingGame && personal.pov >= 0">
				{{ $t('topMenuViews.deleteGameIntro') }}
				<br />
				{{ $t('topMenuViews.votesPlayers', { votes: getDeleteVotes(false), players: getDeleteVotes(true) }) }}
				<br />
				<button v-if="!personal.votedToDelete" class="actionsLineButton"
					@click="localCastVote(rf.DELETE_VOTE_TOPIC)">{{ $t('topMenuViews.voteDelete') }}</button>
			</div>
		</div>
	</transition>

	<!-- HISTORY -->
	<transition name="fade">
		<div id="history" v-if="store.topMenuViews.showHistory">
			<div id="historyToggleDiv">
				<label class="textLabel">{{ $t('topMenuViews.oldestFirst') }}</label>
				<label class="switch">
					<input type="checkbox" checked @click="historyToggle()" />

					<span class="slider round"></span>
				</label>
				<label class="textLabel">{{ $t('topMenuViews.newestFirst') }}</label>
				<br />
				<span v-if="store.topMenuViews.showReplay">{{ $t('topMenuViews.clickEntryReplay') }}</span>
				<span v-else>{{ $t('topMenuViews.clickEntryHighlight') }}</span>
				<button v-if="store.topMenuViews.showReplay" type="button" class="actionsLineButton" @click="findReplayPosition">{{ $t('topMenuViews.findCurrent') }}</button>
			</div>
			<div id="historyMainDiv" class="reverseHistory">
				<template v-for="(entry, index) in store.history" v-bind:key="index">
					<div :class="{ replayCurrent: store.topMenuViews.showReplay && store.replayStep === index }">
						<HistoryEntry :entry="entry" :entry_-i-d="index" />
					</div>
				</template>
			</div>
			<div id="historyButtonDiv"></div>
		</div>
	</transition>
</template>

<style scoped>
.reverseHistory {
	display: flex;
	flex-direction: column-reverse;
}

.replayCurrent :deep(.log) { box-shadow: inset 3px 0 #177daf; background: #e5f3ff; }

#bugReport,
#notesBox {
	/*display: none;*/
	text-align: center;
	margin-bottom: 10px;
}

#wholeChat {
	/*display: none;*/
	position: absolute;
	left: 2px;
	top: 60px;
	width: 450px;
	z-index: 9999;
	border: 2px solid black;
	background-color: #d4eafd;
	overflow-y: scroll;
	padding-bottom: 10px;
	text-align: center;
}

#chatBox {
	text-align: center;
}

#chatBox textarea {
	width: 90%;
}

.chatErrorText {
	color: darkred;
	font-weight: bold;
	margin: 4px;
}

.chatUser {
	position: absolute;
	top: 2px;
	left: 5px;
	font-size: 13px;
	font-weight: bold;
	opacity: 0.75;
}

.chatMarker {
	display: inline-block;
	width: 18px;
	height: 18px;
	object-fit: contain;
	vertical-align: middle;
	margin-left: 4px;
}

.chatentry {
	margin: 5px;
	border: #000 1px solid;
	text-align: left;
	padding: 5px;
	background-size: 40px 40px;
	background-repeat: no-repeat;
	background-position: right top;
	background-color: #d4eafd;
}

.chatentry .header {
	margin-bottom: 7px;
	border-bottom: #000 1px solid;
}

.chatentry .header .date {
	font-size: 0.7em;
	font-style: italic;
	float: right;
}

.chatentry .header .bold {
	font-weight: bold;
}

.chatentry .messageBody {
	overflow: auto;
	white-space: pre-wrap;
}

.chatentry .header {
	display: flex;
	align-items: center;
}

.chatentry .header .mainEntryPlayer {
	margin: 0;
	padding: 1px 4px;
	line-height: 1.2;
}

.chatentry .header .bold {
	line-height: 1.2;
}

.chatentry .header .date {
	margin-left: auto;
	float: none;
}

.chatentry .header {
	margin-bottom: 7px;
	border-bottom: #000 1px solid;
}

.chatentry .header .date {
	font-size: 0.7em;
	font-style: italic;
	float: right;
}

.chatentry .header .bold {
	font-weight: bold;
}

.chatentry .body {
	overflow: auto;
}

.fade-enter-active,
.fade-leave-active {
	transition: opacity 0.5s ease-in-out;
}

.fade-enter-from,
.fade-leave-to {
	opacity: 0;
}

#history {
	position: absolute;
	padding-top: 5px;
	left: 2px;
	top: 60px;
	width: 450px;
	z-index: 9999;
	border: 2px solid black;
	background-color: #d4eafd;
	/*overflow-y: scroll;
	direction: rtl;*/
	overflow-y: scroll;
	text-align: center;
}

/* The switch - the box around the slider */
#historyToggleDiv .switch {
	position: relative;
	display: inline-block;
	width: 60px;
	height: 34px;
	margin-left: 10px;
	margin-right: 10px;
	vertical-align: middle;
}

/* Hide default HTML checkbox */
#historyToggleDiv .switch input {
	opacity: 0;
	width: 0;
	height: 0;
}

/* The slider */
#historyToggleDiv .slider {
	position: absolute;
	cursor: pointer;
	top: 0;
	left: 0;
	right: 0;
	bottom: 0;
	background-color: #2196f3;
	-webkit-transition: 0.4s;
	transition: 0.4s;
}

#historyToggleDiv .slider:before {
	position: absolute;
	content: "";
	height: 26px;
	width: 26px;
	left: 4px;
	bottom: 4px;
	background-color: white;
	-webkit-transition: 0.4s;
	transition: 0.4s;
}

#historyToggleDiv input:checked+.slider {
	background-color: #2196f3;
}

#historyToggleDiv input:focus+.slider {
	box-shadow: 0 0 1px #2196f3;
}

#historyToggleDiv input:checked+.slider:before {
	-webkit-transform: translateX(26px);
	-ms-transform: translateX(26px);
	transform: translateX(26px);
}

/* Rounded sliders */
#historyToggleDiv .slider.round {
	border-radius: 34px;
}

#historyToggleDiv .slider.round:before {
	border-radius: 50%;
}

#rewindPanel {
	position: absolute;
	background-color: black;
	border: 1px solid white;
	padding: 5px;
	width: 400px;
	top: 60px;
	font-size: 18px;
	z-index: 10000;
	color: white;
	text-align: center;
}

.topMenuItem {
	display: inline-block;
	width: 62px;
	height: 55px;
	border: #eee;
	border-radius: 5px;
	cursor: pointer;
	text-align: center;
}

.topMenuItem:hover {
	color: lightblue;
}

.topMenuItem:hover img {
	filter: brightness(0) saturate(100%) invert(100%) sepia(17%) saturate(6440%) hue-rotate(174deg) brightness(98%) contrast(102%);
	/*filter:  brightness(0) saturate(100%) invert(100%) sepia(0%) saturate(7500%) hue-rotate(299deg) brightness(99%) contrast(104%);
    */
}

.topMenuItem img {
	/*filter: brightness(0) saturate(100%) invert(100%) sepia(17%) saturate(6440%) hue-rotate(174deg) brightness(98%) contrast(102%);
*/
	width: 38px;
	height: 38px;
}

.topMenuItem span {
	font-size: 14px;
	font-weight: bold;
	display: block;
}

.topMenuItem.highlighted {
	color: #ff9900;
}
</style>
