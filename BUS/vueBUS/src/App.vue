<script setup>
import GameMessages from "./components/GameMessages.vue"
/***
 * 
 * hard to tap lines --- I want to invisbly expand the area you can click/touch when placing a
 *  line to make it a bit easy. Probably simlar to how they're highlighted with history..

High contrast / colour blind ? ---
 someone wanted a colour blind option? Like to be able to pick colours? 
 Not really sure on that, but it's on the list. I still want to try and 
 add texture to the lines on the original board, so they stand out better.
 * 
 * 
 * 
 * 
 */

//import * as rf from "./js/BUSreference.js"
//import * as IO from "./backend/BUS_IO"
//import * as WS from "./backend/BUSwebsocket"
//import * as funcs from "./js/BUSfuncs.js"
//import * as controller from "./js/BUScontroller.js"
import * as replay from "./js/BUSreplay"
import * as rf from "./js/BUSreference.js"
import * as view from "./js/BUSview.js"
import * as model from "./js/BUSmodel.js"
import * as funcs from "./js/BUSfuncs.js"

import TopMenu from "./components/TopMenu.vue"
import GameBoard from "./components/GameBoard.vue"
import PlayerInfo from "./components/PlayerInfo.vue"
import ActionSelection from "./components/ActionSelection.vue"
import FooterBar from "./components/FooterBar.vue"
import ActionArea from "./components/ActionArea.vue"
import DebugArea from "./components/DebugArea.vue"
import TopMenuViews from "./components/TopMenuViews.vue"
import ReplayArea from "./components/ReplayArea.vue"
import GameStatusBanner from "../../../Lobby/static/Lobby/common/GameStatusBanner.vue"
import ReplaySinceBanner from "../../../Lobby/static/Lobby/common/ReplaySinceBanner.vue"
import { getStatusBannerLabels } from "../../../Lobby/static/Lobby/common/statusBannerLabels.js"

import { computed, watch } from "vue"

import { useModelStore } from "./stores/BUSstore.js"

const store = useModelStore()
import { usePersonalStore } from "./stores/BUSpersonal.js"
const personal = usePersonalStore()

model.initGame()
watch(
  () => store.gameflow.phase,
  (phase) => {
    if (phase === rf.PHASE_GAME_OVER) personal.finishedGame = true
  }
)

document.addEventListener("keyup", function (event) {
	if (store.topMenuViews.showChat) return
	const target = event.target
	if (target instanceof HTMLElement && (target.closest("input, textarea, select, [contenteditable='true']") || target.isContentEditable)) return
	//if (event.altKey && event.which === 82)
	if (event.key == "ArrowLeft") {
		// left arrow
		if (store.topMenuViews.showReplay && !store.topMenuViews.generatingReplay) replay.performStep(-1)
	} else if (event.key == "ArrowRight") {
		// right arrow
		if (store.topMenuViews.showReplay && !store.topMenuViews.generatingReplay) replay.performStep(1)
	}
})

function retryFailedAction() {
	const retry = store.topMenuViews.retryAction
	if (retry) retry()
}

function currentTurnPlayer() {
	const index = store.gameflow.turnOrder[0]
	return index === undefined ? null : store.players[index]
}

function isMyTurn() {
	return personal.canPlay() && !store.topMenuViews.showReplay && !store.topMenuViews.generatingReplay
}

const BUS_PLAYER_COLOURS = ["#0C64AE", "#0E7964", "#6E365E", "#EB2E0F", "#FB9907"]
const playerNames = computed(() => store.players.map((p) => p.displayName || p.name))
const statusBanner = computed(() => {
	const playerObj = currentTurnPlayer()
	return {
		labels: getStatusBannerLabels(window.initData.locale, { turn: store.gameflow.turn, names: playerObj?.displayName }),
		phase: view.phaseStr(),
		isMyTurn: isMyTurn(),
		isGameOver: store.gameflow.gameEnded > 0,
		isReplay: store.topMenuViews.showReplay || store.topMenuViews.generatingReplay,
		player: playerObj ? { name: playerObj.displayName, background: BUS_PLAYER_COLOURS[personal.getCorrectedColour(playerObj.colour)] || "#555555" } : null,
	}
})

async function openReplaySince({ lastOwnIndex }) {
	if (personal.haltPlay || store.topMenuViews.showLoader || store.performingRewind) return
	if (store.topMenuViews.generatingReplay || store.topMenuViews.showReplay) return
	store.endReplayResetData = funcs.exportBUSmodel(false, true)
	await replay.generateReplayData()
	if (store.replayData.length === 0) return
	const step = Math.max(0, Math.min(lastOwnIndex, store.replayData.length - 1))
	replay.goToReplayStep(step)
}

// THis is needed as it's used right here to display under the board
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
</script>

<template>
	<GameMessages />
	<TopMenu />
	<GameStatusBanner v-bind="statusBanner" :is-busy="personal.haltPlay || store.topMenuViews.showLoader || store.performingRewind" />
	<ReplaySinceBanner
		:is-busy="personal.haltPlay || store.topMenuViews.showLoader || store.performingRewind"
		:history="store.history"
		:pov="personal.pov"
		:player-names="playerNames"
		:is-replay="store.topMenuViews.showReplay || store.topMenuViews.generatingReplay"
		:is-game-over="store.gameflow.gameEnded > 0"
		@open="openReplaySince" />
	<div id="wholeMiddleArea" :class="store.topMenuViews.showReplay ? 'greyBackground' : 'normalBackground'">
		<transition name="fadeMainArea">
			<div id="middle" v-if="!store.performingRewind">
				<TopMenuViews />
				<div id="boardContainer">
					<ReplayArea />
					<template v-if="!store.topMenuViews.generatingReplay">
						<div id="aboveBoardContainer">
							<div id="playerInfoContainer">
								<PlayerInfo />
							</div>
							<div id="actionAreaContainer">
								<ActionSelection />
							</div>
						</div>
						<div v-if="store.topMenuViews.showLoader" id="fLoadingBar">
							<template v-if="store.topMenuViews.retryAction">
								<button class="actionsLineButton" @click="retryFailedAction">{{ $t('io.retrySave') }}</button>
							</template>
							<template v-else>
								{{ $t('io.savingGame') }}
								<br />
								<img :src="view.getImage('loading-bar-black')" />
							</template>
						</div>

						<ActionArea />

						<GameBoard />
						<DebugArea v-if="personal.name === 'admin'" />
					</template>
				</div>
			</div>
		</transition>
	</div>
	<div v-if="!personal.finishedGame" id="timesDiv">
		{{ $t('topMenu.flexiTimes') }}
		<span v-for="(player, idx) in store.players" :key="idx">{{ player.displayName }}: {{ getFlexiTimeString(player.name)
		}}&nbsp;&nbsp;&nbsp;</span>
		&nbsp;&nbsp;&nbsp;
	</div>
	<FooterBar />
</template>

<style>
[role="button"]:focus-visible {
	outline: 3px solid #0055ff;
	outline-offset: 2px;
}

#timesDiv {
	text-align: center;
	margin: auto;
	font-weight: bolder;
}

.greyBackground {
	background-color: lightgray;
	transition: background-color 1s ease-in-out;
}

.normalBackground {
	background-color: #d4eafd;
	transition: background-color 1s ease-in-out;
}

#boardContainer {
	margin-top: 0px;
	margin-right: auto;
	/*margin-left:calc((100vw - 500px)/2);*/

	margin-bottom: 0px;
	align-items: center;
	-webkit-transition: all 0.2s ease-in-out;
	-moz-transition: all 0.2s ease-in-out;
	-ms-transition: all 0.2s ease-in-out;
	-o-transition: all 0.2s ease-in-out;
	transition: all 0.2s ease-in-out;
}

.slideRight {
	margin: 0px auto 0px 460px !important;
	/*position: absolute;*/
	-webkit-transition: all 0.2s ease-in-out;
	-moz-transition: all 0.2s ease-in-out;
	-ms-transition: all 0.2s ease-in-out;
	-o-transition: all 0.2s ease-in-out;
	transition: all 0.2s ease-in-out;
}

#wholeMiddleArea {
	min-height: 500px;
	/* margin: auto;*/
}

.fadeMainArea-enter-active,
.fadeMainArea-leave-active {
	transition: opacity 0.5s ease-in-out;
}

.fadeMainArea-enter-from,
.fadeMainArea-leave-to {
	opacity: 0;
}

#fLoadingBar {
	width: 100%;
	text-align: center;
	font-weight: bolder;
}

.loaderError {
	color: darkred;
	background-color: lightgoldenrodyellow;
	padding: 6px;
	margin-bottom: 6px;
}

.historyShowing {
	padding-left: max(454px, 100px);
	/*position: flex;*/
	/*left: 454px;*/
}

@media (prefers-reduced-motion: reduce) {
	*,
	*::before,
	*::after {
		animation-duration: 0.01ms !important;
		animation-delay: 0ms !important;
		animation-iteration-count: 1 !important;
		transition-duration: 0.01ms !important;
		scroll-behavior: auto !important;
	}

	.new-line {
		animation: none !important;
		opacity: 1 !important;
	}
}

body {
	margin: 0px !important;
	background-color: #d4eafd;
	transition: background-color 1s ease-in-out;
	font-family: Arial, sans-serif;
}

#middle {
	width: 100%;
	min-width: 970px;
}

#aboveBoardContainer {
	width: 100%;
	max-width: 1150px;
	min-width: 970px;
	display: flex;
	margin: auto;
	/*background-color: red;*/
}

#playerInfoContainer {
	flex: 1;
	/* background-color: green;*/
}

#actionAreaContainer {
	/* background-color: yellow;*/
	flex: 2;
}

.mainEntryPlayer {
	color: white;
	font-weight: bolder;
	padding: 0px;
	border: 1px solid black;
	margin-right: 3px;
	display: inline-block;
	margin-top: 1px;
}

.mainEntryPlayer0 {
	background-color: #0C64AE /* 3474a9 */;
}

.mainEntryPlayer1 {
	background-color: #0E7964; /* 456334 */
}

.mainEntryPlayer2 {
	/*background-color: #51365F;*/
	background-color: #6E365E; /* aa79ae */
}

.mainEntryPlayer3 {
	background-color: #EB2E0F; /* a12529 */
}

.mainEntryPlayer4 {
	background-color: #FB9907; /* c28727 */
	color: black !important;
}

.actionsLineButton {
	margin: 10px;
	/*width: 100px;*/
	width: fit-content;
	border: 2px solid green;
	border-radius: 5px;
	font-weight: bolder;
	padding: 5px;
}

.actionsLineButton:hover {
	background-color: lightgrey;
}

.actionsLineButton:active {
	background-color: darkgrey;
}
</style>
