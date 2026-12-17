<script setup>
import * as rf from "../js/RNBreference"
import * as model from "../js/RNBmodel"
import * as view from "../js/RNBview"
import * as highlight from "../js/RNBhighlight"
import * as teams from "../js/RNBteams"
import * as IO from "../backend/RNB_IO"

import { useModelStore } from "../stores/RNBstore.js"
import { usePersonalStore } from "../stores/RNBpersonal.js"
import { computed, ref } from "vue"

const store = useModelStore()
const personal = usePersonalStore()

const showTradePanel = ref(false)
const tradeOpponentIdx = ref(-1)
const tradeYourResIDs = ref([])
const tradeTheirResIDs = ref([])

const isTradeEnabled = computed(() => {
	// Trading happens during the real wonder phase, not while pre-setting it.
	return store.gameflow.phase === rf.PHASE_WONDER_TO && !personal.soloGame && store.gameOptions.useTrade
})

const isTrainingMode = computed(() => personal.trainingGame && !personal.soloGame)

const hasEndedTurn = computed(() => {
	return rf.MAIN_PHASES.includes(store.gameflow.phase) && !store.gameflow.turnOrder.includes(personal.pov)
})

const eligibleOpponents = computed(() => {
	return store.players
		.map((player, idx) => ({ idx, name: player.displayName || player.name }))
		.filter((p) => p.idx !== personal.pov && !teams.isSameTeam(p.idx, personal.pov))
})

function resIDsOnHomeTile(playerIndex) {
	if (playerIndex < 0) return []
	const homeMarker = store.ALL_HOME_MARKERS.find((m) => m.ownerIndex === playerIndex)
	if (!homeMarker) return []
	const hexID = homeMarker.location[1]
	const transporterIDs = model.getTransportersByPlayerIndexAndHexID(playerIndex, hexID).map((t) => t.id)
	return store.ALL_RESOURCES.filter((r) => (r.location[0] === rf.LOCATION_BUCKET && r.location[1] === hexID) || (r.location[0] === rf.LOCATION_TRANSPORTER && transporterIDs.includes(r.location[1]))).map((r) => r.id)
}

const yourResIDsOnHomeTile = computed(() => resIDsOnHomeTile(personal.pov))

const theirResIDsOnHomeTile = computed(() => resIDsOnHomeTile(tradeOpponentIdx.value))

const proposerHasTransporter = computed(() => {
	if (personal.pov < 0) return false
	const homeMarker = store.ALL_HOME_MARKERS.find((m) => m.ownerIndex === personal.pov)
	if (!homeMarker) return false
	return model.getTransportersByPlayerIndexAndHexID(personal.pov, homeMarker.location[1]).length > 0
})

const opponentHasTransporter = computed(() => {
	if (tradeOpponentIdx.value < 0) return false
	const homeMarker = store.ALL_HOME_MARKERS.find((m) => m.ownerIndex === tradeOpponentIdx.value)
	if (!homeMarker) return false
	const hexID = homeMarker.location[1]
	return model.getTransportersByPlayerIndexAndHexID(tradeOpponentIdx.value, hexID).length > 0
})

const canPropose = computed(() => {
	return tradeOpponentIdx.value >= 0 && (tradeYourResIDs.value.length > 0 || tradeTheirResIDs.value.length > 0) && proposerHasTransporter.value && opponentHasTransporter.value && store.context.tradeRelevantOutgoing.length < rf.MAX_PLAYER_TRADES
})

const incomingCount = computed(() => store.context.tradeRelevantIncoming.length)

function playerColorClass(playerIndex) {
	return "mainEntryPlayer mainEntryPlayer" + personal.getCorrectedColour(store.players[playerIndex].colour)
}

function playerColorHex(playerIndex) {
	return personal.getCorrectedColourHex(store.players[playerIndex].colour)
}

function toggleTradePanel() {
	showTradePanel.value = !showTradePanel.value
	if (!showTradePanel.value) resetTradeForm()
}

function resetTradeForm() {
	tradeOpponentIdx.value = -1
	tradeYourResIDs.value = []
	tradeTheirResIDs.value = []
}

function toggleYourRes(resID) {
	const idx = tradeYourResIDs.value.indexOf(resID)
	if (idx >= 0) tradeYourResIDs.value.splice(idx, 1)
	else tradeYourResIDs.value.push(resID)
}

function toggleTheirRes(resID) {
	const idx = tradeTheirResIDs.value.indexOf(resID)
	if (idx >= 0) tradeTheirResIDs.value.splice(idx, 1)
	else tradeTheirResIDs.value.push(resID)
}

function proposeTrade() {
	if (!canPropose.value) return
	IO.proposeTrade(tradeOpponentIdx.value, [...tradeYourResIDs.value], [...tradeTheirResIDs.value])
	resetTradeForm()
}

function completeTradeLocal() {
	if (!canPropose.value) return
	// In training mode, swap resources instantly in the local store.
	// POV is the proposer; tradeOpponentIdx is the other player.
	const proposerIdx = personal.pov
	const targetIdx = tradeOpponentIdx.value
	const offeredResIDs = [...tradeYourResIDs.value]
	const requestedResIDs = [...tradeTheirResIDs.value]
	const proposerHomeMarker = store.ALL_HOME_MARKERS.find((m) => m.ownerIndex === proposerIdx)
	const targetHomeMarker = store.ALL_HOME_MARKERS.find((m) => m.ownerIndex === targetIdx)
	if (proposerHomeMarker && targetHomeMarker) {
		const proposerHex = proposerHomeMarker.location[1]
		const targetHex = targetHomeMarker.location[1]
		for (const rid of offeredResIDs) {
			if (store.ALL_RESOURCES[rid]) store.ALL_RESOURCES[rid].location = [rf.LOCATION_BUCKET, targetHex, 0]
		}
		for (const rid of requestedResIDs) {
			if (store.ALL_RESOURCES[rid]) store.ALL_RESOURCES[rid].location = [rf.LOCATION_BUCKET, proposerHex, 0]
		}
	}
	model.addHistory(rf.HIST_PLAYER_TRADE, proposerIdx, 0, [targetIdx, offeredResIDs, requestedResIDs])
	resetTradeForm()
	// Clear cached wonder resource lists so they recompute from the new locations
	store.context.resIDsOnHomeTile.splice(0)
	store.context.resIDsInWonderBrick.splice(0)
	store.context.wonderError = 0
	highlight.updateAllHighlightsForTransporterMode()
}

function localAcceptTrade(entry) {
	IO.acceptTrade(entry)
}

function localRejectTrade(entry) {
	IO.rejectTrade(entry)
}

function localCancelTrade(entry) {
	IO.cancelTrade(entry)
}

function resName(resID) {
	const res = store.ALL_RESOURCES[resID]
	if (!res) return "???"
	return view.getImage(res.gfx)
}
</script>

<template>
	<div v-if="isTradeEnabled" class="tradeAreaContainer">
		<div class="tradeButtonRow">
			<button class="actionsLineButton" @click="toggleTradePanel">
				{{ $t("trade.button") }} {{ showTradePanel ? "▲" : "▼" }}
				<span v-if="incomingCount > 0" class="tradeNotification">{{ incomingCount }}</span>
			</button>
		</div>

		<div class="tradePanelWrap" :class="{ tradePanelOpen: showTradePanel }">
			<div class="tradePanelInner">
				<!-- INCOMING TRADES -->
				<div v-if="store.context.tradeRelevantIncoming.length > 0" class="tradeSection">
					<strong>{{ $t("trade.incomingTrades") }}</strong>
					<div v-for="(entry, idx) in store.context.tradeRelevantIncoming" :key="idx" class="tradeEntry">
						<span :class="playerColorClass(entry[0])">{{ store.players[entry[0]].displayName }}</span>
						{{ $t("trade.offers") }}
						<span class="tradeResList">
							<img v-for="resID in entry[2]" :key="resID" class="tradeResImg" :src="resName(resID)" />
						</span>
						{{ $t("trade.to") }}
						<span :class="playerColorClass(entry[1])">{{ store.players[entry[1]].displayName }}</span>
						{{ $t("trade.for") }}
						<span class="tradeResList">
							<img v-for="resID in entry[3]" :key="resID" class="tradeResImg" :src="resName(resID)" />
						</span>
						<div class="tradeSummary">
							<div>
								<strong>{{ $t("trade.youGive") }}</strong>
								<span class="tradeResList">
									<img v-for="resID in entry[3]" :key="'give' + resID" class="tradeSummaryResImg" :src="resName(resID)" />
								</span>
							</div>
							<div>
								<strong>{{ $t("trade.youReceive") }}</strong>
								<span class="tradeResList">
									<img v-for="resID in entry[2]" :key="'receive' + resID" class="tradeSummaryResImg" :src="resName(resID)" />
								</span>
							</div>
						</div>
						<br />
						<button class="actionsLineButton" @click="localAcceptTrade(entry)">{{ $t("trade.accept") }}</button>
						<button class="actionsLineButton" @click="localRejectTrade(entry)">{{ $t("trade.reject") }}</button>
					</div>
				</div>

				<!-- OUTGOING TRADES -->
				<div v-if="store.context.tradeRelevantOutgoing.length > 0" class="tradeSection">
					<strong>{{ $t("trade.yourPendingTrades") }}</strong>
					<div v-for="(entry, idx) in store.context.tradeRelevantOutgoing" :key="idx" class="tradeEntry">
						<span :class="playerColorClass(entry[0])">{{ store.players[entry[0]].displayName }}</span>
						{{ $t("trade.offers") }}
						<span class="tradeResList">
							<img v-for="resID in entry[2]" :key="resID" class="tradeResImg" :src="resName(resID)" />
						</span>
						{{ $t("trade.to") }}
						<span :class="playerColorClass(entry[1])">{{ store.players[entry[1]].displayName }}</span>
						{{ $t("trade.for") }}
						<span class="tradeResList">
							<img v-for="resID in entry[3]" :key="resID" class="tradeResImg" :src="resName(resID)" />
						</span>
						<div class="tradeSummary">
							<div>
								<strong>{{ $t("trade.youGive") }}</strong>
								<span class="tradeResList">
									<img v-for="resID in entry[2]" :key="'give' + resID" class="tradeSummaryResImg" :src="resName(resID)" />
								</span>
							</div>
							<div>
								<strong>{{ $t("trade.youReceive") }}</strong>
								<span class="tradeResList">
									<img v-for="resID in entry[3]" :key="'receive' + resID" class="tradeSummaryResImg" :src="resName(resID)" />
								</span>
							</div>
						</div>
						<br />
						<button class="actionsLineButton" @click="localCancelTrade(entry)">{{ $t("trade.cancel") }}</button>
					</div>
				</div>

				<!-- TRADE SETUP -->
				<div v-if="!hasEndedTurn || isTrainingMode" class="tradeSection">
					<strong>{{ $t("trade.proposeTrade") }}</strong>
					<br />
					<span>{{ $t("trade.opponent") }}</span>
					<select v-model="tradeOpponentIdx">
						<option :value="-1">{{ $t("trade.choose") }}</option>
						<option v-for="opponent in eligibleOpponents" :key="opponent.idx" :value="opponent.idx" :style="{ backgroundColor: playerColorHex(opponent.idx), color: 'white' }">
							{{ opponent.name }}
						</option>
					</select>

					<div v-if="tradeOpponentIdx >= 0">
						<div v-if="!proposerHasTransporter" class="donkeyWarningSpan">{{ $t("trade.noYourTransporter") }}</div>
						<div v-if="!opponentHasTransporter" class="donkeyWarningSpan">{{ $t("trade.noOpponentTransporter") }}</div>

						<div class="tradeGoodsSection">
							<strong>{{ $t("trade.yourGoods") }}</strong>
							<span v-if="yourResIDsOnHomeTile.length === 0" class="donkeyWarningSpan">{{ $t("trade.noGoodsHome") }}</span>
							<div class="tradeResPicker">
								<img v-for="resID in yourResIDsOnHomeTile" :key="resID" class="tradeResImg tradeResSelectable" :class="{ tradeResSelected: tradeYourResIDs.includes(resID) }" :src="resName(resID)" @click="toggleYourRes(resID)" />
							</div>
						</div>

						<div class="tradeGoodsSection">
							<strong>
								<i18n-t keypath="trade.theirGoods" tag="span" scope="global">
									<template #name><span :class="playerColorClass(tradeOpponentIdx)">{{ store.players[tradeOpponentIdx].displayName }}</span></template>
								</i18n-t>
							</strong>
							<div class="tradeResPicker">
								<img v-for="resID in theirResIDsOnHomeTile" :key="resID" class="tradeResImg tradeResSelectable" :class="{ tradeResSelected: tradeTheirResIDs.includes(resID) }" :src="resName(resID)" @click="toggleTheirRes(resID)" />
							</div>
						</div>

						<button v-if="isTrainingMode" class="actionsLineButton" :disabled="!canPropose" @click="completeTradeLocal">{{ $t("trade.proposeTo", { name: store.players[tradeOpponentIdx].displayName }) }}</button>
						<button v-else class="actionsLineButton" :disabled="!canPropose" @click="proposeTrade">{{ $t("trade.proposeTo", { name: store.players[tradeOpponentIdx].displayName }) }}</button>

						<div class="tradeSummary">
							<div>
								<strong>{{ $t("trade.youGive") }}</strong>
								<span class="tradeResList">
									<img v-for="resID in tradeYourResIDs" :key="'give' + resID" class="tradeSummaryResImg" :src="resName(resID)" />
								</span>
							</div>
							<div>
								<strong>{{ $t("trade.youReceive") }}</strong>
								<span class="tradeResList">
									<img v-for="resID in tradeTheirResIDs" :key="'receive' + resID" class="tradeSummaryResImg" :src="resName(resID)" />
								</span>
							</div>
						</div>
					</div>
				</div>

				<!-- ENDED TURN - cannot propose -->
				<div v-if="hasEndedTurn && !isTrainingMode" class="tradeSection">
					<span class="donkeyWarningSpan">{{ $t("trade.notAfterEndTurn") }}</span>
				</div>
			</div>
		</div>
	</div>
</template>

<style scoped>
.tradeAreaContainer {
	display: flex;
	flex-direction: column;
	align-items: center;
}
.tradeButtonRow {
	display: flex;
	justify-content: center;
}
.tradeNotification {
	background-color: red;
	color: white;
	border-radius: 50%;
	padding: 1px 5px;
	font-size: 10px;
	margin-left: 3px;
}
.tradePanelWrap {
	max-height: 0;
	overflow: hidden;
	transition: max-height 0.3s ease-in-out;
	width: 100%;
}
.tradePanelWrap.tradePanelOpen {
	max-height: 650px;
}
.tradePanelInner {
	background-color: #d4eafd;
	border: 1px solid #555;
	padding: 8px;
	border-radius: 4px;
	margin-top: 4px;
}
.tradeSection {
	margin-bottom: 8px;
	padding-bottom: 5px;
	border-bottom: 1px solid #444;
}
.tradeEntry {
	margin-bottom: 5px;
}
.tradeResList {
	display: inline;
	vertical-align: middle;
}
.tradeResImg {
	width: 30px;
	height: 30px;
	vertical-align: middle;
	margin: 1px;
}
.tradeResSelectable {
	cursor: pointer;
	border: 2px solid transparent;
	border-radius: 3px;
}
.tradeResSelectable:hover {
	border-color: yellow;
}
.tradeResSelected {
	border-color: #4caf50;
	border-width: 4px;
	background-color: rgba(76, 175, 80, 0.2);
}
.tradeGoodsSection {
	margin: 5px 0;
}
.tradeSummary {
	margin-top: 6px;
	line-height: 1.6;
}
.tradeSummaryResImg {
	width: 24px;
	height: 24px;
	vertical-align: middle;
	margin: 1px;
}
.donkeyWarningSpan {
	color: #f44336;
	font-size: 12px;
}
</style>
