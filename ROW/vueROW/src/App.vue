<script setup>
import GameMessages from "./components/GameMessages.vue"
/**
 * main app file. Initialise the store/model here.
 */
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from "vue"
import { useI18n } from "vue-i18n"

import * as model from "./js/ROWmodel"
import * as rf from "./js/ROWreference"
import * as player from "./js/ROWplayer"
import * as view from "./js/ROWview"
import * as replay from "./js/ROWreplay"
import * as controller from "./js/ROWcontroller"

import TopMenu from "./components/TopMenu.vue"
import TopMenuViews from "./components/TopMenuViews.vue"
import ActionArea from "./components/ActionArea.vue"
import MapArea from "./components/MapArea.vue"
import BiddingArea from "./components/BiddingArea.vue"
import KickoutArea from "./components/KickoutArea.vue"
import PlayerTable from "./components/PlayerTable.vue"
import CattleMarket from "./components/CattleMarket.vue"
import ObjectivesMarket from "./components/ObjectivesMarket.vue"
import HistoryTab from "./components/HistoryTab.vue"
import ReplayArea from "./components/ReplayArea.vue"
import DebugArea from "./components/DebugArea.vue"
import FooterBar from "./components/FooterBar.vue"

import { useModelStore } from "./stores/ROWstore.js"
const store = useModelStore()

import { usePersonalStore } from "./stores/ROWpersonal.js"
const personal = usePersonalStore()
import GameStatusBanner from "../../../Lobby/static/Lobby/common/GameStatusBanner.vue"
import ReplaySinceBanner from "../../../Lobby/static/Lobby/common/ReplaySinceBanner.vue"
import { getStatusBannerLabels } from "../../../Lobby/static/Lobby/common/statusBannerLabels.js"

model.initGame()
replay.setOnReplayExit(() => { void controller.reloadFromServer() })
watch(
	() => !!store.game?.isEnded?.(),
	(ended) => { if (ended) personal.finishedGame = true },
)
const historySlide = ref(false)
watch(
	() => store.viewSettings.showHistory,
	(open) => {
		if (!open) {
			historySlide.value = false
			return
		}
		nextTick(() => {
			const board = document.getElementById("boardContainer")
			historySlide.value = !!board && board.getBoundingClientRect().left < 505
		})
	},
)

const { t } = useI18n()
const boardPlayers = computed(() => player.boardPlayersOrder())
const showDebug = computed(() => rf.DEBUG_USERS.includes(personal.name))
const waitingForTurn = computed(() => {
	if (store.viewSettings.showReplay) return true
	if (store.game?.isEnded()) return false
	if (personal.canPlay(store.currentPlayer) || personal.pov < 0) return false
	return store.currentPlayer !== personal.name
})
const myTurn = computed(() => personal.canPlay(store.currentPlayer) && !store.viewSettings.showReplay && !store.viewSettings.performingRewind && !store.game?.isEnded())
const actingPlayer = computed(() => store.state?.players.find((p) => p.name === store.currentPlayer) ?? null)
const turnStatusText = computed(() => {
	if (store.viewSettings.showReplay || store.game?.isEnded()) return ""
	return view.actionPanelTitle(store)
})
const phaseLabel = computed(() => {
	if (store.game?.isEnded()) return t("row.status.gameOver")
	if (store.state?.status === rf.Status.BIDDING) return t("row.bidding.title")
	return t("row.status.playing")
})
const statusBanner = computed(() => ({
	labels: getStatusBannerLabels(window.initData.locale, { turn: store.turn }),
	phase: phaseLabel.value,
	action: turnStatusText.value,
	isMyTurn: myTurn.value,
	isGameOver: !store.viewSettings.showReplay && !!store.game?.isEnded(),
	isReplay: store.viewSettings.showReplay,
	player: !myTurn.value && actingPlayer.value ? { name: view.displayName(actingPlayer.value.name), background: view.displayColour(actingPlayer.value) } : null,
}))

const canReplay = computed(() => replay.canReplay())
const replayPlayerNames = computed(() => {
	const names = Array.isArray(window.initData?.playerNames) && window.initData.playerNames.length
		? window.initData.playerNames
		: store.state?.players?.map((p) => p.name) ?? []
	return names.map((name) => view.displayName(name))
})
async function openSinceReplay({ lastOwnIndex }) {
	if (personal.haltPlay || store.saving || store.viewSettings.performingRewind) return
	if (store.viewSettings.generatingReplay || store.viewSettings.showReplay || !canReplay.value) return
	await replay.enterReplay()
	if (store.viewSettings.showReplay) replay.goToHistoryStep(lastOwnIndex)
}

let kickoutTimer = null
onMounted(() => {
	if (window.initData?.spoilerFree) replay.enterReplay()
	if (!personal.finishedGame && !store.game?.isEnded?.()) {
		kickoutTimer = setInterval(() => {
			if (personal.finishedGame || store.game?.isEnded?.()) {
				clearInterval(kickoutTimer)
				kickoutTimer = null
				return
			}
			if (personal.secondsToNextKickout > 0) personal.secondsToNextKickout--
		}, 1000)
	}
})
onUnmounted(() => {
	if (kickoutTimer) clearInterval(kickoutTimer)
})
</script>

<template>
	<GameMessages />
	<TopMenu />
	<GameStatusBanner v-bind="statusBanner" :is-busy="personal.haltPlay || store.saving || store.viewSettings.performingRewind" />
	<ReplaySinceBanner
		:is-busy="personal.haltPlay || store.saving || store.viewSettings.performingRewind"
		:history="store.history"
		:pov="personal.pov"
		:player-names="replayPlayerNames"
		:disabled="!canReplay"
		:is-replay="statusBanner.isReplay"
		:is-game-over="statusBanner.isGameOver"
		@open="openSinceReplay"
	/>

	<div id="wholeMiddleArea" :class="[waitingForTurn ? 'greyBackground' : 'normalBackground']">
		<transition name="fadeMainArea">
			<div id="boardContainer" :class="{ slideRight: historySlide }" v-if="!store.viewSettings.performingRewind">
				<div id="middle">
					<TopMenuViews />
					<HistoryTab />

					<ReplayArea v-if="store.viewSettings.showReplay || store.viewSettings.generatingReplay" />

					<div id="mainAreaLessHistory" :style="{ zoom: personal.zoom / 16 }">
						<BiddingArea />
						<KickoutArea />
						<ActionArea />

						<div id="rowBoard">
							<div id="leftColumn">
								<MapArea />
								<CattleMarket />
								<ObjectivesMarket />
							</div>
							<div id="playerBoards">
								<PlayerTable v-for="p in boardPlayers" :key="p" :playerName="p" />
							</div>
						</div>

						<DebugArea v-if="showDebug" />
					</div>
				</div>
			</div>
		</transition>
	</div>

	<FooterBar />
</template>

<style>
#app {
	display: flex;
	flex-direction: column;
	min-height: 100vh;
	height: auto;
}

body {
	margin: 0 !important;
	background-color: #d4eafd;
	font-family: Arial, sans-serif;
	font-size: 15px;
}


/* Site action-button style: URR's refinement of WEB's .actionsLineButton. */
.actionsLineButton {
	box-sizing: border-box;
	min-height: 34px;
	width: fit-content;
	padding: 5px;
	border: 2px solid green;
	border-radius: 5px;
	background: #fffdf4;
	color: #302f27;
	font: inherit;
	font-weight: bolder;
	line-height: 1.2;
	cursor: pointer;
}
.actionsLineButton:hover:enabled {
	background-color: lightgrey;
}
.actionsLineButton:active:enabled {
	background-color: darkgrey;
}
.actionsLineButton:focus-visible {
	outline: 2px solid #177daf;
	outline-offset: 2px;
}
.actionsLineButton:disabled {
	opacity: 0.45;
	cursor: default;
}

#wholeMiddleArea {
	flex: 1 0 auto;
	width: 100%;
	min-height: 500px;
	text-align: center;
	box-sizing: border-box;
	transition: background-color 1s ease-in-out;
}

#boardContainer {
	margin: 0 auto 0 0;
	transition: margin-left 0.2s ease-in-out;
}

#boardContainer.slideRight {
	margin-left: 505px;
}

#mainAreaLessHistory {
	min-height: 100px;
}

#rowBoard {
	display: flex;
	flex-wrap: wrap;
	justify-content: center;
	align-items: flex-start;
	gap: 4px;
}

#leftColumn {
	display: flex;
	flex-direction: column;
	align-items: center;
	flex: 0 1 780px;
	min-width: 0;
}

#playerBoards {
	display: flex;
	flex-direction: column;
	align-items: center;
	flex: 1 1 360px;
	min-width: 300px;
	max-width: 46%;
}

.greyBackground {
	background-color: lightgray;
}

.normalBackground {
	background-color: #d4eafd;
}

.fadeMainArea-enter-active,
.fadeMainArea-leave-active {
	transition: opacity 0.5s ease-in-out;
}

@media (prefers-reduced-motion: reduce) {
	#wholeMiddleArea {
		transition: background-color 1s;
	}
	#boardContainer {
		transition: none;
	}
}

.fadeMainArea-enter-from,
.fadeMainArea-leave-to {
	opacity: 0;
}
</style>
