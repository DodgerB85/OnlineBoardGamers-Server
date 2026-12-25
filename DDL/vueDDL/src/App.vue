<script setup>
import GameMessages from "./components/GameMessages.vue"
import { computed, onMounted, onUnmounted, watch } from "vue"
import * as model from "./js/DDLmodel"
import * as controller from "./js/DDLcontroller"
import * as IO from "./backend/DDL_IO"
import * as WS from "./backend/DDLwebsocket"
import * as view from "./js/DDLview"
import * as rf from "./js/DDLreference"
import GameStatusBanner from "../../../Lobby/static/Lobby/common/GameStatusBanner.vue"
import { getStatusBannerLabels } from "../../../Lobby/static/Lobby/common/statusBannerLabels.js"

import TopMenu from "./components/TopMenu.vue"
import TopMenuViews from "./components/TopMenuViews.vue"
import FooterBar from "./components/FooterBar.vue"
import MapArea from "./components/MapArea.vue"
import PlayerTable from "./components/PlayerTable.vue"
import ShipPanel from "./components/ShipPanel.vue"
import ActionPanel from "./components/ActionPanel.vue"
import DebugArea from "./components/DebugArea.vue"
import HistoryTab from "./components/HistoryTab.vue"
import ReplayArea from "./components/ReplayArea.vue"
import GameOverPanel from "./components/GameOverPanel.vue"
import AuctionModal from "./components/AuctionModal.vue"
import TradeModal from "./components/TradeModal.vue"
import DiscardModal from "./components/DiscardModal.vue"
import GearPickerModal from "./components/GearPickerModal.vue"

import { useModelStore } from "./stores/DDLstore.js"
import { usePersonalStore } from "./stores/DDLpersonal.js"
const store = useModelStore()
const personal = usePersonalStore()

const OFFLINE_POLL_MS = 15000
const POLL_TICK_MS = 5000

model.initGame()
watch(
	() => store.gameflow.phase,
	(phase) => {
		if (phase === rf.PHASE_GAME_OVER) personal.finishedGame = true
	}
)
if (window.initData?.spoilerFree) store.viewSettings.showReplay = true
controller.startPlayerTurn()

let pollTimer = null
let kickoutTimer = null
let lastDataPoll = 0

const isPracticeGame = computed(() => !!(personal.trainingGame || personal.trainingOwner === true))

function isSocketConnected() {
	return personal.WSstatus === "WSconnected" && personal.liveWS !== false
}

function poll() {
	// A queued collect keeps the game moving while this page is open, so the
	// pre-order is checked on the same clock as the data poll.
	controller.maybeRunCollectQueue()
	if (personal.pov < 0 || personal.finishedGame || personal.haltPlay || store.viewSettings.showReplay) return
	if (store.gameflow.phase === rf.PHASE_SETUP && store.gameflow.setup.auction && !store.gameflow.setup.auctionResolved) {
		controller.pollAuction()
		return
	}
	// The websocket pushes updates and catches up on open/reconnect; HTTP
	// polling is only a slow fallback while the socket is offline.
	if (isSocketConnected()) return
	const now = Date.now()
	if (lastDataPoll && now - lastDataPoll < OFFLINE_POLL_MS) return
	lastDataPoll = now
	IO.checkForLatestData()
}

watch(
	() => personal.WSstatus,
	(status) => {
		if (status === "WSconnected") lastDataPoll = 0
	}
)

onMounted(() => {
	// Anonymous spectators (pov -99) have no account to save or poll with; the
	// page they loaded already holds the state. Practice games skip the socket
	// and fall back to the slow offline poll.
	if (personal.pov >= -9 && !isPracticeGame.value && !window.initData?.spoilerFree) WS.StartWebSocket()
	pollTimer = setInterval(poll, POLL_TICK_MS)
	if (!personal.finishedGame) {
		kickoutTimer = setInterval(() => {
			if (personal.finishedGame) {
				clearInterval(kickoutTimer)
				kickoutTimer = null
				return
			}
			// Keep counting below zero: flex-time countdowns continue past the
			// regular kickout timer's zero until the next player moves.
			if (typeof personal.secondsToNextKickout === "number") personal.secondsToNextKickout -= 1
		}, 1000)
	}
})
onUnmounted(() => {
	if (pollTimer) clearInterval(pollTimer)
	if (kickoutTimer) clearInterval(kickoutTimer)
})

function showDebug() {
	return personal.name === "admin" || rf.SUPER_USERS.includes(personal.name)
}

// Grey while a seated player waits for another player's turn and while replaying.
// Your turn, spectators, practice games and the game-over screen stay blue.
const waitingForTurn = computed(() => {
	if (store.viewSettings.showReplay) return true
	if (personal.pov < 0 || personal.trainingGame) return false
	if (store.gameflow.phase === rf.PHASE_GAME_OVER) return false
	return personal.pov !== store.gameflow.turnOrder[0]
})

const isGameOverView = computed(() => store.gameflow.phase === rf.PHASE_GAME_OVER && !store.viewSettings.showReplay)

const actionTitleText = computed(() => {
	const title = view.actionTitle(store)
	if (typeof title === "string") return title
	if (title && typeof title === "object") return title.title || title.instruction || ""
	return ""
})

const statusBanner = computed(() => {
	const playerObj = controller.currentPlayerObj()
	const isMyTurn = personal.hasTurnControl()
	return {
		labels: getStatusBannerLabels(window.initData.locale, { turn: store.gameflow.turn }),
		phase: view.phaseStr(store.gameflow.phase),
		action: actionTitleText.value,
		isMyTurn,
		isGameOver: store.gameflow.phase === rf.PHASE_GAME_OVER,
		isReplay: store.viewSettings.showReplay,
		player: !isMyTurn && playerObj ? { name: playerObj.displayName, background: personal.getCorrectedColourHex(playerObj.colour) } : null,
	}
})
</script>

<template>
	<GameMessages />
	<TopMenu />
	<GameStatusBanner v-bind="statusBanner" />
	<div id="wholeMiddleArea" :class="{ greyBackground: waitingForTurn, gameOverBackground: isGameOverView }">
		<TopMenuViews />
		<HistoryTab />
		<ReplayArea v-if="store.viewSettings.showReplay" />
		<div id="mainAreaLessHistory" :class="{ slideRight: store.viewSettings.showHistory, gameOverMode: isGameOverView }">
			<GameOverPanel v-if="isGameOverView" />
			<template v-else>
				<PlayerTable />
				<div class="gameArea">
					<div class="boardRow">
						<div class="turnColumn">
							<ShipPanel />
							<ActionPanel v-if="store.gameflow.phase !== rf.PHASE_GAME_OVER" />
						</div>
						<div class="boardColumn">
							<MapArea />
						</div>
					</div>
				</div>
			</template>
			<DebugArea v-if="showDebug()" />
		</div>
	</div>
	<FooterBar />

	<AuctionModal />
	<TradeModal />
	<DiscardModal />
	<GearPickerModal />

	<div id="loaderOverlay" v-if="store.viewSettings.showLoader">
		<div id="loadingText">{{ $t("app.loading") }}</div>
	</div>
</template>

<style>
body {
	margin: 0px !important;
	background-color: #d4eafd;
	font-family: Arial, sans-serif;
	font-size: 16px;
	width: 100%;
}
#wholeMiddleArea {
	width: 100%;
	text-align: center;
	min-height: 500px;
	background-color: #d4eafd;
	transition: background-color 1s;
}
#wholeMiddleArea.greyBackground { background-color: lightgray; }
#wholeMiddleArea.gameOverBackground { background-color: #e7f2fc; }
#mainAreaLessHistory {
	min-height: 60px;
	transition: margin-left .2s, width .2s;
}
#mainAreaLessHistory.gameOverMode { padding-top: 10px; box-sizing: border-box; }
@media (min-width: 1150px) {
	#mainAreaLessHistory.slideRight { margin-left: 370px; width: calc(100% - 370px); }
}
@media (prefers-reduced-motion: reduce) {
	#mainAreaLessHistory, #wholeMiddleArea { transition: none; }
}
.gameArea {
	display: flex;
	flex-direction: column;
	align-items: stretch;
	gap: 8px;
	margin: 4px auto 12px auto;
	width: 100%;
	max-width: 1696px;
	box-sizing: border-box;
	padding: 0 16px;
}
.boardRow {
	display: flex;
	gap: 12px;
	align-items: flex-start;
	min-width: 0;
}
.turnColumn { width: 320px; flex: 0 0 320px; display: flex; flex-direction: column; gap: 8px; }
.boardColumn { flex: 1 1 auto; min-width: 0; }
#loaderOverlay {
	position: fixed;
	inset: 0;
	background: rgba(255, 255, 255, 0.6);
	z-index: 9999;
}
#loaderOverlay #loadingText {
	position: absolute;
	top: 50%;
	left: 50%;
	transform: translate(-50%, -50%);
	font-size: 36px;
}
.actionsLineButton {
	margin: 10px;
	width: fit-content;
	border: 2px solid green;
	border-radius: 5px;
	font-weight: bolder;
	padding: 5px;
	cursor: pointer;
	background-color: #f7fff7;
}
.actionsLineButton:hover:enabled { background-color: lightgrey; }
.actionsLineButton:active:enabled { background-color: darkgray; }
.actionsLineButton:disabled { background-color: darkgray; cursor: default; }
.errorText {
	width: 100%;
	font-weight: bolder;
	text-align: center;
	background-color: lightgoldenrodyellow;
	color: darkred;
	padding: 4px;
}
.successText {
	width: 100%;
	font-weight: bolder;
	text-align: center;
	color: darkgreen;
	padding: 4px;
}
</style>
