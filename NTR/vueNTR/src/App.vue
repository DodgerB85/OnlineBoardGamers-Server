<script setup>
import GameMessages from "./components/GameMessages.vue"
/**
 * Napoleon's Triumph - Main App Component
 * 
 * Game phases:
 * - Round X - Allied Turn (phase 0)
 * - Round X - French Turn (phase 1)
 * - Game Over (phase 2)
 * 
 * Max 10 rounds. Victory by demoralization or territorial objectives.
 */

import TopMenu from "./components/TopMenu.vue"
import TopMenuViews from "./components/TopMenuViews.vue"
import HistoryTab from "./components/HistoryTab.vue"
import ReplayArea from "./components/ReplayArea.vue"
import FooterBar from "./components/FooterBar.vue"
import KickoutArea from "./components/KickoutArea.vue"
import MapArea from "./components/MapArea.vue"
import ActionArea from "./components/ActionArea.vue"
import PlayerTable from "./components/PlayerTable.vue"
import InspectorPanel from "./components/InspectorPanel.vue"

import { computed, onMounted, onUnmounted } from "vue"
import GameStatusBanner from "../../../Lobby/static/Lobby/common/GameStatusBanner.vue"
import { getStatusBannerLabels } from "../../../Lobby/static/Lobby/common/statusBannerLabels.js"

import { useModelStore } from "./stores/NTRstore.js"
import i18n from "./i18n"
const store = useModelStore()

import { usePersonalStore } from "./stores/NTRpersonal.js"
const personal = usePersonalStore()

import * as model from "./js/NTRmodel"
import * as view from "./js/NTRview"
import * as IO from "./backend/NTR_IO"
import { socketOpen, startWebSocket } from "./backend/NTRwebsocket"
import * as replay from "./js/NTRreplay"
import { stepKey } from "./js/NTRui"

store.displayNames = JSON.parse(window.initData.startingMap || "{}").displayNames ?? {}
store.winnerSeats = window.initData.winnerSeats
store.kickoutFlexiData = window.initData.KickoutFlexiDataArray
model.initGame()
replay.initReplay()

const statusBanner = computed(() => {
	const names = store.activeSeats.map((seat) => store.players[seat].name).join(", ")
	const isGameOver = store.isGameOver
	const baseLabels = getStatusBannerLabels(window.initData.locale, { turn: store.turn })
	return {
		labels: store.isPregame ? { ...baseLabels, turn: "" } : baseLabels,
		phase: store.isPregame ? i18n.global.t("phases.pregame") : view.phaseLabel(store.phase),
		action: store.engineState ? i18n.global.t(stepKey(store.engineState)) : "",
		isMyTurn: store.myMove,
		isGameOver,
		isReplay: store.viewSettings.showReplay,
		player: !store.myMove && !isGameOver && names ? { name: names, background: view.getPhaseColor(store.phase) } : null,
	}
})

// vueWEB's page colours: light blue normally, grey while watching a replay or waiting for another player's move.
const waitingForTurn = computed(() => store.viewSettings.showReplay || (store.pov >= 0 && !store.practice && !store.isGameOver && !store.myMove))
const hasUnsavedTurn = () => !store.isGameOver && !store.viewSettings.showReplay && store.actions.length > store.savedActions
const warnUnsaved = (event) => {
  if (!hasUnsavedTurn()) return
  event.preventDefault()
  event.returnValue = ''
}

let pollTimer = null
let kickoutTimer = null
onMounted(() => {
  startWebSocket()
  window.addEventListener('beforeunload', warnUnsaved)
  // Other players' moves arrive over the socket; poll only while it is down.
  pollTimer = setInterval(() => {
    if (!document.hidden && !socketOpen()) IO.checkForLatestData()
  }, IO.POLL_INTERVAL_MS)
  if (!store.isGameOver) {
    kickoutTimer = setInterval(() => {
      if (store.isGameOver) {
        clearInterval(kickoutTimer)
        kickoutTimer = null
        return
      }
      store.secondsToNextKickout--
      // The deadline passed while watching (live games allow 10 seconds more): ask the server whether a kickout is due.
      if (store.secondsToNextKickout === -12 && store.pov >= 0 && !store.practice) IO.checkForLatestData()
    }, 1000)
  }
})
onUnmounted(() => {
  if (pollTimer) clearInterval(pollTimer)
  if (kickoutTimer) clearInterval(kickoutTimer)
  window.removeEventListener('beforeunload', warnUnsaved)
})

/********************************* */

if (!IO.SUPER_USERS.includes(personal.name)) {
  window.addEventListener("contextmenu", (e) => {
    e.preventDefault()
    e.stopPropagation()
    e.stopImmediatePropagation()
    return false
  })
}

document.addEventListener("keyup", function (event) {
  if (store.viewSettings.showChat) return
  const target = event.target
  if (target instanceof HTMLElement && (target.closest("input, textarea, select, [contenteditable='true']") || target.isContentEditable)) return
  else if (event.key == "ArrowLeft") {
    if (store.viewSettings.showReplay && !store.viewSettings.generatingReplay) replay.performStep(-1)
  } else if (event.key == "ArrowRight") {
    if (store.viewSettings.showReplay && !store.viewSettings.generatingReplay) replay.performStep(1)
  }
})
</script>

<template>
	<GameMessages top="calc(var(--ntr-menu-height, 60px) + 4px)" />
	<TopMenu />
	<GameStatusBanner v-bind="statusBanner" />
	<div id="wholeMiddleArea" :class="{ historyOpen: store.viewSettings.showHistory, greyBackground: waitingForTurn, normalBackground: !waitingForTurn }">
		<TopMenuViews />
		<HistoryTab />
		<div id="gameArea">
			<KickoutArea />
			<ReplayArea />
			<div id="mainAreaLessHistory">
				<ActionArea />
				<div class="mapColumn"><MapArea /></div>
				<div class="sideColumn">
					<PlayerTable />
					<InspectorPanel />
				</div>
			</div>
		</div>
	</div>
	<FooterBar />

	<div id="loaderOverlay" v-if="store.viewSettings.showLoader" role="status">
		<div id="loadingText">{{ $t("app.loading") }}<br /><img :src="view.getImage('loading-bar-black')" alt="" /></div>
	</div>
</template>

<style>
body {
	margin: 0px !important;
	background-color: #d4eafd;
	font-family: Arial, sans-serif;
	font-size: 16px;
}

#app { display: flex; flex-direction: column; min-height: 100vh; }
#app > #footer { flex-shrink: 0; }

#wholeMiddleArea {
	flex: 1 0 auto;
	width: 100%;
	text-align: center;
	min-height: 500px;
}

.normalBackground { background-color: #d4eafd; transition: background-color 1s ease-in-out; }
.greyBackground { background-color: lightgray; transition: background-color 1s ease-in-out; }

#gameArea { width: 100%; transition: margin-left .5s ease-in-out; }
.historyOpen #gameArea { margin-left: 462px; width: calc(100% - 462px); }

#mainAreaLessHistory {
	/* the whole board (5100 x 6600) fills the window height; the footer follows below */
	--map-height: clamp(480px, calc(100vh - 104px), 1000px);
	display: flex;
	flex-wrap: wrap;
	justify-content: center;
	align-items: flex-start;
	gap: 10px;
	box-sizing: border-box;
	margin: 0 auto;
	padding: 8px 12px 12px;
}

.mapColumn { flex: none; width: calc(var(--map-height) * 0.7727); }

.sideColumn { flex: 0 1 290px; min-width: 230px; width: 290px; display: flex; flex-direction: column; gap: 10px; }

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

/* Panel controls keep URR's compact site look; :where() keeps the base rule below component-specific classes. */
:where(#app, dialog) :where(button:not(.topMenuItem):not(.actionsLineButton)) { box-sizing: border-box; min-height: 34px; padding: 5px 8px; border: 1px solid #998a67; border-radius: 3px; background: #fffdf4; color: #302f27; font-family: Arial, sans-serif; font-size: 16px; font-weight: 400; line-height: 1.2; opacity: 1; cursor: pointer; }
:where(#app, dialog) :where(button:not(.topMenuItem):not(.actionsLineButton):hover:enabled) { background: #f1e9d7; border-color: #756440; }
:where(#app, dialog) :where(button:not(.topMenuItem):not(.actionsLineButton):focus-visible) { outline: 2px solid #177daf; outline-offset: 2px; }
:where(#app, dialog) :where(button:not(.topMenuItem):not(.actionsLineButton):is([aria-pressed=true], [aria-current], .current, .selected)) { background: #e1edf5; border-color: #177daf; }
:where(#app, dialog) :where(button:not(.topMenuItem):not(.actionsLineButton):disabled) { opacity: .45; cursor: default; }

.actionsLineButton {
	margin: 10px;
	width: fit-content;
	border: 2px solid green;
	border-radius: 5px;
	font-weight: bolder;
	padding: 5px;
	color: #302f27;
}
.actionsLineButton:disabled { opacity: .45; cursor: default; }
.actionsLineButton:hover:enabled { background-color: lightgrey; }
.actionsLineButton:active { background-color: darkgrey; }
</style>
