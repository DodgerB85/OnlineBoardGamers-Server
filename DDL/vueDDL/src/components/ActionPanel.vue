<script setup>
import { computed, ref, watch } from "vue"
import * as rf from "../js/DDLreference.js"
import * as rules from "../js/DDLrules.js"
import * as controller from "../js/DDLcontroller.js"
import * as IO from "../backend/DDL_IO.js"
import * as funcs from "../js/DDLfuncs.js"
import * as view from "../js/DDLview.js"
import * as map from "../js/DDLmap.js"
import { useI18n } from "vue-i18n"
import { useModelStore } from "../stores/DDLstore.js"
import { usePersonalStore } from "../stores/DDLpersonal.js"

const { t } = useI18n()
const store = useModelStore()
const personal = usePersonalStore()

const resignPending = ref(false)
const resignSaving = ref(false)
const privilegeSource = ref(null)
const randomGood = ref(-1)
const siteGearSlot = ref(-1)
const gearSlot = ref(-1)
const gearRandomGood = ref(-1)
const kickoutDismissed = ref(false)
const KICKOUT_SOLO_DELAY_MS = 2 * 24 * 60 * 60 * 1000

async function confirmResignation() {
	if (resignSaving.value) return
	resignSaving.value = true
	try {
		if (await IO.resign()) resignPending.value = false
	} finally {
		resignSaving.value = false
	}
}

const myIndex = computed(() => {
	if (personal.trainingGame) return store.gameflow.turnOrder[0]
	return personal.pov
})
const me = computed(() => (myIndex.value >= 0 ? store.players[myIndex.value] : null))
const currentIndex = computed(() => store.gameflow.turnOrder[0])
const current = computed(() => (currentIndex.value >= 0 ? store.players[currentIndex.value] : null))
const isMyTurn = computed(() => personal.canPlay() && currentIndex.value === myIndex.value)
const instruction = computed(() => view.actionInstruction(store))
const isReplay = computed(() => store.viewSettings.showReplay)
const gameOver = computed(() => store.gameflow.phase === rf.PHASE_GAME_OVER)
const setup = computed(() => store.gameflow.phase === rf.PHASE_SETUP)
const actionTurn = computed(() => isMyTurn.value && store.gameflow.phase === rf.PHASE_MAIN && store.gameflow.turnType === rf.TURN_ACTION)
const chooseTurn = computed(() => isMyTurn.value && store.gameflow.phase === rf.PHASE_MAIN && store.gameflow.turnType === rf.TURN_CHOOSE)

// Virtual markers spend like real ones during a free action turn.
const yellowAvailable = computed(() => (me.value ? me.value.energy[rf.YELLOW_ENERGY] + me.value.virtual[rf.YELLOW_ENERGY] : 0))
const blueAvailable = computed(() => (me.value ? me.value.energy[rf.BLUE_ENERGY] + me.value.virtual[rf.BLUE_ENERGY] : 0))
const planet = computed(() => (me.value ? rules.playerPlanet(store, myIndex.value) : null))
const planetState = computed(() => (planet.value ? rules.planetState(store, planet.value.id) : null))

const incomingTrades = computed(() => store.board.trades.filter((t) => t.status === "pending" && t.to === myIndex.value))
// A practice game drives every seat, so it answers every offer and never waits on one.
const openOffers = computed(() => (personal.trainingGame ? store.board.trades.filter((t) => t.status === "pending") : incomingTrades.value))
const outgoingTrades = computed(() => (personal.trainingGame ? [] : store.board.trades.filter((t) => t.status === "pending" && t.from === myIndex.value)))
const hasIncoming = computed(() => incomingTrades.value.length > 0)

function groupedGoods(goods) {
	const counts = {}
	for (const good of goods || []) counts[good] = (counts[good] || 0) + 1
	return Object.entries(counts).map(([id, count]) => ({ id: Number(id), count }))
}
function playerName(index) {
	const player = store.players[index]
	if (!player) return ""
	return player.displayName === rf.BOT_NAME ? player.name : player.displayName
}
function openTradeWith(index) {
	controller.openTradeWith(index)
}

const myGoods = computed(() => (me.value ? me.value.goods : []))
const goodChoices = computed(() => {
	const counts = {}
	for (const good of myGoods.value) counts[good] = (counts[good] || 0) + 1
	return rf.GOODS.filter((g) => counts[g.id] > 0).map((g) => ({ ...g, count: counts[g.id] }))
})

// Undo inside the action turn: the board can be used as a sandbox.
const canUndo = computed(() => controller.canUndoAction())
const canRedo = computed(() => controller.canRedoAction())
const canReset = computed(() => controller.canResetActionTurn())
const stepsTaken = computed(() => controller.actionStepsTaken())

// Collect-energy pre-orders.
const myQueue = computed(() => (me.value ? rules.collectQueue(me.value) : []))
function energyGains(colour) {
	if (!me.value) return []
	return rules
		.energyGain(me.value, colour)
		.map((count, index) => ({ colour: index, count }))
		.filter((gain) => gain.count > 0)
}
function addQueued(colour) {
	controller.queueCollect(colour)
}
function dropQueued(index) {
	controller.unqueueCollect(index)
}

const firstEmptyGearSlot = computed(() => (me.value ? rules.firstEmptyGearSlot(me.value) : -1))
const validGearSlots = computed(() => (me.value ? rf.SHIP_SLOTS.map((slot, index) => ({ slot, index })).filter((entry) => me.value.gear[entry.index] || entry.index === firstEmptyGearSlot.value) : []))
const ownedHighways = computed(() => Object.entries(store.board.highways).filter(([, owner]) => owner === myIndex.value).map(([node]) => node))
const ownedPrivileges = computed(() => store.board.planets.flatMap((p) => Object.entries(p.privileges).filter(([, owner]) => owner === myIndex.value).map(([kind]) => ({ planetId: p.id, kind }))))

function canClaim(kind) {
	if (!planetState.value) return false
	if (kind === "site" && !planetState.value.site) return false
	if (kind === "factory" && !planetState.value.factory) return false
	return planetState.value.privileges[kind] === -1 && !!me.value && (me.value.privileges > 0 || !!privilegeSource.value) && yellowAvailable.value >= 3
}
const showPrivilegeControls = computed(() => {
	if (!actionTurn.value || store.gameflow.pendingExplore || !planetState.value || !me.value) return false
	if (yellowAvailable.value < 3) return false
	if (me.value.privileges <= 0 && ownedPrivileges.value.length === 0) return false
	return ["mine", "site", "factory"].some((kind) => {
		if (kind === "site" && !planetState.value.site) return false
		if (kind === "factory" && !planetState.value.factory) return false
		return planetState.value.privileges[kind] === -1
	})
})
async function claim(kind) {
	if (await controller.claimPrivilege(kind, me.value.privileges <= 0 ? privilegeSource.value : null)) privilegeSource.value = null
}

// Contextual panel opened by clicking a board tile.
const panel = computed(() => store.context.panel)
const panelPlanet = computed(() => (panel.value ? rf.PLANETS.find((p) => p.id === panel.value.planetId) : null))
const panelPlanetState = computed(() => (panel.value ? rules.planetState(store, panel.value.planetId) : null))
const panelSite = computed(() => (panelPlanetState.value ? panelPlanetState.value.site : null))
const panelSiteCost = computed(() => (panel.value ? rules.siteCost(store, panel.value.planetId) : null))
const panelSpaceyardType = computed(() => (panelSpaceyardTypeFor(panelSite.value)))
const panelConsumerTile = computed(() => (panelSite.value && panelSite.value.kind === "consumer" ? rf.CONSUMER_TILES.find((tile) => tile.id === panelSite.value.tileId) : null))
function panelSpaceyardTypeFor(siteEntry) {
	return siteEntry && siteEntry.kind === "spaceyard" ? rf.SPACEYARD_TYPES[siteEntry.tileId] : null
}
const panelSiteGearSlotNeeded = computed(() => !!panelSite.value && panelSite.value.kind === "spaceyard" && !panelSite.value.built)
const secondGoodChoices = computed(() => {
	if (!panelSiteCost.value) return []
	const printed = panelSiteCost.value.printed
	return goodChoices.value.filter((g) => g.id !== printed)
})
const buildableFactories = computed(() => {
	if (!panelPlanet.value || !panelPlanetState.value || panelPlanetState.value.factory || panelPlanet.value.start) return []
	return store.board.factoryStock
		.filter((f) => f.count > 0)
		.map((stock) => {
			const factory = rf.FACTORIES_BY_ID[stock.id]
			return {
				...factory,
				count: stock.count,
				affordable: !!me.value && rules.hasGoods(me.value, factory.input) && yellowAvailable.value > 0,
			}
		})
})
const panelTitle = computed(() => {
	if (!panel.value || !panelPlanet.value) return ""
	if (panel.value.type === "buildSite") return `${t("action.buildSite")} · ${panelPlanet.value.name}`
	if (panel.value.type === "buildFactory") return `${t("action.factorySlot")} · ${panelPlanet.value.name}`
	if (panel.value.type === "buyGear") return `${t("action.spaceyardSection")} · ${panelPlanet.value.name}`
	return panelPlanet.value.name
})
const canBuildPanelSite = computed(() => {
	if (!panelSiteCost.value) return false
	if (yellowAvailable.value <= 0) return false
	if (panelSiteCost.value.random && secondGoodChoices.value.length === 0) return false
	if (panelSiteGearSlotNeeded.value && siteGearSlot.value < 0 && firstEmptyGearSlot.value < 0) return false
	return true
})
const canBuyGearNow = computed(() => {
	if (!panelSiteCost.value || !panelSite.value) return false
	if (gearSlot.value < 0) return false
	if (secondGoodChoices.value.length === 0) return false
	return blueAvailable.value > 0 || freeTradeHere("site")
})

function freeTradeHere(kind) {
	return !!(me.value && planet.value && me.value.freeTradeTiles.includes(planet.value.id + ":" + kind))
}
function closePanel() {
	store.context.panel = null
	store.context.selectedPlanet = -1
	store.context.selectedBuildKind = ""
	store.context.action = rf.ACT_NONE
	store.context.highwayCostsEnergy = false
	randomGood.value = -1
	siteGearSlot.value = -1
	gearSlot.value = -1
	gearRandomGood.value = -1
}
watch(panel, () => {
	randomGood.value = -1
	siteGearSlot.value = -1
	gearSlot.value = -1
	gearRandomGood.value = -1
})

async function buildSiteNow() {
	if (!panelSiteCost.value) return
	const chosen = panelSiteCost.value.random
		? randomGood.value >= 0
			? randomGood.value
			: (secondGoodChoices.value.find((g) => g.id !== panelSiteCost.value.printed)?.id ?? -1)
		: -1
	if (await controller.buildSite(chosen, panelSiteGearSlotNeeded.value ? siteGearSlot.value : -1)) {
		randomGood.value = -1
		siteGearSlot.value = -1
	}
}
async function buyGearNow() {
	if (gearSlot.value < 0) return
	const chosen = gearRandomGood.value >= 0 ? gearRandomGood.value : (secondGoodChoices.value.find((g) => g.id !== panelSpaceyardType.value?.cost[0])?.id ?? -1)
	if (chosen < 0) return
	if (await controller.buyGear(gearSlot.value, chosen)) {
		gearSlot.value = -1
		gearRandomGood.value = -1
	}
}

// Strip: highways, movement, pathways and ending the turn.
const freeHighwayMode = computed(() => actionTurn.value && !store.context.highwayCostsEnergy && (store.context.action === rf.ACT_PLACE_HIGHWAYS || (store.context.action === rf.ACT_NONE && store.gameflow.freeHighwaysLeft > 0 && !store.context.freeHighwaysFinished)))
const paidHighwayMode = computed(() => actionTurn.value && store.context.action === rf.ACT_PLACE_HIGHWAYS && store.context.highwayCostsEnergy)
const canShowPaidHighwayButton = computed(() => actionTurn.value && store.context.action !== rf.ACT_PLACE_HIGHWAYS && yellowAvailable.value > 0 && (store.gameflow.freeHighwaysLeft <= 0 || store.context.freeHighwaysFinished))
const pathwayMode = computed(() => store.context.action === rf.ACT_PATHWAY)
const canShowPathwayButton = computed(() => actionTurn.value && !store.gameflow.pendingExplore && !!me.value && (!me.value.pathways.placed || pathwayMode.value))
const canPlacePathways = computed(() => !!me.value && !me.value.pathways.placed && store.gameflow.turnType === rf.TURN_ACTION && store.context.selectedPathwayIn >= 0 && store.context.selectedPathwayOut >= 0 && store.context.selectedPathwayIn !== store.context.selectedPathwayOut)
const pathwayInName = computed(() => (store.context.selectedPathwayIn >= 0 ? rf.PLANETS[store.context.selectedPathwayIn]?.name : "…"))
const pathwayOutName = computed(() => (store.context.selectedPathwayOut >= 0 ? rf.PLANETS[store.context.selectedPathwayOut]?.name : "…"))

function collect(colour) {
	controller.collectEnergy(colour, { reuseHighwayNode: store.context.reuseHighwayNode })
}
function takeAction() {
	controller.chooseAction(store.context.reuseHighwayNode)
}
function stopMove() {
	controller.stopMovement()
}
function finishHighways() {
	store.context.freeHighwaysFinished = true
	store.context.action = rf.ACT_NONE
	store.context.highwayCostsEnergy = false
	store.context.panel = null
}
function togglePaidHighways() {
	if (paidHighwayMode.value) {
		finishHighways()
		return
	}
	store.context.action = rf.ACT_PLACE_HIGHWAYS
	store.context.highwayCostsEnergy = true
	store.context.panel = null
	store.context.selectedPlanet = -1
}
function togglePathways() {
	if (pathwayMode.value) {
		closePathways()
		return
	}
	store.context.action = rf.ACT_PATHWAY
	store.context.panel = null
	store.context.highwayCostsEnergy = false
	store.context.selectedPlanet = -1
}
function closePathways() {
	store.context.action = rf.ACT_NONE
	store.context.selectedPathwayIn = -1
	store.context.selectedPathwayOut = -1
}
function clearPathways() {
	store.context.selectedPathwayIn = -1
	store.context.selectedPathwayOut = -1
}
function placePathwaysNow() {
	controller.placePathways(store.context.selectedPathwayIn, store.context.selectedPathwayOut)
}
function respond(tradeId, accept) {
	controller.respondTrade(tradeId, accept)
}

// Kickout / flexi time gating (RNB-style, only while waiting off-turn).
const kickoutEligible = computed(() => {
	if (personal.trainingGame || personal.finishedGame || isReplay.value || gameOver.value) return false
	if (personal.pov < 0 || !personal.kickoutRequired || personal.kickoutRequired <= 0 || kickoutDismissed.value) return false
	if (!current.value || current.value.displayName === rf.BOT_NAME) return false
	return currentIndex.value !== personal.pov
})
const kickoutFlexiVisible = computed(() => kickoutEligible.value && personal.kickoutRequired === 1)
const kickoutVoteVisible = computed(() => kickoutEligible.value && personal.kickoutRequired > 1)
const flexiTimerText = computed(() => view.getFlexiKickoutTimerText())
const flexiSeconds = computed(() => view.getFlexiSecondsToNextKickout())
const myKickoutVote = computed(() => {
	if (personal.pov < 0) return undefined
	const voter = store.players[personal.pov]?.name
	return voter ? store.kickoutVotesData[voter] : undefined
})
const myVoteForTarget = computed(() => Array.isArray(myKickoutVote.value) && myKickoutVote.value[0] === current.value?.name)
const canConfirmKickout = computed(() => {
	if (store.kickoutVoteThreshold === 1) return true
	if (!myVoteForTarget.value) return false
	return Date.now() - Number(myKickoutVote.value[1] || 0) >= KICKOUT_SOLO_DELAY_MS
})
const kickoutVoteCount = computed(() => Object.values(store.kickoutVotesData || {}).filter((vote) => Array.isArray(vote) && vote[0] === current.value?.name).length)
const kickoutVoters = computed(() => Object.entries(store.kickoutVotesData || {}).filter(([, vote]) => Array.isArray(vote) && vote[0] === current.value?.name).map(([voter]) => voter).join(", "))
const votesLineText = computed(() => t("action.votesLine", { count: kickoutVoteCount.value, threshold: store.kickoutVoteThreshold, voters: kickoutVoters.value }))
function cancelKickout() {
	kickoutDismissed.value = true
	personal.kickoutRequired = 0
}
async function confirmKickout() {
	if (isReplay.value) return
	await IO.kickout()
}
async function voteKickout() {
	if (isReplay.value) return
	await IO.kickout()
}
async function keepInGame() {
	kickoutDismissed.value = true
	personal.kickoutRequired = 0
	await controller.skipMissingPlayerTurn()
}
watch(currentIndex, () => {
	kickoutDismissed.value = false
})
</script>

<template>
	<div id="actionPanel">
		<div v-if="store.gameMessages.actionError" class="errorText">{{ store.gameMessages.actionError }}</div>

		<p v-if="!gameOver" class="instruction" :class="{ replayHint: isReplay }">{{ instruction }}</p>

		<div v-if="gameOver" class="gameOverBox" hidden></div>

		<template v-else-if="isReplay"></template>

		<template v-else>
			<div v-if="resignPending" class="resignConfirmation">
				<p>{{ $t("resign.confirm") }}</p>
				<p>{{ $t("resign.unbalance") }}</p>
				<p>{{ $t("resign.carryOn") }}</p>
				<p>{{ $t("resign.stillCompete") }}</p>
				<img :src="view.getImage('resign')" alt="" />
				<button class="actionsLineButton" :disabled="resignSaving" @click="resignPending = false">{{ $t("resign.continue") }}</button>
				<button class="actionsLineButton" :disabled="resignSaving" @click="confirmResignation">{{ $t("resign.submit") }}</button>
			</div>
			<template v-else>
				<label v-if="isMyTurn && me && me.cubes <= 0 && ownedHighways.length" class="reuseChoice">
					{{ $t("action.reuseHighway") }}
					<select v-model="store.context.reuseHighwayNode">
						<option :value="null">{{ $t("action.chooseHighway") }}</option>
						<option v-for="node in ownedHighways" :key="node" :value="node">{{ map.nodeLabel(node) }}</option>
					</select>
				</label>

				<template v-if="isMyTurn">
					<template v-if="chooseTurn">
						<div class="energyChoices">
							<button
								v-for="c in 3"
								:key="c"
								type="button"
								class="energyChoice"
								:style="{ '--energy-colour': rf.ENERGY_HEX[c - 1] }"
								:aria-label="$t('energy.collect', { colour: view.energyLabel(c - 1) })"
								@click="collect(c - 1)"
							>
								<span class="energyMarkerBig" :style="{ backgroundColor: rf.ENERGY_HEX[c - 1] }">
									<img :src="view.energyImage(c - 1)" alt="" @error="$event.target.style.display = 'none'" />
									<span class="energyMarkerLetter">{{ view.energyLabel(c - 1).charAt(0) }}</span>
								</span>
								<span class="energyChoiceLabel">{{ $t("energy.collect", { colour: view.energyLabel(c - 1) }) }}</span>
								<span class="energyGains">
									<span v-for="gain in energyGains(c - 1)" :key="gain.colour" class="gainChip" :title="gain.count + ' ' + view.energyLabel(gain.colour)">
										<span class="gainIconWrap" :style="{ backgroundColor: rf.ENERGY_HEX[gain.colour] }">
											<img :src="view.energyImage(gain.colour)" alt="" @error="$event.target.style.display = 'none'" />
										</span>
										{{ gain.count }} {{ view.energyLabel(gain.colour) }}
									</span>
								</span>
							</button>
						</div>
						<button class="actionsLineButton bigAction" @click="takeAction">{{ $t("action.takeAction") }}</button>

						<div class="subSection collectQueue">
							<b>{{ $t("collectQueue.title") }}</b>
							<div class="queueHint">{{ $t("collectQueue.hint") }}</div>
							<div class="queueAddRow">
								<button
									v-for="c in 3"
									:key="c"
									type="button"
									class="actionsLineButton queueAddButton"
									:style="{ '--energy-colour': rf.ENERGY_HEX[c - 1] }"
									:aria-label="$t('collectQueue.title') + ': + ' + view.energyLabel(c - 1)"
									@click="addQueued(c - 1)"
								>
									<span class="queuePlus">+</span>
									<span class="queueIconWrap" :style="{ backgroundColor: rf.ENERGY_HEX[c - 1] }">
										<img :src="view.energyImage(c - 1)" alt="" @error="$event.target.style.display = 'none'" />
										<span class="queueIconFallback">{{ view.energyLabel(c - 1).charAt(0) }}</span>
									</span>
									{{ view.energyLabel(c - 1) }}
								</button>
							</div>
							<div v-if="myQueue.length" class="queueList">
								<span v-for="(colour, index) in myQueue" :key="index" class="queueChip" :title="$t('collectQueue.chipTitle', { number: index + 1, colour: view.energyLabel(colour) })" :aria-label="$t('collectQueue.chipTitle', { number: index + 1, colour: view.energyLabel(colour) })">
									<span class="queueIndex">{{ index + 1 }}</span>
									<span class="queueIconWrap" :style="{ backgroundColor: rf.ENERGY_HEX[colour] }">
										<img :src="view.energyImage(colour)" alt="" @error="$event.target.style.display = 'none'" />
										<span class="queueIconFallback">{{ view.energyLabel(colour).charAt(0) }}</span>
									</span>
									<button type="button" class="queueDrop" :aria-label="$t('collectQueue.remove', { colour: view.energyLabel(colour) })" @click="dropQueued(index)">×</button>
								</span>
								<button type="button" class="actionsLineButton queueClearButton" @click="controller.clearCollectQueue">{{ $t("collectQueue.clear") }}</button>
							</div>
						</div>
					</template>

					<template v-else-if="actionTurn">
						<div v-if="!store.gameflow.pendingExplore" class="undoRow">
							<button type="button" class="actionsLineButton undoButton" :disabled="!canUndo" :title="$t('undo.undoHint')" @click="controller.undoActionStep">↶ {{ $t("undo.undo") }}</button>
							<button type="button" class="actionsLineButton undoButton" :disabled="!canRedo" :title="$t('undo.redoHint')" @click="controller.redoActionStep">↷ {{ $t("undo.redo") }}</button>
							<button type="button" class="actionsLineButton undoButton" :disabled="!canReset" :title="$t('undo.restartHint')" @click="controller.resetActionTurn">{{ $t("undo.restart") }}</button>
							<span class="smallNote">{{ $t("undo.steps", { count: stepsTaken }) }}</span>
						</div>

						<div v-if="panel && panelPlanet" class="subPanel contextPanel" role="region" :aria-label="panelTitle">
							<div class="panelHeader">
								<b>{{ panelTitle }}</b>
								<button type="button" class="actionsLineButton closePanelButton" @click="closePanel">{{ $t("common.cancel") }}</button>
							</div>

							<template v-if="panel.type === 'buildSite' && panelSite">
								<div v-if="panelSite.built" class="panelNote">{{ $t("action.alreadyBuilt", { kind: panelSite.kind === "spaceyard" ? $t("action.spaceyard") : $t("action.consumerSite") }) }}</div>
								<template v-else>
									<div v-if="panelSiteCost" class="panelLine">
										<template v-if="panelSiteCost.random">{{ $t("action.buildSiteLine", { kind: $t("action.spaceyard"), good: rf.goodName(panelSiteCost.printed) }) }}</template>
										<template v-else>{{ $t("action.buildConsumerLine", { good: rf.goodName(panelSiteCost.printed) }) }}</template>
									</div>
									<div v-if="panelSite.kind === 'spaceyard' && panelSpaceyardType" class="panelNote">{{ $t("action.spaceyardReward", { gear: rf.gearName(panelSpaceyardType.gear) }) }}</div>
									<div v-else-if="panelConsumerTile" class="panelNote">{{ $t("action.consumerThenSells", { good: rf.goodName(panelSiteCost.printed), points: panelConsumerTile.points }) }}</div>
									<label v-if="panelSiteCost && panelSiteCost.random" class="panelField">
										{{ $t("common.chooseSecondGood") }}
										<select v-model.number="randomGood">
											<option :value="-1">{{ $t("common.chooseSecondGood") }}</option>
											<option v-for="g in secondGoodChoices" :key="g.id" :value="g.id">{{ $t("common.goodCount", { good: rf.goodName(g.id), count: g.count }) }}</option>
										</select>
									</label>
									<label v-if="panelSiteGearSlotNeeded && validGearSlots.length" class="panelField">
										{{ $t("common.chooseSlot") }}
										<select v-model.number="siteGearSlot">
											<option :value="-1">{{ $t("common.chooseSlot") }}</option>
											<option v-for="entry in validGearSlots" :key="entry.index" :value="entry.index">{{ $t("action.slotOption", { number: entry.index + 1, gear: me.gear[entry.index] ? view.gearLabel(me.gear[entry.index]) : $t("action.emptySlotSpeed", { number: entry.slot.number }) }) }}</option>
										</select>
									</label>
									<button type="button" class="actionsLineButton" :disabled="!canBuildPanelSite" @click="buildSiteNow">{{ $t("action.buildSite") }}</button>
								</template>
							</template>

							<template v-else-if="panel.type === 'buildFactory'">
								<div v-if="panelPlanet.start" class="panelNote">{{ $t("errors.noFactorySlot") }}</div>
								<div v-else-if="panelPlanetState.factory" class="panelNote">{{ $t("action.factoryLine", { factory: rf.factoryName(panelPlanetState.factory.typeId) }) }}</div>
								<template v-else>
									<div v-if="buildableFactories.length === 0" class="panelNote">{{ $t("action.noFactories") }}</div>
									<div v-else class="factoryList">
										<div v-for="factory in buildableFactories" :key="factory.id" class="factoryOption">
											<span class="recipe" :title="rf.factoryName(factory.id)">
												<img v-for="(good, index) in factory.input" :key="index" :src="funcs.goodImage(good)" :alt="rf.goodName(good)" :title="rf.goodName(good)" />
												<span>→</span>
												<img :src="funcs.goodImage(factory.output)" :alt="rf.goodName(factory.output)" :title="rf.goodName(factory.output)" />
											</span>
											<span class="recipeNames">{{ rf.factoryName(factory.id) }} · {{ factory.points }} {{ $t("common.vp") }} · ×{{ factory.count }}</span>
											<button type="button" class="actionsLineButton" :disabled="!factory.affordable" @click="controller.buildFactory(factory.id)">{{ $t("action.build") }}</button>
										</div>
									</div>
								</template>
							</template>

							<template v-else-if="panel.type === 'buyGear' && panelSite">
								<div v-if="!panelSite.built" class="panelNote">{{ $t("action.siteNotBuilt", { kind: $t("action.spaceyard") }) }}</div>
								<template v-else>
									<div v-if="panelSpaceyardType" class="panelLine">{{ $t("action.buildsGear", { gear: rf.gearName(panelSpaceyardType.gear), good: rf.goodName(panelSpaceyardType.cost[0]) }) }}</div>
									<label class="panelField">
										{{ $t("common.chooseSlot") }}
										<select v-model.number="gearSlot">
											<option :value="-1">{{ $t("common.chooseSlot") }}</option>
											<option v-for="entry in validGearSlots" :key="entry.index" :value="entry.index">{{ $t("action.slotOption", { number: entry.index + 1, gear: me.gear[entry.index] ? view.gearLabel(me.gear[entry.index]) : $t("action.emptySlotSpeed", { number: entry.slot.number }) }) }}</option>
										</select>
									</label>
									<label class="panelField">
										{{ $t("common.chooseSecondGood") }}
										<select v-model.number="gearRandomGood">
											<option :value="-1">{{ $t("common.chooseSecondGood") }}</option>
											<option v-for="g in secondGoodChoices" :key="g.id" :value="g.id">{{ $t("common.goodCount", { good: rf.goodName(g.id), count: g.count }) }}</option>
										</select>
									</label>
									<button type="button" class="actionsLineButton" :disabled="!canBuyGearNow" @click="buyGearNow">{{ $t("action.buyGear") }}</button>
								</template>
							</template>
						</div>

						<div v-if="showPrivilegeControls" class="privilegeControls">
							<b>{{ $t("action.privileges") }}</b>
							<label v-if="me.privileges <= 0" class="panelField">
								{{ $t("action.reusePrivilege") }}
								<select v-model="privilegeSource">
									<option :value="null">{{ $t("action.choosePrivilege") }}</option>
									<option v-for="source in ownedPrivileges" :key="source.planetId + source.kind" :value="source">{{ rf.PLANETS[source.planetId]?.name }} · {{ source.kind === "mine" ? $t("action.mine") : source.kind === "factory" ? $t("action.factory") : $t("common.site") }}</option>
								</select>
							</label>
							<div class="buttonGrid">
								<button type="button" class="actionsLineButton" :disabled="!canClaim('mine')" @click="claim('mine')">{{ $t("action.claimMine") }}</button>
								<button type="button" class="actionsLineButton" :disabled="!canClaim('site')" @click="claim('site')">{{ $t("action.claimSite") }}</button>
								<button type="button" class="actionsLineButton" :disabled="!canClaim('factory')" @click="claim('factory')">{{ $t("action.claimFactory") }}</button>
							</div>
						</div>

						<template v-if="!store.gameflow.pendingExplore">
							<div class="actionStrip">
								<template v-if="freeHighwayMode">
									<span class="statusChip">{{ $t("action.placeFreeHighway", { count: store.gameflow.freeHighwaysLeft }) }}</span>
									<button type="button" class="actionsLineButton" @click="finishHighways">{{ $t("action.finishPlacing") }}</button>
								</template>
								<template v-else-if="paidHighwayMode">
									<span class="statusChip">{{ $t("action.buildHighway") }}</span>
									<button type="button" class="actionsLineButton" @click="finishHighways">{{ $t("action.finishPlacing") }}</button>
								</template>
								<button v-else-if="canShowPaidHighwayButton" type="button" class="actionsLineButton" @click="togglePaidHighways">{{ $t("action.buildHighway") }}</button>

								<button v-if="actionTurn && store.gameflow.movement.remaining > 0" type="button" class="actionsLineButton" @click="stopMove">{{ $t("action.stopMoving") }}</button>

								<template v-if="canShowPathwayButton">
									<button type="button" class="actionsLineButton" :class="{ active: pathwayMode }" :disabled="me.pathways.placed && !pathwayMode" @click="togglePathways">{{ $t("action.pathways") }}</button>
									<template v-if="pathwayMode">
										<span class="statusChip">{{ $t("action.entrancePlanet") }}: {{ pathwayInName }}</span>
										<span class="arrowChip">→</span>
										<span class="statusChip">{{ $t("action.exitPlanet") }}: {{ pathwayOutName }}</span>
										<button type="button" class="actionsLineButton" @click="clearPathways">{{ $t("common.clear") }}</button>
										<button type="button" class="actionsLineButton" :disabled="!canPlacePathways" @click="placePathwaysNow">{{ $t("action.placePathways") }}</button>
									</template>
								</template>

								<button type="button" class="actionsLineButton endTurnButton" @click="controller.endActionTurn">{{ $t("action.endTurn") }}</button>
							</div>
						</template>

						<div v-if="openOffers.length || outgoingTrades.length" class="subSection offers">
							<b>{{ $t("action.tradeOffers") }}</b>
							<div v-for="trade in openOffers" :key="trade.id" class="tradeOffer">
								<div class="offerLine">
									<span>{{ $t("action.offerLine", { player: playerName(trade.from), give: funcs.formatGoods(trade.give), receive: funcs.formatGoods(trade.receive) }) }}</span>
									<span class="offerGoods">
										<span v-for="good in groupedGoods(trade.give)" :key="'g' + good.id" class="offerGood" :title="rf.goodName(good.id) + ' ×' + good.count">
											<img :src="funcs.goodImage(good.id)" alt="" /><b v-if="good.count > 1">{{ good.count }}</b>
										</span>
										<span class="arrowChip">⇄</span>
										<span v-for="good in groupedGoods(trade.receive)" :key="'r' + good.id" class="offerGood" :title="rf.goodName(good.id) + ' ×' + good.count">
											<img :src="funcs.goodImage(good.id)" alt="" /><b v-if="good.count > 1">{{ good.count }}</b>
										</span>
									</span>
								</div>
								<button type="button" class="actionsLineButton" @click="respond(trade.id, true)">{{ $t("common.accept") }}</button>
								<button type="button" class="actionsLineButton" @click="respond(trade.id, false)">{{ $t("common.decline") }}</button>
							</div>
							<div v-for="trade in outgoingTrades" :key="trade.id" class="tradeOffer out">
								<span>{{ $t("action.waitingOffer", { player: playerName(trade.to), give: funcs.formatGoods(trade.give), receive: funcs.formatGoods(trade.receive) }) }}</span>
								<span class="offerGoods">
									<span v-for="good in groupedGoods(trade.give)" :key="'og' + good.id" class="offerGood" :title="rf.goodName(good.id) + ' ×' + good.count">
										<img :src="funcs.goodImage(good.id)" alt="" /><b v-if="good.count > 1">{{ good.count }}</b>
									</span>
									<span class="arrowChip">⇄</span>
									<span v-for="good in groupedGoods(trade.receive)" :key="'or' + good.id" class="offerGood" :title="rf.goodName(good.id) + ' ×' + good.count">
										<img :src="funcs.goodImage(good.id)" alt="" /><b v-if="good.count > 1">{{ good.count }}</b>
									</span>
								</span>
							</div>
						</div>
					</template>
				</template>

				<template v-else>
					<div class="waitBox">
						<p>{{ $t("action.waitingFor", { player: current ? playerName(currentIndex) : $t("action.otherPlayers") }) }}</p>
						<div v-if="hasIncoming" class="subSection offers">
							<b>{{ $t("action.tradeOffersForYou") }}</b>
							<div v-for="trade in openOffers" :key="trade.id" class="tradeOffer">
								<div class="offerLine">
									<span>{{ $t("action.offerLine", { player: playerName(trade.from), give: funcs.formatGoods(trade.give), receive: funcs.formatGoods(trade.receive) }) }}</span>
									<span class="offerGoods">
										<span v-for="good in groupedGoods(trade.give)" :key="'g' + good.id" class="offerGood" :title="rf.goodName(good.id) + ' ×' + good.count">
											<img :src="funcs.goodImage(good.id)" alt="" /><b v-if="good.count > 1">{{ good.count }}</b>
										</span>
										<span class="arrowChip">⇄</span>
										<span v-for="good in groupedGoods(trade.receive)" :key="'r' + good.id" class="offerGood" :title="rf.goodName(good.id) + ' ×' + good.count">
											<img :src="funcs.goodImage(good.id)" alt="" /><b v-if="good.count > 1">{{ good.count }}</b>
										</span>
									</span>
								</div>
								<button type="button" class="actionsLineButton" @click="respond(trade.id, true)">{{ $t("common.accept") }}</button>
								<button type="button" class="actionsLineButton" @click="respond(trade.id, false)">{{ $t("common.decline") }}</button>
							</div>
						</div>

						<div v-if="kickoutEligible" class="kickoutBox" role="region" :aria-label="$t('action.playerFallback')">
							<p class="kickoutLine">
								<b>{{ playerName(currentIndex) }}</b>
								<span v-if="kickoutFlexiVisible" class="flexiTimer" :class="{ kickoutTimerBlink: flexiSeconds < 60 }"> · {{ $t("action.remainingFlexiTime") }}: {{ flexiTimerText }}</span>
							</p>
							<template v-if="kickoutVoteVisible">
								<p class="kickoutVotes">{{ votesLineText }}</p>
								<p v-if="myVoteForTarget && !canConfirmKickout" class="kickoutNote">{{ $t("messages.kickoutVote") }}</p>
								<div class="kickoutActions">
									<button v-if="canConfirmKickout" type="button" class="actionsLineButton" @click="confirmKickout">{{ $t("action.confirmKickout") }}</button>
									<button v-else-if="!myVoteForTarget" type="button" class="actionsLineButton" @click="voteKickout">{{ $t("action.voteKickout", { player: playerName(currentIndex) }) }}</button>
									<button type="button" class="actionsLineButton" @click="keepInGame">{{ $t("action.keepInGame", { name: playerName(currentIndex) }) }}</button>
									<button type="button" class="actionsLineButton" @click="cancelKickout">{{ $t("action.notNow") }}</button>
								</div>
							</template>
							<div v-else-if="kickoutFlexiVisible" class="kickoutActions">
								<button type="button" class="actionsLineButton" @click="keepInGame">{{ $t("action.keepInGame", { name: playerName(currentIndex) }) }}</button>
								<button type="button" class="actionsLineButton" @click="cancelKickout">{{ $t("action.notNow") }}</button>
							</div>
						</div>
					</div>
				</template>
				<button v-if="personal.canResign()" class="actionsLineButton resignButton" @click="resignPending = true">{{ $t("topMenu.resign") }}</button>
			</template>
		</template>
	</div>
</template>

<style scoped>
#actionPanel {
	width: 100%;
	box-sizing: border-box;
	overflow: visible;
	position: relative;
	background: #f7fbff;
	border: 1px solid #888;
	border-radius: 6px;
	padding: 6px 10px;
	text-align: left;
	font-size: 13px;
	flex: 0 0 auto;
	display: flex;
	flex-wrap: wrap;
	align-content: flex-start;
	gap: 6px;
}
.instruction { width: 100%; margin: 0; font-size: 15px; line-height: 1.3; color: #1a2f42; font-weight: 600; }
.instruction.replayHint { color: #555; }
.buttonGrid { display: flex; flex-wrap: wrap; gap: 4px; }
.energyChoices { display: flex; flex-wrap: wrap; gap: 6px; width: 100%; }
.energyChoice { display: flex; flex-direction: column; align-items: center; gap: 3px; width: 96px; padding: 5px 3px; border: 2px solid var(--energy-colour); border-radius: 6px; background: #fff; cursor: pointer; font-size: 12px; color: #1b1b1b; }
.energyChoice:hover, .energyChoice:focus-visible { background: #f2f7ff; box-shadow: 0 0 0 2px rgba(0, 0, 0, 0.12); }
.energyMarkerBig { position: relative; width: 34px; height: 34px; border-radius: 50%; border: 2px solid #222; display: inline-flex; align-items: center; justify-content: center; overflow: hidden; color: #fff; font-weight: bold; }
.energyMarkerBig img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; background: inherit; z-index: 1; }
.energyMarkerLetter { position: relative; z-index: 0; font-size: 14px; text-shadow: 0 1px 2px rgba(0, 0, 0, 0.75); }
.energyChoiceLabel { font-weight: bold; font-size: 12px; line-height: 1.15; }
.energyGains { display: flex; flex-wrap: wrap; gap: 2px; justify-content: center; font-size: 11px; }
.gainChip { display: inline-flex; align-items: center; gap: 2px; background: #f2f2f2; border-radius: 7px; padding: 0 4px; white-space: nowrap; }
.gainIconWrap { position: relative; display: inline-flex; width: 12px; height: 12px; border-radius: 50%; border: 1px solid #333; overflow: hidden; }
.gainIconWrap img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; }
.bigAction { margin-top: 0; font-size: 15px; }
.endTurnButton { border-color: #a33; color: #800; }
.subPanel { width: 100%; box-sizing: border-box; border: 1px solid #b49a54; border-radius: 4px; padding: 5px 7px; background: #fffbe8; display: flex; flex-wrap: wrap; align-items: center; gap: 5px; }
.panelHeader { width: 100%; display: flex; justify-content: space-between; align-items: center; gap: 6px; }
.panelLine { width: 100%; font-size: 14px; }
.panelNote { width: 100%; font-size: 12px; color: #444; }
.panelField { display: flex; align-items: center; gap: 4px; font-size: 12px; margin: 2px 4px 2px 0; flex-wrap: wrap; }
#actionPanel .actionsLineButton { margin: 2px; padding: 4px 8px; font-size: 13px; }
#actionPanel .closePanelButton { padding: 2px 6px; font-size: 12px; }
#actionPanel .actionsLineButton.active { background: #dcebff; border-color: #1e5cff; }
.privilegeControls { width: 100%; box-sizing: border-box; border-top: 1px solid #d8c58f; padding-top: 4px; display: flex; flex-wrap: wrap; align-items: center; gap: 4px; font-size: 12px; }
.actionStrip { width: 100%; display: flex; flex-wrap: wrap; align-items: center; gap: 3px; border-top: 1px solid #d8c58f; padding-top: 4px; }
.statusChip { font-size: 12px; background: #fff; border: 1px solid #b49a54; border-radius: 10px; padding: 1px 7px; }
.arrowChip { font-size: 13px; color: #555; }
.smallNote { color: #555; font-size: 12px; }
.recipe { display: inline-flex; align-items: center; gap: 2px; }
.recipe img { width: 24px; height: 24px; object-fit: contain; }
.factoryList { width: 100%; display: flex; flex-direction: column; gap: 4px; }
.factoryOption { display: grid; grid-template-columns: auto 1fr auto; align-items: center; gap: 5px; font-size: 12px; }
.factoryOption .actionsLineButton { margin: 0; padding: 2px 6px; font-size: 12px; }
.recipeNames { font-size: 12px; color: #333; line-height: 1.2; }
.undoRow { width: 100%; display: flex; align-items: center; flex-wrap: wrap; gap: 4px; padding-bottom: 3px; border-bottom: 1px dashed #9fb4cc; }
#actionPanel .undoButton { margin: 0; padding: 2px 6px; font-size: 12px; border-color: #3d5a80; }
.collectQueue { width: 100%; }
.queueHint { font-size: 12px; color: #555; margin: 2px 0; }
.queueAddRow { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 3px; }
.queueAddButton { display: inline-flex; align-items: center; gap: 3px; margin: 0; padding: 2px 6px; font-size: 12px; background: #fff; border-width: 2px; }
.queuePlus { font-weight: bold; }
.queueIconWrap { position: relative; display: inline-flex; width: 18px; height: 18px; border-radius: 50%; border: 1px solid #333; align-items: center; justify-content: center; overflow: hidden; color: #fff; font-size: 10px; font-weight: bold; }
.queueIconWrap img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; z-index: 1; }
.queueIconFallback { position: relative; z-index: 0; text-shadow: 0 1px 1px rgba(0, 0, 0, 0.7); }
.queueList { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; margin-top: 4px; }
.queueChip { display: inline-flex; align-items: center; gap: 2px; background: #fff; border: 1px solid #555; border-radius: 12px; padding: 1px 3px; font-size: 12px; }
.queueIndex { font-size: 11px; font-weight: bold; padding: 0 2px; }
.queueDrop { border: 0; background: transparent; color: #333; cursor: pointer; font-size: 14px; line-height: 1; padding: 0 3px; }
#actionPanel .queueClearButton { margin: 0; padding: 1px 6px; font-size: 12px; border-color: #a33; color: #800; }
select { max-width: 100%; font-size: 12px; margin: 1px; }
.tradeOffer { border: 1px solid #c9b06a; border-radius: 3px; padding: 3px 4px; margin-top: 3px; background: #fff; display: flex; flex-wrap: wrap; align-items: center; gap: 4px; font-size: 12px; }
.tradeOffer.out { background: #eef3ff; color: #445; }
.offerLine { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; }
.offerGoods { display: inline-flex; align-items: center; gap: 2px; }
.offerGood { position: relative; display: inline-flex; align-items: center; }
.offerGood img { width: 20px; height: 20px; object-fit: contain; }
.offerGood b { font-size: 10px; margin-left: -2px; }
.offers { max-height: 38vh; overflow-y: auto; width: 100%; }
.waitBox { width: 100%; text-align: left; margin-top: 0; }
.waitBox p { margin: 3px 0; }
.kickoutBox { width: 100%; border: 1px solid #b49a54; border-radius: 4px; padding: 4px 6px; background: #fffbe8; margin-top: 4px; font-size: 13px; }
.kickoutLine { margin: 2px 0; }
.kickoutVotes { margin: 2px 0; font-size: 12px; }
.kickoutNote { margin: 2px 0; font-size: 12px; color: #555; }
.kickoutActions { display: flex; flex-wrap: wrap; gap: 3px; margin-top: 3px; }
.kickoutTimerBlink { animation: kickoutTimerBlink 1s step-end infinite; }
@keyframes kickoutTimerBlink { 50% { opacity: 0; } }
.resignConfirmation { width: 100%; font-size: 15px; text-align: center; }
.resignConfirmation p { margin: 8px 0; }
.resignConfirmation img { display: block; max-width: 180px; margin: 8px auto; }
.reuseChoice { display: flex; flex-direction: column; font-size: 12px; margin: 2px 0; width: 100%; }
.resignButton { border-color: #a33; }
.gameOverBox { display: none; }
</style>
