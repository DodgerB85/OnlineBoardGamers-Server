<script setup>
import GameMessages from "./components/GameMessages.vue"
import { computed, nextTick, onMounted, onBeforeUnmount, ref, watch } from "vue"
import { useI18n } from "vue-i18n"
import * as model from "./js/URRmodel"
import * as rf from "./js/URRreference"
import * as view from "./js/URRview"
import { actionPanelGame } from "./js/URRturnDraft.js"
import * as IO from "./backend/URR_IO"
import * as WS from "./backend/URRwebsocket"
import * as rules from "./js/URRrules"
import * as controller from "./js/URRcontroller"
import * as assets from "./js/URRassets"
import { MAP_WIDTH, MAP_HEIGHT } from "./js/URRboardDisplay"
import GameStatusBanner from "../../../Lobby/static/Lobby/common/GameStatusBanner.vue"
import ReplaySinceBanner from "../../../Lobby/static/Lobby/common/ReplaySinceBanner.vue"
import { getStatusBannerLabels } from "../../../Lobby/static/Lobby/common/statusBannerLabels.js"

import PlayerMarker from "./components/PlayerMarker.vue"
import TopMenu from "./components/TopMenu.vue"
import TopMenuViews from "./components/TopMenuViews.vue"
import FooterBar from "./components/FooterBar.vue"
import MapArea from "./components/MapArea.vue"
import GameOverview from "./components/GameOverview.vue"
import DevelopmentProgress from "./components/DevelopmentProgress.vue"
import TurnOrder from "./components/TurnOrder.vue"
import TurnControls from "./components/TurnControls.vue"
import AutoPassToggle from "./components/AutoPassToggle.vue"
import GameActions from "./components/GameActions.vue"
import KickoutDialog from "./components/KickoutDialog.vue"
import WaterForecastPanel from "./components/WaterForecastPanel.vue"
import StateStrip from "./components/StateStrip.vue"
import PlayerHoldings from "./components/PlayerHoldings.vue"
import EquipmentSupply from "./components/EquipmentSupply.vue"
import TerrainMarket from "./components/TerrainMarket.vue"
import NationMarket from "./components/NationMarket.vue"
import DebugArea from "./components/DebugArea.vue"
import HistoryTab from "./components/HistoryTab.vue"
import ReplayArea from "./components/ReplayArea.vue"

import { useModelStore } from "./stores/URRstore.js"
import { usePersonalStore } from "./stores/URRpersonal.js"
import { useWaterForecastStore } from "./stores/URRwaterForecast.js"
const store = useModelStore()
const personal = usePersonalStore()
const forecast = useWaterForecastStore()
const { t } = useI18n()

const isWelcomeDismissed = ref(false)
const isNationDivision = computed(() => (store.turnDraft.ready ? store.turnDraft.start.state.gameflow.phase : store.gameflow.phase) === rf.PHASE_DIVIDING_NATIONS && !store.viewSettings.showReplay)
const mapPreview = ref(null)
const isMapPreviewOpen = ref(false)
function openMapPreview() {
	mapPreview.value.showModal()
	isMapPreviewOpen.value = true
}
function closeMapPreview() {
	mapPreview.value.close()
	isMapPreviewOpen.value = false
}
watch(isNationDivision, () => { if (isMapPreviewOpen.value) closeMapPreview() })
const map = ref(null)
const holdings = ref(null)
const statusPanels = ref(null)
const selectedArea = ref(null)
const gameActions = ref(null)
const mapAction = ref(null)
watch(() => store.gameflow.phase === rf.PHASE_SETTLEMENT, (isTradingLand) => { store.viewSettings.showLandPrices = isTradingLand }, { immediate: true })
const actionTargets = ref([])
const removalArea = ref(null)
const landDraft = ref(null)
const turnAction = ref(null)
const canalPath = ref([])
const digCapacity = ref(null)
const mainArea = ref(null)
const boardBaseWidth = ref(640)
const MIN_BOARD_WIDTH = 460
const MAX_BOARD_WIDTH = 1800
let boardObserver = null

// Side panels stay in view while the page scrolls, below the sticky replay bar; a panel taller than the window pins its bottom edge instead.
function stickPanels() {
	const replayBar = document.getElementById("replayArea")
	const top = replayBar ? replayBar.offsetHeight + 12 : 12
	for (const panel of mainArea.value.querySelectorAll(":scope > aside")) panel.style.top = `${Math.min(top, window.innerHeight - panel.offsetHeight - 12)}px`
}

function resizeBoard() {
	const area = mainArea.value
	stickPanels()
	if (isNationDivision.value) return
	const styles = getComputedStyle(area)
	const padding = parseFloat(styles.paddingLeft) + parseFloat(styles.paddingRight)
	const sidebars = [...area.querySelectorAll(":scope > aside")]
	const availableWidth = area.clientWidth - padding - sidebars.reduce((width, sidebar) => width + sidebar.offsetWidth, 0) - sidebars.length * parseFloat(styles.gap)
	// The map takes all the width the side panels leave, so nothing is wasted left or right.
	// ...but never taller than the window.
	const fit = Math.round(Math.max(MIN_BOARD_WIDTH, Math.min(MAX_BOARD_WIDTH, availableWidth, window.innerHeight * (MAP_WIDTH / MAP_HEIGHT))))
	if (fit !== boardBaseWidth.value) boardBaseWidth.value = fit
}
watch(() => store.viewSettings.showReplay, stickPanels, { flush: "post" })

model.initGame()
if (window.initData?.spoilerFree) store.viewSettings.showReplay = true
controller.startPlayerTurn()
watch(
	() => store.gameflow.phase,
	(phase) => {
		if (phase === rf.PHASE_GAME_OVER && !store.viewSettings.showReplay) personal.finishedGame = true
	}
)
let kickoutTimer = null
onMounted(() => {
	boardObserver = new ResizeObserver(resizeBoard)
	boardObserver.observe(mainArea.value)
	for (const panel of mainArea.value.querySelectorAll(":scope > aside")) boardObserver.observe(panel)
	window.addEventListener("resize", resizeBoard)
	if (personal.gameID === undefined || personal.pov < -9) return
	// A game left with fewer than two players before this rule existed finishes on load, so persist it once.
	if (!personal.haltPlay && personal.pov >= 0 && store.gameflow.phase === rf.PHASE_GAME_OVER && !personal.finishedGame) {
		personal.finishedGame = true
		IO.saveGame(false)
	}
	if (!window.initData?.spoilerFree) WS.StartWebSocket()
	if (!personal.finishedGame) {
		kickoutTimer = window.setInterval(() => {
			if (personal.finishedGame) {
				window.clearInterval(kickoutTimer)
				kickoutTimer = null
				return
			}
			if (personal.secondsToNextKickout > 0) personal.secondsToNextKickout--
		}, 1000)
	}
})
onBeforeUnmount(() => {
	window.clearInterval(kickoutTimer)
	boardObserver.disconnect()
	window.removeEventListener("resize", resizeBoard)
})
const waitingPlayerIndex = computed(() => {
	if (personal.haltPlay || personal.canPlay() || store.gameflow.phase === rf.PHASE_GAME_OVER) return null
	return view.displayedTurnOrder(store)[0] ?? null
})
// vueWEB's page colours: light blue normally, grey while watching a replay or waiting for another player's move.
const waitingForTurn = computed(() => {
	if (store.viewSettings.showReplay) return true
	const acting = view.displayedTurnOrder(store)[0]
	return acting !== undefined && !personal.trainingGame && personal.pov >= 0 && store.gameflow.phase !== rf.PHASE_GAME_OVER && personal.pov !== acting
})
const actingPlayer = computed(() => store.turnDraft.ready ? store.turnDraft.player : view.displayedTurnOrder(store)[0])
// Spectators and waiting players see the status, but only the acting player gets the controls.
const controlsForViewer = computed(() => {
	if (store.viewSettings.showReplay || store.gameflow.phase === rf.PHASE_GAME_OVER) return false
	if (personal.pov < 0 || store.players[personal.pov]?.isMissing) return false
	return personal.trainingGame || personal.pov === actingPlayer.value
})
const actingState = computed(() => {
	const game = actionPanelGame(store)
	return game.gameflow.phase === rf.PHASE_DEVELOPMENT ? view.currentStateId(game) : null
})
const actingLabel = computed(() => {
	if (store.turnDraft.ready) return t("app.reviewing")
	if (store.gameflow.phase === rf.PHASE_GAME_OVER) return ""
	if (store.gameflow.pendingOffer) return t("app.responding")
	if (store.gameflow.developmentStep === "betweenStates") return t("app.nextStep")
	if (store.gameflow.turnOrder[0] === undefined) return t("app.automaticResolution")
	return ""
})
const statusBanner = computed(() => {
	const playerIndex = actingPlayer.value
	const playerObj = playerIndex === undefined ? null : store.players[playerIndex]
	return {
		labels: getStatusBannerLabels(window.initData.locale, { turn: store.gameflow.turn }),
		phase: view.phaseStr(store.gameflow.phase),
		action: actionPanelTitle.value,
		isMyTurn: personal.canPlay() && !store.viewSettings.showReplay,
		isGameOver: store.gameflow.phase === rf.PHASE_GAME_OVER,
		isReplay: store.viewSettings.showReplay,
		player: !personal.canPlay() && playerObj ? { name: playerObj.displayName, background: personal.getCorrectedColourHex(playerObj.colour) } : null,
	}
})
async function openSinceReplay({ lastOwnIndex }) {
	if (personal.haltPlay || store.viewSettings.isSaving || store.viewSettings.performingRewind || store.viewSettings.showLoader) return
	if (store.viewSettings.showReplay) return
	store.viewSettings.showReplay = true
	await nextTick()
	store.replayStep.index = Math.max(0, Math.min(Math.max(0, store.history.length - 1), lastOwnIndex))
	await nextTick()
}
const actionPanelTitle = computed(() => {
	const game = actionPanelGame(store)
	if (game.gameflow.pendingOffer) return t("app.agreementRequested")
	if (game.gameflow.phase === rf.PHASE_DIVIDING_NATIONS) {
		if (game.gameflow.auction) return t("app.auction", { nation: rf.NATION_NAMES[game.gameflow.auction.nation] })
		const treaty = game.nations.find((nation) => nation.ownerType === null)
		if (treaty) return t("app.treaty", { nation: rf.NATION_NAMES[treaty.id] })
	}
	if (store.viewSettings.actionIntent === "barahshum" || (store.turnDraft.ready && store.turnDraft.steps.at(-1).action.type === "exchangeBarahshum")) return t("app.barahshumFreeCanal")
	if (map.value?.isTracing) return canalPath.value.length === 2 ? t("app.canalDraft", { count: 1 }) : t("app.canalDraftPlural", { count: Math.max(0, canalPath.value.length - 1) })
	if (game.gameflow.phase === rf.PHASE_DEVELOPMENT && game.gameflow.developmentStep === "eridu") return canalPath.value.length >= 2 ? t("app.eriduCanalReview") : t("app.eriduSpecialDigging")
	const stateId = view.currentStateId(game)
	if (game.gameflow.phase === rf.PHASE_DEVELOPMENT && game.gameflow.developmentStep === "digging" && canalPath.value.length >= 2) return t("app.canalReview", { state: rf.STATE_NAMES[stateId] })
	if (stateId !== null && game.gameflow.phase === rf.PHASE_DEVELOPMENT && game.gameflow.developmentStep !== "betweenStates" && game.players[game.states[stateId].king].money < rules.maintenanceShortfall(game, stateId)) return t("app.crewFunding", { state: rf.STATE_NAMES[stateId] })
	if (stateId !== null && game.gameflow.phase === rf.PHASE_RAINY_SEASON) {
		if (game.gameflow.endReason) return game.rain.step === "harvest" ? t("app.finalHarvest", { state: rf.STATE_NAMES[stateId] }) : t("app.finalWater", { state: rf.STATE_NAMES[stateId] })
		return game.rain.step === "harvest" ? t("app.harvestState", { state: rf.STATE_NAMES[stateId], amount: rules.harvestAmount(game, stateId) }) : t("app.routeWaterState", { state: rf.STATE_NAMES[stateId] })
	}
	if (game.gameflow.phase === rf.PHASE_DEVELOPMENT && game.gameflow.developmentStep === "betweenStates") return stateId === null ? t("app.beforeRainySeason") : t("app.beforeStateDevelopment", { state: rf.STATE_NAMES[stateId] })
	return stateId === null ? view.phaseStr(game.gameflow.phase) : t("app.statePhase", { state: rf.STATE_NAMES[stateId], phase: view.phaseStr(game.gameflow.phase) })
})
function selectArea(id) {
	selectedArea.value = id
}
function revealStatus(type) {
	if (type === "player") nextTick(() => statusPanels.value.querySelector(".holdingsPanel").scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" }))
}
watch(() => store.viewSettings.historyArea, (id) => { if (id) map.value.locateArea(id) })
const automaticAction = computed(() => {
	if (forecast.state.visible || store.viewSettings.showLoader || store.viewSettings.isSaving || store.viewSettings.performingRewind) return null
	if (store.turnDraft.pauseAutomatic || store.turnDraft.ready || store.turnDraft.waterPlan.length) return null
	return personal.canPlay() ? rules.getAutomaticAction(store) : controller.getAutomaticBotAction()
})
// A turn made only of forced moves (nothing to decide) saves itself instead of waiting for End Turn.
let forcedSteps = 0
let isResolvingAutomatic = false
watch(() => store.turnDraft.steps.length, (count) => { if (count === 0) forcedSteps = 0 })
watch(automaticAction, async () => {
	if (isResolvingAutomatic) return
	isResolvingAutomatic = true
	try {
		while (automaticAction.value) {
			if (controller.canRunBotTurn()) {
				if (!await controller.submitBotAction(automaticAction.value)) return
			} else {
				if (!await controller.submitAction(automaticAction.value)) return
				forcedSteps++
				if (store.turnDraft.ready && store.turnDraft.steps.length === forcedSteps && !await controller.endPlayerTurn()) return
			}
			await nextTick()
		}
	} finally { isResolvingAutomatic = false }
}, { immediate: true, flush: "post" })
watch(() => store.turnDraft.revision, () => {
	map.value?.finishDig()
	selectedArea.value = null
	removalArea.value = null
	landDraft.value = null
	turnAction.value = null
	mapAction.value = null
	actionTargets.value = []
})
async function finishTurn() {
	if (gameActions.value && !store.turnDraft.ready) return gameActions.value.finishTurn()
	return controller.endPlayerTurn()
}

function showDebug() {
	return rf.SUPER_USERS.includes(personal.name) || rf.DEBUG_USERS.includes(personal.name)
}
</script>

<template>
	<GameMessages top="calc(var(--urr-menu-height, 60px) + 4px)" />
	<Teleport to="body"><dialog ref="mapPreview" class="nationMapPreview" :aria-label="$t('app.gameBoard')" @close="isMapPreviewOpen = false" @click="$event.target === mapPreview && closeMapPreview()">
		<div class="mapPreviewHeader"><b>{{ $t("app.gameBoard") }}</b><button type="button" class="actionsLineButton" @click="closeMapPreview">{{ $t("common.close") }}</button></div>
		<div class="mapPreviewViewport" tabindex="0" :aria-label="$t('app.enlargedMap')"><div id="nationMapPreviewBody"></div></div>
	</dialog></Teleport>
	<TopMenu />
	<GameStatusBanner v-bind="statusBanner" :is-busy="personal.haltPlay || store.viewSettings.isSaving || store.viewSettings.performingRewind" />
	<ReplaySinceBanner
		:is-busy="personal.haltPlay || store.viewSettings.isSaving || store.viewSettings.performingRewind || store.viewSettings.showLoader"
		:history="store.history"
		:pov="personal.pov"
		:player-names="store.players.map((player) => player.displayName || player.name)"
		:is-replay="statusBanner.isReplay"
		:is-game-over="statusBanner.isGameOver"
		@open="openSinceReplay"
	/>
	<div id="wholeMiddleArea" :class="{ historyOpen: store.viewSettings.showHistory, nationDivision: isNationDivision, greyBackground: waitingForTurn, normalBackground: !waitingForTurn }">
		<TopMenuViews />
		<HistoryTab />
		<div id="gameArea">
		<EquipmentSupply v-if="store.viewSettings.showEquipmentSupply" />
		<ReplayArea v-if="store.viewSettings.showReplay" />
		<TurnOrder @inspect="revealStatus" />
		<GameOverview @inspect="revealStatus" />
		<div v-if="store.gameflow.turn === 1 && store.gameflow.phase === rf.PHASE_DIVIDING_NATIONS && !store.viewSettings.showReplay && !isWelcomeDismissed" class="welcomeHelper">
			<div><b>{{ $t("app.welcomeTitle") }}</b><button type="button" :aria-label="$t('app.dismissWelcome')" @click="isWelcomeDismissed = true">×</button></div>
			<p>{{ $t("app.welcomeIntro") }}</p>
			<p><a href="/URR/help/" target="_blank" rel="noopener">{{ $t("app.welcomeHelp") }}</a> {{ $t("app.welcomeHelpRest") }}</p>
		</div>
		<div id="mainAreaLessHistory" :class="{ nationDivisionLayout: isNationDivision }" ref="mainArea" :style="{ '--board-width': `${boardBaseWidth * store.viewSettings.boardZoom}px` }">
			<aside ref="statusPanels" class="stateSidebar"><PlayerHoldings ref="holdings" /><StateStrip v-if="!isNationDivision" @inspect="revealStatus" /></aside>
			<div class="mapContainer" :title="isNationDivision ? $t('app.clickMapEnlarge') : undefined" @keydown.enter="isNationDivision && $event.target.closest('.mapSurface') && openMapPreview()" @keydown.space="isNationDivision && $event.target.closest('.mapSurface') && openMapPreview()" @click="isNationDivision && $event.target.closest('.mapSurface') && openMapPreview()">
				<TerrainMarket v-if="store.viewSettings.showLandPrices" />
				<Teleport to="#nationMapPreviewBody" :disabled="!isMapPreviewOpen">
				<MapArea ref="map" :selected-hex="selectedArea" :map-action="mapAction" :action-targets="actionTargets" @change-water-amount="gameActions?.changeWaterAmount($event)" @confirm-action="gameActions?.confirmMapAction()" @cancel-action="gameActions?.cancelMapAction()" :highlighted-player="store.viewSettings.showOwnedLand ? holdings?.activePlayer ?? null : null" :removal-area="removalArea" :land-draft="landDraft" :waiting-player-index="waitingPlayerIndex" :dig-capacity="digCapacity" @select-area="selectArea" @click-area="gameActions?.planClick($event)" @change-path="canalPath = $event" />
				</Teleport>
			</div>
			<aside v-if="!store.viewSettings.showReplay" class="actionSidebar">
				<KickoutDialog />
				<WaterForecastPanel v-if="forecast.state.visible" />
				<div v-show="!forecast.state.visible" class="actionPanelContent">
					<div v-if="!isNationDivision" class="actionPanelHeading"><small class="actingLabel"><template v-if="actingLabel">{{ actingLabel }}</template><PlayerMarker v-if="actingPlayer !== undefined" :index="actingPlayer" /><span v-if="actingPlayer !== undefined">{{ store.players[actingPlayer].displayName }}</span></small><small v-if="actingState !== null" class="actingLabel actingState"><img :src="assets.getStateOrderImage(actingState)" alt="" />{{ $t("common.state") }}: {{ rf.STATE_NAMES[actingState] }}</small>{{ actionPanelTitle }}</div>
					<div v-if="isNationDivision || controlsForViewer || store.gameflow.phase === rf.PHASE_GAME_OVER" class="actionPanelBody"><NationMarket v-if="isNationDivision" :is-board-layout="isNationDivision" />
					<GameActions v-else ref="gameActions" @inspect="revealStatus" :key="store.turnDraft.revision" @select-area="selectedArea = $event" @change-map-action="mapAction = $event" @change-action-targets="actionTargets = $event" :selected-area="selectedArea" :path="canalPath" @clear-path="map.finishDig()" @change-removal="removalArea = $event" @change-land-draft="landDraft = $event" @change-turn-action="turnAction = $event" @change-dig-capacity="digCapacity = $event" /></div>
					<AutoPassToggle />
					<TurnControls v-if="controlsForViewer" :is-nation-division="isNationDivision" :turn-action="turnAction" :land-draft="landDraft" @end-turn="finishTurn" />
					<button v-if="personal.canResign()" class="resignButton actionsLineButton" @click="store.viewSettings.showResignPanel = !store.viewSettings.showResignPanel">{{ $t("resign.title") }}</button>
				</div>
			</aside>
		</div>
		<DevelopmentProgress v-if="!isNationDivision && !store.viewSettings.showReplay && !forecast.state.visible" :is-digging="!!gameActions?.showDigging" />
		<DebugArea v-if="showDebug() && !store.viewSettings.showReplay" />
		</div>
	</div>
	<FooterBar />
	<div class="saveStatus" v-if="store.viewSettings.isSaving || store.viewSettings.isSavingNotes || store.viewSettings.isSendingChat" role="status">{{ store.viewSettings.isSaving ? $t('app.savingGame') : store.viewSettings.isSavingNotes ? $t('app.savingNotes') : $t('app.sendingChat') }}</div>

	<div id="loaderOverlay" v-if="store.viewSettings.showLoader" role="status">
		<div id="loadingText">{{ $t("app.loading") }}<br /><img :src="assets.getAsset('loading-bar-black.gif')" alt="" /></div>
	</div>
</template>

<style>
body {
	margin: 0px !important;
	background-color: #d4eafd;
	color: #302f27;
	font-family: Arial, sans-serif;
	font-size: 16px;
}

/* 1380, not the 1400 viewport width: leaves room for a classic scrollbar so a 1400px window gets no horizontal scrollbar. */
#app { display: flex; flex-direction: column; min-width: 1380px; min-height: 100vh; }
#app > #footer { flex-shrink: 0; }

#wholeMiddleArea {
	flex: 1 0 auto;
	width: 100%;
	min-width: 1380px;
	text-align: center;
	min-height: 500px;
}

.normalBackground { background-color: #d4eafd; transition: background-color 1s ease-in-out; }
.greyBackground { background-color: lightgray; transition: background-color 1s ease-in-out; }

#mainAreaLessHistory { padding: 12px var(--page-margin); box-sizing: border-box; display: flex; align-items: flex-start; justify-content: flex-start; gap: 12px; margin: 0 auto; }
/* 5% page margins, shrinking only as far as the panels and a minimum-size map need. */
#gameArea { --page-margin: clamp(12px, 5%, calc((100% - 1310px) / 2)); width: 100%; transition: margin-left .5s ease-in-out; }.historyOpen #gameArea { margin-left: 462px; }
.mapContainer { scroll-margin-top: 12px; display: flex; flex-direction: column; gap: 12px; min-width: 0; flex: 0 0 var(--board-width); width: var(--board-width); }
.stateSidebar, .actionSidebar { position: sticky; top: 12px; }
.stateSidebar { flex: 0 0 260px; min-width: 0; display: flex; flex-direction: column; gap: 12px; }
.stateSidebar .holdingsPanel { width: 100%; }
.actionSidebar { flex: 0 0 310px; padding: 12px; box-sizing: border-box; background: #fff9e9; border: 1px solid #aa9b77; border-radius: 5px; }
.actionSidebar .resignButton { margin-top: 8px; }
.actionSidebar .gameActions { margin: 0; padding: 0; border: 0; background: transparent; }
.actionSidebar .equipmentCard { float: none; display: block; max-width: 100%; width: 100%; margin: 0 0 8px; }
.actionPanelHeading { white-space: pre-line; padding-bottom: 10px; margin-bottom: 10px; border-bottom: 1px solid #c4b894; font-size: 17px; font-weight: bold; }
.gameActions input[type=number], .gameActions select, .nationMarket input { min-height: 36px; box-sizing: border-box; font-size: 16px; }

.stateSidebar .holdingsPanel, .stateSidebar .equipmentSupply, .actionSidebar .gameActions, .actionSidebar .nationMarket { font-size: 16px; }
.stateSidebar .panelTitle { font-size: 18px; }.stateSidebar .panelTitle button { font-size: 16px; font-weight: 400; }
.stateSidebar .money > span, .stateSidebar .nationIncome, .stateSidebar .markerCount, .stateSidebar .reservedMoney, .stateSidebar .primogeniture, .stateSidebar .primogeniture b, .stateSidebar .terrainRow, .stateSidebar .eraCard > span { font-size: 16px; font-weight: 400; }
.stateSidebar .playerMarker { width: 32px; height: 32px; }.stateSidebar .terrainRow img { width: 48px; height: 48px; }.stateSidebar .terrainRow .cityCount img { width: 28px; height: 28px; }.stateSidebar .ruledStates img { width: 36px; height: 36px; }
.stateSidebar .stateCard { font-size: 16px; font-weight: 400; }.stateSidebar .stateName b { font-size: 16px; }.stateSidebar .stateMeta { font-size: 16px; font-weight: 400; white-space: normal; }.stateSidebar .treasuryHeader { flex-basis: 44px; width: 44px; }.stateSidebar .crewTile { width: 36px; height: 36px; }.stateSidebar .crewTile.splitCrew { width: 50px; flex-basis: 50px; }.stateSidebar .landowners img { width: 32px; height: 32px; }
.actionSidebar .piece { width: 32px; height: 32px; }.actionSidebar .selectedLand > img, .actionSidebar .routingWork, .actionSidebar .offeredWork img, .actionSidebar .offerHeading img { width: 46px; height: 46px; }.actionSidebar .selectedOwner img, .actionSidebar .paymentRow img { width: 32px; height: 32px; }.actionSidebar .gameActions small { font-size: 16px; font-weight: 400; }

#loaderOverlay {
	position: fixed;
	inset: 0;
	background: rgba(255, 255, 255, 0.6);
	z-index: 9999;
}

.saveStatus { position: fixed; right: 12px; bottom: 12px; padding: 6px 12px; background: #fff9df; border: 1px solid #8e805e; border-radius: 4px; font-size: 16px; font-weight: 400; z-index: 10000; pointer-events: none; }

#loaderOverlay #loadingText {
	position: absolute;
	top: 50%;
	left: 50%;
	transform: translate(-50%, -50%);
	font-size: 36px;
}
.actingLabel { display: flex; justify-content: center; align-items: center; gap: 6px; white-space: pre-line; font-size: 16px; font-weight: 400; color: #655a42; margin-bottom: 5px; }
.actingState img { width: 24px; height: 24px; }
.welcomeHelper { margin-bottom: 10px; padding: 8px; background: #edf5e4; border: 1px solid #c1cdb1; border-radius: 4px; }
.welcomeHelper > div { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.welcomeHelper button { flex-shrink: 0; min-width: 40px; min-height: 40px; font: inherit; font-size: 20px; }
.welcomeHelper a { color: #235e88; }
.welcomeHelper p { white-space: pre-line; }

.welcomeHelper { text-align: center; }
.welcomeHelper > div { justify-content: center; position: relative; }
.welcomeHelper button { position: absolute; right: 0; }

/* Nation selection uses the middle of the screen; the map remains a reference. */
.nationDivision .turnOrder > .orderRow + .orderRow { display: none; }
#mainAreaLessHistory.nationDivisionLayout { display: grid; grid-template-columns: minmax(0, 1fr) 280px; gap: 10px; max-width: 1800px; }
.nationDivisionLayout > aside { position: static; }
.nationDivisionLayout .actionSidebar { grid-column: 1; grid-row: 1 / span 2; padding: 10px; }
.nationDivisionLayout .mapContainer { grid-column: 2; grid-row: 1; width: 100%; gap: 5px; }
.nationDivisionLayout .stateSidebar { grid-column: 2; grid-row: 2; width: 100%; }
.nationDivisionLayout .mapSurface { cursor: zoom-in; }
.nationDivisionLayout .mapHint, .nationDivisionLayout .boardLegend { display: none; }
.nationDivisionLayout .actionPanelHeading { font-size: 15px; padding-bottom: 5px; margin-bottom: 5px; }
.nationDivisionLayout .nationMarket { font-size: 16px; font-weight: 400; }
.nationDivision .welcomeHelper { max-width: 1776px; margin: 8px auto 0; box-sizing: border-box; font-size: 16px; font-weight: 400; }
.nationDivision .welcomeHelper p { margin: 4px 0; }
.nationMapPreview { top: 20px; margin: 0 auto; width: min(1000px, calc((100vh - 150px) * 1.2333)); max-width: calc(100vw - 40px); max-height: calc(100vh - 40px); box-sizing: border-box; padding: 12px; background: #fff9df; color: #302f27; border: 2px solid #8e805e; border-radius: 6px; }
.nationMapPreview[open] { display: flex; flex-direction: column; overflow: hidden; }
.nationMapPreview::backdrop { background: #0008; }
.mapPreviewHeader { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-shrink: 0; margin-bottom: 8px; }
.mapPreviewViewport { overflow: auto; min-height: 0; }
.mapPreviewViewport:focus-visible { outline: 2px solid #177daf; }

.actionSidebar :is(.buttonRow, .planButtons, .turnControls > div, .nationActions, .treatyControls, .nationActions form) { justify-content: center; }
.actionSidebar button { text-align: center; }
.actionSidebar .gameActions > fieldset > button, .actionSidebar .actionGroup > button, .actionSidebar .harvestChoice > button { display: block; margin-left: auto; margin-right: auto; }

/* Panel controls keep the compact site look; .actionsLineButton follows WEB's action-button style. */
:is(#app, dialog) button:not(.topMenuItem):not(.actionsLineButton) { box-sizing: border-box; min-height: 34px; padding: 5px 8px; border: 1px solid #998a67; border-radius: 3px; background: #fffdf4; color: #302f27; font-family: Arial, sans-serif; font-size: 16px; font-weight: 400; line-height: 1.2; opacity: 1; cursor: pointer; }
:is(#app, dialog) button:not(.topMenuItem):not(.actionsLineButton):hover:enabled { background: #f1e9d7; border-color: #756440; }
:is(#app, dialog) button:not(.topMenuItem):not(.actionsLineButton):focus-visible { outline: 2px solid #177daf; outline-offset: 2px; }
:is(#app, dialog) button:not(.topMenuItem):not(.actionsLineButton):is([aria-pressed=true], [aria-current], .current, .selected) { background: #e1edf5; border-color: #177daf; }
:is(#app, dialog) button:not(.topMenuItem):not(.actionsLineButton):disabled { opacity: .45; cursor: default; }
/* WEB's action-button look (vueWEB App.vue), without its 10px margin: dense panels keep their own spacing. */
.actionsLineButton { box-sizing: border-box; min-height: 34px; width: fit-content; padding: 5px; border: 2px solid green; border-radius: 5px; background: #fffdf4; color: #302f27; font: inherit; font-weight: bolder; line-height: 1.2; cursor: pointer; }
.actionsLineButton:hover:enabled { background: lightgrey; }
.actionsLineButton:active:enabled { background: darkgrey; }
.actionsLineButton:focus-visible { outline: 2px solid #177daf; outline-offset: 2px; }
.actionsLineButton:disabled { opacity: .45; cursor: default; }
</style>
