<script setup>
import * as rf from "../js/RNBreference"
import * as controller from "../js/RNBcontroller"
import * as model from "../js/RNBmodel"
import * as context from "../js/RNBcontext"
import * as view from "../js/RNBview"
import * as highlight from "../js/RNBhighlight"
import * as loc from "../js/RNBlocation"
import * as train from "../js/RNBtrain"

import { useModelStore } from "../stores/RNBstore.js"
const store = useModelStore()
import { usePersonalStore } from "../stores/RNBpersonal.js"
const personal = usePersonalStore()

import { computed, ref } from "vue"
import HistoryEntry from "./History/HistoryEntry.vue"
import MiniHex from "./Utils/MiniHex.vue"

// This component renders in movement phases only (v-if below): the reset matching assumes movement
// action shapes, where historyEntry[1] is always the acting transporter. See context.stackEntriesForTransporter.
const blockedEntry = ref([])

const transporters = computed(() => model.getTransportersByPlayerIndex(controller.currentPlayerIndex()))
const trainFares = computed(() => store.context.selectedTrainMode ? train.getEligibleTrainFares(store.context.selectedTransporterIDforTM) : [])

// One column each for land, sea and air; empty columns are omitted. Exhibition caravans move on land.
const transporterColumns = computed(() => {
	const land = []
	const sea = []
	const air = []
	for (const t of transporters.value) {
		if (rf.AIR_TRANSPORTERS.includes(t.type)) air.push(t)
		else if (rf.WATER_TRANSPORTERS.includes(t.type)) sea.push(t)
		else land.push(t)
	}
	return [land, sea, air].filter((column) => column.length > 0)
})

function transImage(t) {
	return view.getImage("transporter_" + String(t.type) + "_" + personal.getCorrectedColour(store.players[t.ownerIndex].colour))
}

function cargo(t) {
	return [...model.resourcesOnTransport(t.id), ...model.resourcesFollowingTransporter(t.id)]
}

function carrier(t) {
	return loc.isOnAnyTransporter(t.location) ? model.getTransporterByID(t.location[1]) : null
}

// Same as selecting a transporter on the map, plus zoom to it
function selectTransporter(t) {
	blockedEntry.value = []
	if (!loc.isAnyHexLocation(t.location)) return
	store.context.action = rf.ACT_TM_SELECT_PICKUP_DROP_MOVE
	context.resetContextAndHighlights()
	store.context.selectedTransporterIDforTM = t.id
	highlight.updateAllHighlightsForTransporterMode()
	store.mapData.zoomData.hexID = t.location[1]
}

function resetTransporter(t) {
	blockedEntry.value = context.resetTransporter(t)
	if (blockedEntry.value.length === 0) highlight.updateAllHighlightsForTransporterMode()
}

function startTrain(t) {
	selectTransporter(t)
	store.context.selectedTrainMode = true
	highlight.updateAllHighlightsForTransporterMode()
}

function cancelTrain() {
	store.context.selectedTrainMode = false
	store.context.selectedTrainFareResID = -1
	highlight.updateAllHighlightsForTransporterMode()
}

const blockedHistoryEntry = computed(() => [rf.HIST_STACK_ACTIONS, controller.currentPlayerIndex(), -1, [store.gameflow.phase, blockedEntry.value]])
</script>

<template>
	<div v-if="rf.PHASE_MOVEMENTS.includes(store.gameflow.phase)" class="transporterList">
		<div v-if="blockedEntry.length > 0">
			<span class="errorText">{{ $t("action.cantResetTransporter") }}</span>
			<HistoryEntry :entry="blockedHistoryEntry" />
		</div>
		<div class="transporterColumns">
			<table v-for="(column, columnIdx) in transporterColumns" :key="columnIdx">
				<tr v-for="t in column" :key="t.id" :class="{ selectedRow: store.context.selectedTransporterIDforTM === t.id }" @click="selectTransporter(t)">
					<td>
						<MiniHex v-if="loc.isAnyHexLocation(t.location)" :hexID="t.location[1]" :scale-factor="0.48" class="transMiniHex" />
						<img class="transImg transImgBesideHex" :src="transImage(t)" />
					</td>
					<td>
						<template v-if="carrier(t)">{{ $t("action.carriedBy") }} <img class="transImg" :src="transImage(carrier(t))" /></template>
					</td>
					<td>
						<img v-for="res in cargo(t)" :key="res.id" class="resImg" :src="view.getImage(`res_${res.type}`)" />
						<img v-for="c in model.transportersOnTransporter(t.id)" :key="'t' + c.id" class="resImg" :src="transImage(c)" />
					</td>
					<td>
						{{ t.remainingMoves }}/{{ rf.getTransporterStats(t.type).maxMoves }}
						<button v-if="loc.isAnyHexLocation(t.location) && train.canTransporterUseTrain(t.id)" type="button" class="actionsLineButton" @click.stop="startTrain(t)">{{ $t("action.useTrain") }}</button>
					</td>
					<td>
						<button v-if="context.stackEntriesForTransporter(t).length > 0" class="actionsLineButton" @click.stop="resetTransporter(t)">{{ $t("action.resetTransporter") }}</button>
					</td>
				</tr>
			</table>
		</div>
		<div v-if="store.context.selectedTrainMode" class="trainFares">
			<button
				v-for="fare in trainFares"
				:key="fare.id"
				type="button"
				class="trainFare"
				:aria-pressed="store.context.selectedTrainFareResID === fare.id"
				@click="train.selectTrainFare(fare.id)">
				<img class="resImg" :src="view.getImage(fare.gfx)" :alt="rf.ALL_RES_STRINGS[rf.ALL_RES.indexOf(fare.type)]" />
			</button>
			<button type="button" class="actionsLineButton" @click="cancelTrain">{{ $t("action.cancelTrain") }}</button>
		</div>
	</div>
</template>

<style scoped>
.transporterList {
	margin: 4px auto;
	width: fit-content;
}
.transporterColumns {
	display: flex;
	flex-wrap: wrap;
	align-items: flex-start;
	gap: 10px;
}
table {
	border-collapse: collapse;
}
tr {
	cursor: pointer;
}
.selectedRow {
	background-color: lightgoldenrodyellow;
}
.transImg {
	height: 24px;
}
.transMiniHex {
	vertical-align: middle;
	margin-right: 2px;
}
.transImgBesideHex {
	vertical-align: middle;
}
.resImg {
	height: 18px;
	margin-right: 2px;
}
.trainFares {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 4px;
	margin-top: 4px;
}
.trainFare {
	padding: 2px;
	border: 1px solid transparent;
	background: transparent;
	cursor: pointer;
}
.trainFare[aria-pressed="true"] {
	border-color: currentColor;
}
.trainFare img {
	display: block;
}
.errorText {
	font-weight: bolder;
	background-color: lightgoldenrodyellow;
	color: darkred;
}
</style>
