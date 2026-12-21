<script setup>
//import * as constants from '../constants'
import * as view from "../js/RNBview"
import * as rf from "../js/RNBreference"
import * as IO from "../backend/RNB_IO"
import * as funcs from "../js/RNBfuncs"
import * as wonder from "../js/RNBwonder"
import * as controller from "../js/RNBcontroller"
import * as model from "../js/RNBmodel"
import * as loc from "../js/RNBlocation"
import * as teams from "../js/RNBteams"
import i18n from "../i18n"
//import HistoryEntry from './HistoryEntry.vue'

import { ref, computed } from "vue"

import { useModelStore } from "../stores/RNBstore.js"
const store = useModelStore()

import { usePersonalStore } from "../stores/RNBpersonal.js"
import PlayerTable from "./PlayerTable.vue"
import MiniHex from "./Utils/MiniHex.vue"
const personal = usePersonalStore()

const chatMessage = ref("")
const sendingChat = ref(false)
const chatErrorText = ref("")
const bugReportText = ref("")
const submittingBug = ref(false)

function getFlexiTimeString(playerName) {
	let KickoutFlexiDataArray = window.initData.KickoutFlexiDataArray
	let secondsIn24Hours = 24 * 60 * 60
	let playerSeconds = 0

	// Iterate over the KickoutFlexiDataArray to find the player's entry
	for (let i = 0; i < KickoutFlexiDataArray.length; i++) {
		let entry = KickoutFlexiDataArray[i]

		// Check if the entry is a length-2 array and the first element matches the playerName
		if (Array.isArray(entry) && entry.length === 2 && entry[0] === playerName) {
			playerSeconds = entry[1]
			break
		}
	}

	let remainingSeconds = secondsIn24Hours - playerSeconds
	let hours = Math.floor(remainingSeconds / 3600)
	let minutes = Math.floor((remainingSeconds % 3600) / 60)

	// Set remaining time to 0 if it is negative
	hours = Math.max(hours, 0)
	minutes = Math.max(minutes, 0)

	// Format the hours and minutes as a string in the format hh:mm
	let formattedTime = `${hours.toString().padStart(2, "0")}:${minutes.toString().padStart(2, "0")}`

	return formattedTime
}

function toggleBug() {
	store.viewSettings.showNotes = false
	store.viewSettings.showBug = !store.viewSettings.showBug
}

function toggleNotes() {
	store.viewSettings.showBug = false
	store.viewSettings.showNotes = !store.viewSettings.showNotes
}
function toggleNoteHexIDs() {
	if (store.viewSettings.showNoteHexIDs) store.viewSettings.showNoteHexIDs = false
	else {
		// Recompute if not yet done, or if the hex style has changed since last time
		if (!store.mapData.hexData[0].noteID || store.mapData.hexData[0].noteStyle !== store.hexStyle) {
			let hexesCopy = [...store.mapData.hexData]

			hexesCopy.sort((a, b) => {
				if (store.hexStyle === rf.POINTY) {
					// Rows run horizontally (constant r): start at the top left, go along horizontally, then down a row
					if (a.coord[1] !== b.coord[1]) {
						return a.coord[1] - b.coord[1]
					} else {
						return a.coord[0] - b.coord[0]
					}
				} else {
					// FLAT - Compare s values first (higher s values come first)
					if (a.coord[2] !== b.coord[2]) {
						return b.coord[2] - a.coord[2]
					} else {
						// If s values are the same, compare q values (lower q values come first)
						return a.coord[0] - b.coord[0]
					}
				}
			})

			// add a noteID to each hex
			for (let i = 0; i < hexesCopy.length; i++) {
				hexesCopy[i].noteStyle = store.hexStyle
				if (hexesCopy[i].hexTerrainID === rf.TERR_VOID) hexesCopy[i].noteID = -1
				else hexesCopy[i].noteID = i + 1
			}
		}
		store.viewSettings.showNoteHexIDs = true
	}
}
function parseMessage(message) {
	//message = message.replace(/SNLB/g, "\n")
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
	return index < 0 ? "" : view.getImage("gem_" + personal.getCorrectedColour(store.players[index].colour))
}

async function sendChatMessage() {
	const message = chatMessage.value.trim()
	if (message === "" || sendingChat.value) return
	sendingChat.value = true
	chatErrorText.value = ""
	// You will always have chat data, as the welcome message will be in there.
	// New entries are added at the start, and store.chatData has the full TS
	// Therefore, just subtract the time at entry 0 to get the new delta
	let time = Math.round(new Date().getTime() / 1000 - (store.chatData[0]?.[1] ?? personal.gameCreationTimestamp))
	//if (store.chatData.length > 0)
	/*	// NB the final entry will be the welcome message with 
		for (let i = 0; i < store.chatData.length-1; i++) {
			time -= store.chatData[i][1]
		}
	}*/
	let newEntry = [personal.name, time, message]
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
	store.performingRewind = true
	setTimeout(function () {
		store.viewSettings.showRewindPanel = false
		IO.loadRewind()
	}, 500)
}

async function submitBug() {
	submittingBug.value = true
	store.gameMessages.successText = ""
	store.gameMessages.errorText = ""

	if (bugReportText.value.length === 0) {
		store.gameMessages.errorText = i18n.global.t("topMenuViews.bugErrorRequired")
		submittingBug.value = false
		return
	}
	await IO.submitBug(bugReportText.value)
	submittingBug.value = false
}

const pointstAvaialableForPickup = computed(() => {
	const playerIndex = personal.trainingGame ? controller.currentPlayerIndex() : personal.pov
	let result = []
	const allTransporters = model.getTransportersByPlayerIndex(playerIndex)
	for (const transObj of allTransporters) {
		const reachableResources = loc.getAllResourcesAccessibleToTransporter(transObj.id, true)
		result.push(...reachableResources.map((r) => r.id))
	}
	// uniq the IDs
	result = [...new Set(result)]
	result = result.filter((id) => rf.ALL_POINT_SCORING_RES.includes(model.getResByID(id).type) && loc.isBucketLocation(model.getResByID(id).location))
	result = result.map((id) => [model.getResByID(id).location[1], model.getResByID(id).gfx])
	return result
})

const heldResourcesBreakdown = computed(() => {
	const playerIndex = personal.trainingGame ? controller.currentPlayerIndex() : personal.pov

	// 1. Get player's transporters
	const myTransporters = model.getTransportersByPlayerIndex(playerIndex)
	const allResources = model.getAllInGameResources()

	// 2. Map and group resources by transporter
	return myTransporters
		.map((t) => {
			// Filter resources that are specifically on THIS transporter
			const heldResources = allResources.filter((r) => [rf.RES_GOLD, rf.RES_COINS, rf.RES_STOCK].includes(r.type) && loc.isOnSelectedTransporterIDs(r.location, [t.id]))

			// Calculate score for this specific unit
			let tScore = 0
			heldResources.forEach((r) => {
				if (r.type === rf.RES_GOLD) tScore += 10
				else if (r.type === rf.RES_COINS) tScore += 40
				else if (r.type === rf.RES_STOCK) tScore += 120
			})

			return {
				id: t.id, // For :key
				hexID: t.location[1],
				transporterGfx: `transporter_${String(t.type)}_${personal.getCorrectedColour(store.players[playerIndex].colour)}`,
				resourceGfxs: heldResources.map((r) => r.gfx),
				score: tScore,
			}
		})
		.filter((entry) => entry.score > 0) // Only show if carrying items
})

// Solo scenarios can set their own length in the map editor (TL in the map setup data)
const customTurnLimit = computed(() => (store.players.length === 1 ? store.mapData.setupData.TL || 0 : 0))

function getStatsExcludeVotes(returnPlayers = false) {
	let votes = 0
	let players = i18n.global.t("common.none")

	for (const player in store.statsExcludeVotesData) {
		// Use const or let for player
		if (store.statsExcludeVotesData[player] === true) {
			votes += 1
			if (players === i18n.global.t("common.none")) players = String(player)
			else players += ", " + player
		}
	}
	if (returnPlayers) return players
	return votes
}

function getDeleteVotes(returnPlayers = false) {
	let votes = 0
	let players = i18n.global.t("common.none")

	for (const player in store.deleteVotesData) {
		// Use const or let for player
		if (store.deleteVotesData[player] === true) {
			votes += 1
			if (players === i18n.global.t("common.none")) players = String(player)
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
	<transition name="slideBug">
		<div id="bugReport" v-if="store.viewSettings.showBug">
			<h1>{{ $t("topMenuViews.bugReport") }}</h1>

			<p>
				{{ $t("topMenuViews.bugIntro") }}
				<br />
				{{ $t("topMenuViews.bugData") }}
				<br />
				<i18n-t keypath="topMenuViews.bugDiscord" tag="span" scope="global">
					<template #here><a href="https://discord.gg/hCU7Fr77yV" class="linkOther" target="_blank">{{ $t("topMenuViews.here") }}</a></template>
				</i18n-t>
			</p>
			<div>
				<b><u>{{ $t("topMenuViews.bugRemember") }}</u></b>
				<ul>
					<li>{{ $t("topMenuViews.bugTipDesert") }}</li>
					<li>{{ $t("topMenuViews.bugTipTransporters") }}</li>
				</ul>
			</div>

			<div><textarea cols="150" rows="10" name="bugContent" id="bugContent" v-model="bugReportText"></textarea></div>
			<div>
				<button class="actionsLineButton" id="submitBug" @click="submitBug" :disabled="submittingBug">
					<span v-if="submittingBug">{{ $t("topMenuViews.bugSubmitting") }}</span>
					<span v-else>{{ $t("topMenuViews.bugSubmit") }}</span>
				</button>
				<button class="actionsLineButton" id="resetBug" @click="toggleBug">{{ $t("common.cancel") }}</button>
			</div>
		</div>
	</transition>

	<!-- NOTES -->
	<transition name="slideNotes">
		<div id="notesBox" v-if="store.viewSettings.showNotes">
			<h2>{{ $t("topMenuViews.notesTitle") }}</h2>
			<p>{{ $t("topMenuViews.notesPrivate") }}</p>
			<div><textarea cols="120" rows="10" id="notes" v-model="personal.notes" maxlength="5000"></textarea></div>
			<div>
				<button class="actionsLineButton" @click="toggleNoteHexIDs">
					{{ store.viewSettings.showNoteHexIDs ? $t("topMenuViews.notesHideHexIds") : $t("topMenuViews.notesShowHexIds") }}
				</button>
				<br />
				<button id="submitNotes" class="actionsLineButton" @click="IO.saveNotes">{{ $t("common.save") }}</button>
				<button id="clearNotes" class="actionsLineButton" @click="clearNotes">{{ $t("common.clear") }}</button>
				<button id="closeNotes" class="actionsLineButton" @click="toggleNotes">{{ $t("common.close") }}</button>
			</div>
		</div>
	</transition>

	<!-- CHAT -->
	<transition name="fade">
		<div id="wholeChat" v-if="store.viewSettings.showChat">
			<div class="chatUser">{{ personal.name }}</div>
			<div id="chatBox">
				<h2>{{ $t("topMenuViews.chatTitle") }}</h2>
				<p v-if="chatErrorText" class="chatErrorText" role="alert">{{ chatErrorText }}</p>
				<div><textarea rows="6" name="chatMessage" id="chatMessage" v-model="chatMessage"></textarea></div>
				<div><button class="actionsLineButton" :disabled="sendingChat || !chatMessage.trim()" @click="sendChatMessage">{{ sendingChat ? $t("nudge.sending") : $t("topMenuViews.chatSend") }}</button></div>
			</div>
			<div id="messageList">
				<div class="chatentry" v-for="(message, index) in store.chatData" :key="index">
					<div class="header">
						<span :class="playerNameClass(message[0])">{{ message[0] }}</span>
						<img v-if="playerIndexByName(message[0]) >= 0" class="chatMarker" :src="playerMarkerSrc(message[0])" :alt="message[0]" />
						<span class="date">
							{{ funcs.timestampToString(message[1]) }}
						</span>
					</div>
					<div class="messageBody">{{ parseMessage(message[2]) }}</div>
				</div>
			</div>
		</div>
	</transition>

	<!-- REWIND PANEL -->
	<transition name="fade">
		<div id="rewindPanel" v-if="store.viewSettings.showRewindPanel">
			{{ $t("topMenuViews.rewindIntro") }}
			<br />
			{{ $t("topMenuViews.rewindCourtesy") }}
			<br />
			{{ $t("topMenuViews.rewindMisuse") }}
			<br />
			<br />
			<span class="errorText">
				{{ $t("topMenuViews.rewindWarningRemove") }}
				<br />
				{{ $t("topMenuViews.rewindWarningCourteous") }}
			</span>
			<span class="topMenuItem" @click="loadRewind()">
				<img :src="view.getImage('icon-rewind')" />
				<span>{{ $t("topMenuViews.rewindButton") }}</span>
			</span>
			<hr />
			<div v-if="store.gameflow.phase !== rf.PHASE_GAME_OVER && !personal.trainingGame && personal.pov >= 0">
				{{ $t("topMenuViews.statsExcludeIntro") }}
				<br />
				{{ $t("topMenuViews.votesPlayers", { votes: getStatsExcludeVotes(false), players: getStatsExcludeVotes(true) }) }}
				<br />
				<button v-if="!personal.votedToExclude" class="actionsLineButton" @click="localCastVote(rf.STATS_EXCLUDE_VOTE_TOPIC)">{{ $t("topMenuViews.voteExclude") }}</button>
			</div>
			<div v-if="store.gameflow.phase !== rf.PHASE_GAME_OVER && !personal.trainingGame && personal.pov >= 0">
				{{ $t("topMenuViews.deleteIntro") }}
				<br />
				{{ $t("topMenuViews.votesPlayers", { votes: getDeleteVotes(false), players: getDeleteVotes(true) }) }}
				<br />
				<button v-if="!personal.votedToDelete" class="actionsLineButton" @click="localCastVote(rf.DELETE_VOTE_TOPIC)">{{ $t("topMenuViews.voteDelete") }}</button>
			</div>
		</div>
	</transition>

	<!-- Info -->
	<transition name="slideRes">
		<div id="info" v-if="store.viewSettings.showInfo">
			<PlayerTable :minimiseInfoForMainScreen="false" />
			<!-- YOUR points -->
			<div v-if="heldResourcesBreakdown.length > 0">
				<p>
					<b>{{ $t("topMenuViews.carryingWealth", { points: wonder.getHeldResourcesScore(personal.trainingGame ? controller.currentPlayerIndex() : personal.pov) }) }}</b>
					<template v-for="(entry, idx) in heldResourcesBreakdown" :key="idx">
						<MiniHex :hexID="entry.hexID" :transporterGfx="entry.transporterGfx" class="miniHex" />
						<div v-for="(resGfx, idx2) in entry.resourceGfxs" :key="idx2" class="resGfxDiv">
							<img :src="view.getImage(resGfx)" class="resGfxImg" />
						</div>
					</template>
				</p>
			</div>
			<div v-else>
				<p><b>{{ $t("topMenuViews.notCarryingWealth") }}</b></p>
			</div>

			<!-- UNPICKED UP POINTS-->
			<div v-if="pointstAvaialableForPickup.length > 0">
				{{ $t("topMenuViews.pointsAvailable") }}
				<template v-for="(pickupEntry, idx) in pointstAvaialableForPickup" :key="idx">
					<MiniHex :hexID="pickupEntry[0]" :resGfx="pickupEntry[1]" class="miniHex" />
				</template>
			</div>
			<div v-else>
				<p><b>{{ $t("topMenuViews.noPointsAvailable") }}</b></p>
			</div>

			<h2>{{ $t("topMenuViews.mapTitle", { name: personal.mapName }) }}</h2>
			<h3 class="mapDescriptionH">{{ personal.mapDescription }}</h3>
			<div class="moduleIcons">
				<img v-for="[value, name, icon] in rf.MODULES.filter((m) => store.gameOptions[m[3]])" :key="value" :src="rf.moduleIconUrl(icon)" :title="name" :alt="name" />
				<img
					v-if="customTurnLimit && customTurnLimit !== rf.NORMAL_SOLO_TURNS"
					:src="rf.moduleIconUrl(customTurnLimit > rf.NORMAL_SOLO_TURNS ? 'RNB_moreTurns' : 'RNB_fewerTurns')"
					:title="$t('topMenuViews.turnLimit', { turns: customTurnLimit })"
					:alt="$t('topMenuViews.turnLimit', { turns: customTurnLimit })"
				/>
			</div>
			<div v-if="customTurnLimit" class="turnLimitText">{{ $t("topMenuViews.turnLimit", { turns: customTurnLimit }) }}</div>
			<!-- &c Jumpstart preset piles from the map -->
			<div v-if="store.gameOptions.useJumpStart && store.mapData.setupData.JS" class="jsMapPiles">
				<div v-for="(pile, pileIdx) in store.mapData.setupData.JS" :key="pileIdx" class="jsMapPile">
					<b>{{ $t("jumpstart.homePick", { ordinal: view.getOrdinal(pileIdx + 1) }) }}:</b>
					<img v-for="(resType, idx) in pile" :key="idx" :src="view.getImage('res_' + resType)" />
				</div>
			</div>
			<template v-if="personal.soloGame">
				<br />
				<a class="viewHighScoresBtn" :href="'/RNB/highscores/map/' + store.mapData.setupData.UK + '/'" target="_blank">{{ $t("topMenu.viewHighscores") }}</a>
			</template>

			<!-- FLEXI-TIMES -->
			<div v-if="!personal.finishedGame" id="timesDiv">
				{{ $t("topMenuViews.flexiTimes") }}
				<span v-for="(player, idx) in store.players" :key="idx">{{ teams.playerLabel(idx) }}: {{ getFlexiTimeString(player.name) }}&nbsp;&nbsp;&nbsp;</span>
				&nbsp;&nbsp;&nbsp;
			</div>
		</div>
	</transition>
</template>

<style scoped>
.moduleIcons {
	display: flex;
	justify-content: center;
	gap: 6px;
}
.jsMapPiles {
	display: flex;
	justify-content: center;
	flex-wrap: wrap;
	gap: 4px 16px;
	margin-top: 6px;
}
.jsMapPile {
	display: flex;
	align-items: center;
	gap: 2px;
}
.jsMapPile img {
	width: 24px;
	height: 24px;
}
.moduleIcons img {
	width: 32px;
	height: 32px;
}
.turnLimitText {
	text-align: center;
}
.singleHexDiv {
	position: relative;
	display: inline-block;
	margin: 0px;
	font-size: 0;
	/* Set font size to 0 to remove any additional vertical space */
	line-height: 1;
	/* Set line-height to 1 to prevent extra spacing */
}

.singleHexDiv text {
	font-size: 500px;
	/* Set the desired font size for the text */
}

.singleHexSVG {
	width: 100px;
	margin: 0px;
}

.singleHexSVG polygon {
	stroke: black;
	stroke-width: 30px;
}

#timesDiv {
	margin-top: 20px;
	margin-bottom: 4px;
}

#info {
	border: 2px solid black;
	/*margin-top: -4px;*/
	/*margin-left: -10px;*/
	background-color: lightblue;
}

.slideRes-enter-active,
.slideRes-leave-active {
	transition: all 0.2s ease-in-out;
	height: 500px;
	overflow: hidden;
}

.slideRes-enter-from,
.slideRes-leave-to {
	opacity: 0;
	height: 0px;
}

.errorText {
	width: 100%;
	font-weight: bolder;
	font-family: Arial, sans-serif;
	text-align: center;
	background-color: lightgoldenrodyellow;
	color: darkred;
}

.slideNotes-enter-active,
.slideNotes-leave-active {
	transition: all 0.2s ease-in-out;
	height: 264px;
	overflow: hidden;
}

.slideBug-enter-active,
.slideBug-leave-active {
	transition: all 0.2s ease-in-out;
	height: 300px;
	overflow: hidden;
}

.slideBug-enter-from,
.slideBug-leave-to,
.slideNotes-enter-from,
.slideNotes-leave-to {
	opacity: 0;
	height: 0px;
}

#bugReport,
#notesBox {
	/*display: none;*/
	text-align: center;
	margin-bottom: 10px;
	border: 2px solid black;
	/*margin-top: -4px;*/
	/*margin-left: -10px;*/
	background-color: lightblue;
}

#wholeChat {
	/*display: none;*/
	position: fixed;
	left: 2px;
	top: var(--game-panel-top, 60px);
	width: 450px;
	max-height: calc(100vh - var(--game-panel-top, 60px));
	box-sizing: border-box;
	z-index: 9999;
	border: 2px solid black;
	background-color: #d4eafd;
	overflow-y: scroll;
	padding-bottom: 10px;
	font-family: Arial, sans-serif;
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

#rewindPanel {
	position: absolute;
	background-color: black;
	border: 1px solid white;
	padding: 5px;
	width: 400px;
	top: 60px;
	left: 440px;
	font-size: 18px;
	z-index: 10000;
	color: white;
}

.topMenuItem {
	display: inline-block;
	width: 62px;
	height: 55px;
	border: #eee;
	border-radius: 5px;
	margin-left: 0px;
	cursor: pointer;
	text-align: center;
}

.topMenuItem:hover {
	color: lightblue;
}

.topMenuItem:hover img {
	filter: brightness(0) saturate(100%) invert(100%) sepia(17%) saturate(6440%) hue-rotate(174deg) brightness(98%) contrast(102%);
}

.topMenuItem img {
	width: 38x;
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

.rewindCautionSpan {
	background-color: lightgoldenrodyellow;
	color: darkred;
	font-weight: bolder;
}

.miniHex {
	vertical-align: middle;
}

.resGfxDiv {
	width: 50px;
	height: 50px;
	display: inline-block;
	vertical-align: middle;
}

.resGfxImg {
	width: 100%;
	height: 100%;
}

.mapDescriptionH {
	white-space: pre-line;
	max-width: 800px;
	margin: auto;
}

.viewHighScoresBtn {
	background-color: #04aa6d;
	color: white;
	padding: 16px 0px;
	margin: 8px 0;
	border: none;
	cursor: pointer;
	width: 400px;
	opacity: 0.9;
	font-size: 20px;
	text-decoration: none;
	display: inline-block;
	text-align: center;
}

.viewHighScoresBtn:hover {
	opacity: 1;
}
</style>
