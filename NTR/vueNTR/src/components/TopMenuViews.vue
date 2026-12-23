<script setup>
import * as view from "../js/NTRview"
import * as IO from "../backend/NTR_IO"
import { broadcastGameUpdate } from "../backend/NTRwebsocket"

import { computed, ref } from "vue"
import { t } from "../i18n"

import { useModelStore } from "../stores/NTRstore.js"
import { usePersonalStore } from "../stores/NTRpersonal.js"
const store = useModelStore()
const personal = usePersonalStore()

const chatMessage = ref("")
const bugReportText = ref("")
const submittingBug = ref(false)
const confirmingResign = ref(false)
const votingOpen = computed(() => !store.isGameOver && !store.practice && store.pov >= 0)
const myName = computed(() => store.players[store.pov]?.name)
const votedToExclude = computed(() => store.statsExcludeVotesData[myName.value] === true)
const votedToDelete = computed(() => store.deleteVotesData[myName.value] === true)

function toggleBug() {
	store.viewSettings.showNotes = false
	store.viewSettings.showBug = !store.viewSettings.showBug
}

function toggleNotes() {
	store.viewSettings.showBug = false
	store.viewSettings.showNotes = !store.viewSettings.showNotes
}

async function sendChatMessage() {
	const message = chatMessage.value.trim()
	if (message === "" || store.viewSettings.isSendingChat) return
	if (await IO.sendChatMessage(store.gameID, message) && chatMessage.value.trim() === message) chatMessage.value = ""
}

function clearNotes() {
	store.notes = ""
	IO.saveNotes(store.gameID, "")
}

async function submitBug() {
	store.gameMessages.successText = ""
	store.gameMessages.errorText = ""
	if (bugReportText.value.length === 0) {
		store.gameMessages.errorText = t("bug.required")
		return
	}
	submittingBug.value = true
	await IO.submitBugReport(store.gameID, bugReportText.value, store.gameData)
	submittingBug.value = false
}

function votes(data) {
	const names = Object.keys(data).filter((name) => data[name] === true)
	return { count: names.length, names: names.length ? names.join(", ") : "-" }
}

function playerIndexByName(name) {
	return store.players.findIndex((player) => player.name === name)
}

function sideColour(index) {
	return view.getMoraleColor(store.players[index].side.toLowerCase())
}

function playerStyle(name) {
	const index = playerIndexByName(name)
	if (index < 0) return {}
	return { backgroundColor: sideColour(index), color: "white", padding: "0 4px", border: "1px solid black" }
}

// Seated players of a live game may resign; the server ends the game and the other player wins.
async function resign() {
	confirmingResign.value = true
	try {
		const result = await IO.resign(store.gameID, store.latestUpdate, store.players[store.pov]?.username)
		if (result?.syncError) {
			store.gameMessages.errorText = t("resign.sync")
			return
		}
		if (!result) return
		store.latestUpdate = result.latestUpdate
		broadcastGameUpdate()
		window.location.reload()
	} catch (error) {
		console.error("Error resigning:", error)
		store.gameMessages.errorText = t("resign.failed")
	} finally {
		confirmingResign.value = false
	}
}
</script>

<template>
	<!-- BUG REPORT -->
	<transition name="slidePanel">
		<div id="bugReport" v-if="store.viewSettings.showBug">
			<h1>{{ $t("bug.title") }}</h1>
			<p>
				{{ $t("bug.intro") }}
				<br />
				{{ $t("bug.data") }}
			</p>
			<div><textarea cols="150" rows="10" v-model="bugReportText"></textarea></div>
			<div>
				<button class="actionsLineButton" @click="submitBug" :disabled="submittingBug">
					<span v-if="submittingBug">{{ $t("bug.submitting") }}</span>
					<span v-else>{{ $t("bug.submit") }}</span>
				</button>
				<button class="actionsLineButton" @click="toggleBug">{{ $t("common.cancel") }}</button>
			</div>
		</div>
	</transition>

	<!-- NOTES -->
	<transition name="slidePanel">
		<div id="notesBox" v-if="store.viewSettings.showNotes">
			<h2>{{ $t("notes.title") }}</h2>
			<p>{{ $t("notes.private") }}</p>
			<p v-if="store.gameMessages.notesErrorText" class="errorText" role="alert">{{ store.gameMessages.notesErrorText }}</p>
			<div><textarea cols="120" rows="10" v-model="store.notes" maxlength="5000" :aria-label="$t('notes.aria')"></textarea></div>
			<div>
				<button class="actionsLineButton" :disabled="store.viewSettings.isSavingNotes" @click="IO.saveNotes(store.gameID, store.notes)">{{ store.viewSettings.isSavingNotes ? $t('notes.saving') : $t('notes.save') }}</button>
				<button class="actionsLineButton" :disabled="store.viewSettings.isSavingNotes" @click="clearNotes">{{ $t("notes.clear") }}</button>
				<button class="actionsLineButton" @click="toggleNotes">{{ $t("notes.close") }}</button>
			</div>
		</div>
	</transition>

	<!-- CHAT -->
	<transition name="fade">
	<div id="wholeChat" v-if="store.viewSettings.showChat" role="region" :aria-label="$t('chat.aria')">
		<div class="chatUser">{{ personal.name }}</div>
		<div id="chatBox">
			<h2>{{ $t("chat.title") }}</h2>
			<p v-if="store.gameMessages.chatErrorText" class="errorText" role="alert">{{ store.gameMessages.chatErrorText }}</p>
			<div><textarea rows="6" v-model="chatMessage" :aria-label="$t('chat.messageAria')"></textarea></div>
			<div><button class="actionsLineButton" :disabled="store.viewSettings.isSendingChat || !chatMessage.trim()" @click="sendChatMessage">{{ store.viewSettings.isSendingChat ? $t('chat.sending') : $t('chat.send') }}</button></div>
		</div>
		<div id="messageList">
			<div class="chatentry" v-for="(message, index) in store.chatData" :key="index">
				<div class="header"><span class="bold" :style="playerStyle(message[0])">{{ message[0] }}</span><span v-if="playerIndexByName(message[0]) >= 0" class="chatMarker sideChip" :style="{ backgroundColor: sideColour(playerIndexByName(message[0])) }"></span><span class="date">{{ new Date(message[1]).toLocaleString() }}</span></div>
				<div class="messageBody">{{ message[2] }}</div>
			</div>
		</div>
	</div>
	</transition>

	<!-- REWIND PANEL -->
	<transition name="fade">
	<div id="rewindPanel" v-if="store.viewSettings.showRewindPanel && !store.isGameOver">
		<p>{{ $t("rewind.intro") }}</p>
		<p>{{ $t("rewind.courtesy") }}</p>
		<p>{{ $t("rewind.misuse") }}</p>
		<button class="topMenuItem" :disabled="store.viewSettings.showLoader || store.viewSettings.showReplay" :title="$t('rewind.previousTurn')" @click="IO.rewindGame()">
			<img :src="view.getImage('icon-rewind')" alt="" />
			<span>{{ $t("rewind.rewind") }}</span>
		</button>
		<hr />
		<div v-if="votingOpen">
			{{ $t("rewind.statsIntro") }}
			<br />
			{{ $t("rewind.votesPlayers", { votes: votes(store.statsExcludeVotesData).count, players: votes(store.statsExcludeVotesData).names }) }}
			<br />
			<button v-if="!votedToExclude" class="actionsLineButton" @click="IO.castVote(store.gameID, IO.STATS_EXCLUDE_VOTE_TOPIC)">{{ $t("rewind.voteExclude") }}</button>
		</div>
		<div v-if="votingOpen">
			{{ $t("rewind.deleteIntro") }}
			<br />
			{{ $t("rewind.votesPlayers", { votes: votes(store.deleteVotesData).count, players: votes(store.deleteVotesData).names }) }}
			<br />
			<button v-if="!votedToDelete" class="actionsLineButton" @click="IO.castVote(store.gameID, IO.DELETE_VOTE_TOPIC)">{{ $t("rewind.voteDelete") }}</button>
		</div>
	</div>
	</transition>

	<!-- RESIGN -->
	<transition name="slidePanel">
		<div id="resignPanel" v-if="store.viewSettings.showResignPanel && store.canResign" role="dialog" :aria-label="$t('resign.title')">
			<b class="resignHeading">{{ $t("resign.title") }}</b>
			<p>{{ $t("resign.question") }}</p>
			<p>{{ $t("resign.carryOn") }}</p>
			<p>{{ $t("resign.aim") }}</p>
			<img class="resignImage" :src="view.getImage('resign')" :alt="$t('resign.title')" />
			<div class="resignButtons">
				<button class="actionsLineButton" @click="store.viewSettings.showResignPanel = false">{{ $t("resign.keepPlaying") }}</button>
				<button class="actionsLineButton" :disabled="confirmingResign || store.viewSettings.showLoader" :title="$t('resign.resignGame')" @click="resign">{{ $t("resign.confirm") }}</button>
			</div>
		</div>
	</transition>

</template>

<style scoped>
.actionsLineButton { margin: 10px; }
.errorText {
	width: 100%;
	font-weight: bolder;
	text-align: center;
	background-color: lightgoldenrodyellow;
	color: darkred;
}
#bugReport, #notesBox, #resignPanel {
	text-align: center;
	margin-bottom: 10px;
	border: 2px solid black;
	background-color: lightblue;
}
/* Variable-height panels must not be clipped by a fixed height. */
.slidePanel-enter-active,
.slidePanel-leave-active {
	transition: all 0.2s ease-in-out, opacity 0.2s ease-in-out;
	overflow: hidden;
	max-height: 2000px;
}
.slidePanel-enter-from,
.slidePanel-leave-to {
	opacity: 0;
	max-height: 0;
}
#wholeChat {
	position: fixed;
	left: 2px;
	top: var(--game-panel-top, 60px);
	width: 450px;
	max-width: calc(100vw - 4px);
	max-height: calc(100vh - var(--game-panel-top, 60px));
	box-sizing: border-box;
	z-index: 9999;
	border: 2px solid black;
	background-color: #d4eafd;
	overflow-y: scroll;
	padding-bottom: 10px;
	text-align: center;
}
#chatBox { text-align: center; }
#chatBox textarea { width: 90%; }
.chatUser {
	position: absolute;
	top: 2px;
	left: 5px;
	font-size: 13px;
	font-weight: bold;
	opacity: 0.75;
}
#notesBox textarea, #bugReport textarea { max-width: 90%; box-sizing: border-box; }
@media (max-width: 1050px) { .actionsLineButton { min-height: 40px; } }
.chatentry {
	overflow-wrap: anywhere;
	margin: 5px;
	border: #000 1px solid;
	text-align: left;
	padding: 5px;
	background-color: #d4eafd;
}
.chatentry .header { margin-bottom: 7px; border-bottom: #000 1px solid; }
.chatentry .header .chatMarker { margin-left: 4px; }
.chatentry .header .date { font-size: 0.7em; font-style: italic; float: right; }
.chatentry .header .bold { font-weight: bold; }
.chatentry .messageBody { overflow: auto; white-space: pre-wrap; }
.chatentry .header { display: flex; align-items: center; }
.chatentry .header .bold { line-height: 1.2; }
.chatentry .header .date { margin-left: auto; float: none; }
#rewindPanel {
	position: absolute;
	background-color: black;
	border: 1px solid white;
	padding: 5px;
	width: 400px;
	top: var(--ntr-menu-height, 60px);
	left: 650px;
	font-size: 18px;
	z-index: 10000;
	color: white;
}
.fade-enter-active, .fade-leave-active { transition: opacity 0.5s ease-in-out; }
.fade-enter-from, .fade-leave-to { opacity: 0; }
.topMenuItem { display: inline-block; width: 62px; height: 55px; cursor: pointer; text-align: center; }
.topMenuItem img { width: 38px; height: 38px; }
.topMenuItem span { font-size: 16px; font-weight: bold; display: block; }
.topMenuItem { border: 0; background: #303030; color: white; border-radius: 3px; }.topMenuItem:disabled { opacity: .5; cursor: default; }
.resignHeading { font-size: 22px; }
#resignPanel p { margin: 4px 0; }
.resignImage { width: 200px; height: auto; margin: 10px; border: 2px solid black; }
.resignButtons { display: flex; flex-wrap: wrap; justify-content: center; gap: 10px; }
.resignButtons .actionsLineButton { margin: 0; }
.sideChip { display: inline-block; width: 16px; height: 16px; border: 1px solid black; vertical-align: middle; }
</style>

