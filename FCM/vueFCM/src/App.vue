<script setup>
import GameMessages from "./components/GameMessages.vue"
/**
 * main app file. Initialise the store here
 *
 *
 * If the player has no beach, you can skip restructure
 *
 *
 */

import TopMenu from "./components/TopMenu.vue"
import TopMenuViews from "./components/TopMenuViews.vue"
import MapArea from "./components/MapArea.vue"

import DebugArea from "./components/DebugArea.vue"
import AIDebugPanel from "./components/AIDebugPanel.vue"
import FooterBar from "./components/FooterBar.vue"
import HistoryTab from "./components/HistoryTab.vue"
import PlayerDetails from "./components/PlayerDetails.vue"

import ReplayArea from "./components/ReplayArea.vue"
import TutorialPanel from "./components/tutorial/TutorialPanel.vue"
import GameToast from "./components/GameToast.vue"

import * as replay from "./js/FCMreplay"
import * as controller from "./js/FCMcontroller"
import * as view from "./js/FCMview"
import GameStatusBanner from "../../../Lobby/static/Lobby/common/GameStatusBanner.vue"
import ReplaySinceBanner from "../../../Lobby/static/Lobby/common/ReplaySinceBanner.vue"
import { getStatusBannerLabels } from "../../../Lobby/static/Lobby/common/statusBannerLabels.js"
import { computed, watch } from "vue"

/*
import * as view from './js/FCMview'
import * as IO from './js/FCM_IO'
import * as replay from './js/FCMreplay'
*/
import * as model from "./js/FCMmodel"
import * as rf from "./js/FCMreference"
import * as funcs from "./js/FCMfuncs"

import { useModelStore } from "./stores/FCMstore.js"
const store = useModelStore()

import { usePersonalStore } from "./stores/FCMpersonal.js"
import ActionArea from "./components/ActionArea.vue"
const personal = usePersonalStore()

model.initGame()
watch(
	() => store.gameflow.phase,
	(phase) => {
		if (phase === rf.PHASE_GAME_OVER) personal.finishedGame = true
	}
)

const playerNames = computed(() => store.players.map((p) => p.displayName || p.name))
const statusBanner = computed(() => {
	const playerIndex = store.gameflow.turnOrder[0]
	const playerObj = playerIndex === undefined ? null : store.players[playerIndex]
	const isMyTurn = personal.canPlay() && !store.viewSettings.showReplay && !store.viewSettings.generatingReplay
	return {
		labels: getStatusBannerLabels(window.initData.locale, { turn: store.gameflow.turn }),
		phase: String(view.phaseStr(store.gameflow.phase) || "").trim(),
		isMyTurn,
		isGameOver: store.gameflow.phase === rf.PHASE_GAME_OVER,
		isReplay: store.viewSettings.showReplay || store.viewSettings.generatingReplay,
		player: !isMyTurn && playerObj ? { name: playerObj.displayName, background: personal.getCorrectedColourHexForRestoBorder(playerObj.colour) } : null,
	}
})

async function openReplaySince({ lastOwnIndex }) {
	if (personal.haltPlay || store.viewSettings.showGameLoader || store.viewSettings.performingRewind) return
	if (store.viewSettings.generatingReplay || store.viewSettings.showReplay) return
	store.replayResetData = funcs.simpleExportWholeFCMmodel()
	store.viewSettings.showReplay = true
	await replay.generateReplayData()
	if (store.replayData.length === 0) return
	const step = Math.max(0, Math.min(lastOwnIndex, store.replayData.length - 1))
	replay.goToReplayStep(step)
}

store.wholeTestResetData = funcs.simpleExportWholeFCMmodel()

watch(
	() => personal.prefersReducedMotion,
	(value) => document.body.classList.toggle("reduced-motion", value),
	{ immediate: true },
)

/********************************* */

// NB the "r = rotate" shortcut used to live here, but the whole branch was
// commented out and referred to store.context.itemBeingAddedRotation, which no
// longer exists. Rotation now lives where the buttons are - AddItemBox.vue, which
// has the per-item logic (2 vs 4 rotations, campaign orientation, re-highlighting).
document.addEventListener("keyup", function (event) {
	if (store.viewSettings.showChat) return
	const target = event.target
	if (target instanceof HTMLElement && (target.closest("input, textarea, select, [contenteditable='true']") || target.isContentEditable)) return
	if (event.key == "ArrowLeft") {
		// left arrow
		if (store.viewSettings.showReplay && !store.viewSettings.generatingReplay) replay.performStep(-1)
	} else if (event.key == "ArrowRight") {
		if (store.viewSettings.showReplay && !store.viewSettings.generatingReplay) replay.performStep(1)
	}
})
</script>

<template>
	<GameMessages top="124px" />
	<TopMenu />
	<GameStatusBanner v-bind="statusBanner" :is-busy="personal.haltPlay || store.viewSettings.showGameLoader || store.viewSettings.performingRewind" />
	<ReplaySinceBanner
		:is-busy="personal.haltPlay || store.viewSettings.showGameLoader || store.viewSettings.performingRewind"
		:history="store.computedHistory"
		:pov="personal.pov"
		:player-names="playerNames"
		:is-replay="store.viewSettings.showReplay || store.viewSettings.generatingReplay"
		:is-game-over="store.gameflow.phase === rf.PHASE_GAME_OVER"
		@open="openReplaySince" />
	<GameToast />

	<div
		id="wholeMiddleArea"
		:class="store.viewSettings.showReplay ? 'greyBackground' : 'normalBackground'">
		<transition name="fadeMainArea">
			<div id="boardContainer" v-if="!store.viewSettings.performingRewind">
				<div id="middle222">
					<transition name="slidePlayer">
						<PlayerDetails v-if="store.viewSettings.showingPlayerIndex >= 0" :playerIndexProp="store.viewSettings.showingPlayerIndex" />
					</transition>
					<TopMenuViews />
					<HistoryTab />

					<!-- NORMAL UI -->
					<ReplayArea v-if="store.viewSettings.generatingReplay || !store.viewSettings.replayAtBottom" />
					<template v-if="!store.viewSettings.generatingReplay">
						<div id="mainAreaLessHistory">
							<ActionArea />
							<MapArea />

							<template v-if="rf.DEBUG_USERS.includes(personal.name)">
								<DebugArea />
							</template>
						</div>
						<ReplayArea v-if="store.viewSettings.replayAtBottom && !store.viewSettings.generatingReplay" />
					</template>
				</div>
			</div>
		</transition>
	</div>

	<!-- Admin AI debugging: what the bot is deciding, and why -->
	<AIDebugPanel v-if="rf.DEBUG_USERS.includes(personal.name) && store.viewSettings.showAiDebug" />

	<FooterBar />

	<!-- Tutorial only: /FCM/tutorial/ sets window.initData.tutorial -->
	<TutorialPanel />
</template>

<style>
.slidePlayer-enter-active,
.slidePlayer-leave-active {
	transition: all 0.2s ease-in-out;
	height: 1000px;
	overflow: hidden;
}

.slidePlayer-enter-from,
.slidePlayer-leave-to {
	opacity: 0;
	height: 0px;
}

@font-face {
	font-family: "gonzo";
	src: url("/static/FCM/gonzo6.ttf") format("truetype");
	font-weight: normal;
	font-style: normal;
}

body {
	margin: 0px !important;
	background-color: #d4eafd;
	font-family: Arial, sans-serif;
	font-size: 16px;
}

#patternsSVG {
	height: 0px;
	margin: 0px;
	padding: 0px;
	position: absolute;
}

#playerTablePlusHexPiles {
	display: flex;
	flex-wrap: nowrap;
	width: 100%;
}

.topComponent {
	flex: 1 0 50%;
	min-width: fit-content;
	z-index: 1;
	border-bottom: 1px solid black;
}

#boardContainer {
	margin-top: 0px;
	margin-right: auto;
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
	-webkit-transition: all 0.2s ease-in-out;
	-moz-transition: all 0.2s ease-in-out;
	-ms-transition: all 0.2s ease-in-out;
	-o-transition: all 0.2s ease-in-out;
	transition: all 0.2s ease-in-out;
}

#wholeMiddleArea {
    width: 100%;
    text-align: center;
    min-height: 500px;
    min-width: 1050px;
}

#mainAreaLessHistory {
    min-height: 100px;
    min-width: 1050px;
}

.greyBackground {
	background-color: lightgray;
	transition: background-color 1s ease-in-out;
}

.normalBackground {
	background-color: #d4eafd;
	transition: background-color 1s ease-in-out;
}

.fadeMainArea-enter-active,
.fadeMainArea-leave-active {
	transition: opacity 0.5s ease-in-out;
}

.fadeMainArea-enter-from,
.fadeMainArea-leave-to {
	opacity: 0;
}

/** UNSCOPED CSS */
.mainEntryPlayer {
	color: white;
	font-weight: bolder;
	padding: 2px;
	border: 1px solid black;
	margin-right: 3px;
	display: inline-block;
	margin-top: 1px;
}

.mainEntryPlayerNewTurn {
	color: white;
	font-weight: bolder;
	padding: 2px;
	display: inline-block;
	margin: 0px;
}

.globalPlayerNameDiv {
	color: white;
	font-weight: bolder;
	padding: 0px;
	display: inline-block;
	margin: 0px;
	border: 1px solid black;
}

.mainEntryPlayer0 {
	background-color: #c597ae;
	color: white;
}

.mainEntryPlayer1 {
	background-color: white;
	color: #be3740;
}

.mainEntryPlayer2 {
	background-color: #86c7ca;
	color: black;
}

.mainEntryPlayer3 {
	background-color: #f89d8a;
	color: black;
}

.mainEntryPlayer4 {
	background-color: #85ae4f;
	color: black;
}

.mainEntryPlayer5 {
	background-color: #a2d8aa;
	color: black;
}

.actionsLineButton {
	margin: 10px;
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
#rewindErrorText {
	/*margin: 0;
    width: 100%;*/
	font-weight: bolder;
	/*text-align: center;*/
	background-color: lightgoldenrodyellow;
	color: darkred;
}

.startingOption {
	/*width: 50px;*/
	height: 50px;
	width: 50px;
	border-radius: 15px;
	margin: 2px;
	vertical-align: middle;
	line-height: 30px;
}

body.reduced-motion *,
body.reduced-motion *::before,
body.reduced-motion *::after {
	animation-duration: 0.01ms !important;
	animation-iteration-count: 1 !important;
	transition-duration: 0.01ms !important;
	scroll-behavior: auto !important;
}

/** UNIVERSAL CSS */
.distance {
	background-color: black;
	color: white;
}

.pricing {
	background-color: #f8a48c;
}

.hiring {
	background-color: #beb6b4;
}

.food {
	background-color: #8fa960;
}

.drink {
	background-color: #a4cf8a;
}

.restaurant {
	background-color: #b8312d;
}

.manager {
	background-color: #241e20;
}

.marketer {
	background-color: #87c2c8;
}

.waitress {
	background-color: #b492c4;
}
.delivery {
	background-color: #e98d2a;
}

.coffee {
	background-color: #a1cfa8;
}


</style>
