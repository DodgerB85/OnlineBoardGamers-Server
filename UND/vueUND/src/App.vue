<script setup>
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from "vue"
import { useI18n } from "vue-i18n"
import * as model from "./js/UNDmodel.js"
import * as rf from "./js/UNDreference.js"
import * as view from "./js/UNDview.js"
import * as controller from "./js/UNDcontroller.js"
import * as replay from "./js/UNDreplay.js"
import { useModelStore } from "./stores/UNDstore.js"
import { usePersonalStore } from "./stores/UNDpersonal.js"

import TopMenu from "./components/TopMenu.vue"
import TopMenuViews from "./components/TopMenuViews.vue"
import MapArea from "./components/MapArea.vue"
import HandArea from "./components/HandArea.vue"
import TableauPanel from "./components/TableauPanel.vue"
import ActionArea from "./components/ActionArea.vue"
import KickoutArea from "./components/KickoutArea.vue"
import HistoryTab from "./components/HistoryTab.vue"
import ReplayArea from "./components/ReplayArea.vue"
import EndedDialog from "./components/EndedDialog.vue"
import GameMessages from "./components/GameMessages.vue"
import CardInspector from "./components/CardInspector.vue"
import MissionStatus from "./components/MissionStatus.vue"
import FooterBar from "./components/FooterBar.vue"
import GameStatusBanner from "../../../Lobby/static/Lobby/common/GameStatusBanner.vue"
import { getStatusBannerLabels } from "../../../Lobby/static/Lobby/common/statusBannerLabels.js"

const freshGame = model.initGame()
const store = useModelStore()
const personal = usePersonalStore()
const { t } = useI18n()

const state = computed(() => {
	void store.version
	return store.game
})
const ended = computed(() => state.value?.phase === rf.PHASE.GAME_OVER || personal.finishedGame)
const historySlide = ref(false)
watch(
	() => store.viewSettings.showHistory,
	(open) => {
		if (!open) {
			historySlide.value = false
			return
		}
		nextTick(() => {
			const board = document.getElementById("undBoard")
			historySlide.value = !!board && board.getBoundingClientRect().left < 505
		})
	},
)

const activeSide = computed(() => state.value?.current ?? state.value?.active ?? 0)
const bottomSeat = computed(() => {
	if (!state.value) return 0
	if (personal.trainingGame) return state.value.pending ? state.value.pending.seat : state.value.current ?? state.value.active ?? 0
	if (personal.pov >= 0) return personal.pov
	return 0
})
const topSeat = computed(() => 1 - bottomSeat.value)

const waitingForTurn = computed(() => {
	if (store.viewSettings.showReplay) return true
	if (ended.value) return false
	if (personal.trainingGame) return false
	if (!state.value) return false
	if (state.value.pending) return !personal.controlsSeat(state.value.pending.seat)
	if (state.value.current === null || state.value.current === undefined) return false
	return !personal.controlsSeat(state.value.current)
})
const myTurn = computed(() => {
	if (!state.value || ended.value || store.viewSettings.showReplay) return false
	if (state.value.pending) return personal.controlsSeat(state.value.pending.seat)
	if (state.value.current === null || state.value.current === undefined) return false
	return personal.controlsSeat(state.value.current)
})
const phaseLabel = computed(() => view.phaseLabel(state.value?.phase))
const turnStatusText = computed(() => {
	if (!state.value || store.viewSettings.showReplay || ended.value) return ""
	if (myTurn.value) return view.actionTitleForStore(store)
	return view.statusActionTitle(store)
})
const statusBanner = computed(() => ({
	labels: getStatusBannerLabels(window.initData?.locale, { turn: state.value?.round ?? store.turn }),
	phase: phaseLabel.value,
	action: turnStatusText.value,
	isMyTurn: myTurn.value,
	isGameOver: ended.value && !store.viewSettings.showReplay,
	isReplay: store.viewSettings.showReplay,
	player:
		!myTurn.value && state.value && state.value.current !== null && state.value.current !== undefined
			? { name: view.seatLabel(state.value.current), background: view.seatColour(state.value.current) }
			: null,
}))

let kickoutTimer = null
onMounted(async () => {
	if (window.initData?.spoilerFree) replay.enterReplay()
	else {
		if (freshGame && personal.gameID >= 0 && personal.controlsSeat(0)) await controller.saveGameStart()
		await controller.startController()
	}
	if (!personal.finishedGame && !ended.value) {
		kickoutTimer = setInterval(() => {
			if (personal.finishedGame || ended.value) {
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
void t
</script>

<template>
	<CardInspector />
	<GameMessages />
	<TopMenu />
	<GameStatusBanner v-bind="statusBanner" />
	<div id="wholeMiddleArea" :class="[waitingForTurn ? 'greyBackground' : 'normalBackground']">
		<transition name="fadeMainArea">
			<div id="boardContainer" :class="{ slideRight: historySlide }">
				<div id="undMiddle">
					<TopMenuViews />
					<HistoryTab />
					<ReplayArea v-if="store.viewSettings.showReplay" />
					<div id="mainAreaLessHistory" :style="{ zoom: personal.zoom / 16 }">
						<KickoutArea />
						<EndedDialog v-if="state" />
						<div v-if="state" id="undBoard">
							<div id="mapColumn">
								<HandArea :seat="topSeat" compact />
								<MapArea />
								<HandArea :seat="bottomSeat" />
							</div>
							<div id="rightColumn">
								<ActionArea />
								<MissionStatus />
								<TableauPanel :seat="bottomSeat" />
								<TableauPanel :seat="topSeat" />
							</div>
						</div>
					</div>
				</div>
			</div>
		</transition>
	</div>
	<FooterBar />
</template>

<style>
#app { display: flex; flex-direction: column; min-height: 100vh; height: auto; }
body { margin: 0 !important; background-color: #d4eafd; font-family: Arial, sans-serif; font-size: 15px; }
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
.actionsLineButton:hover:enabled { background-color: lightgrey; }
.actionsLineButton:active:enabled { background-color: darkgrey; }
.actionsLineButton:focus-visible { outline: 2px solid #177daf; outline-offset: 2px; }
.actionsLineButton:disabled { opacity: 0.45; cursor: default; }
#wholeMiddleArea { flex: 1 0 auto; width: 100%; min-height: 500px; text-align: center; box-sizing: border-box; transition: background-color 1s ease-in-out; }
#boardContainer { margin: 0 auto 0 0; transition: margin-left 0.2s ease-in-out; }
#boardContainer.slideRight { margin-left: 505px; }
#undMiddle { padding: 4px 0 0; }
#mainAreaLessHistory { min-height: 100px; padding: 4px 8px 10px; }
#undBoard {
	display: flex;
	justify-content: center;
	align-items: flex-start;
	gap: 10px;
	flex-wrap: wrap;
}
#mapColumn { display: flex; flex-direction: column; align-items: center; gap: 4px; min-width: 0; }
#rightColumn { width: 340px; flex: 0 1 340px; display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.greyBackground { background-color: lightgray; }
.normalBackground { background-color: #d4eafd; }
.fadeMainArea-enter-active, .fadeMainArea-leave-active { transition: opacity 0.5s ease-in-out; }
.fadeMainArea-enter-from, .fadeMainArea-leave-to { opacity: 0; }
@media (prefers-reduced-motion: reduce) {
	#wholeMiddleArea { transition: background-color 1s; }
	#boardContainer { transition: none; }
	.fadeMainArea-enter-active, .fadeMainArea-leave-active { transition: none; }
}
</style>
