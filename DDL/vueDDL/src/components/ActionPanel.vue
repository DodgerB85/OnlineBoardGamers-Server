<script setup>
import { computed, ref } from "vue"
import * as rf from "../js/DDLreference.js"
import * as rules from "../js/DDLrules.js"
import * as controller from "../js/DDLcontroller.js"
import * as IO from "../backend/DDL_IO.js"
import * as funcs from "../js/DDLfuncs.js"
import * as view from "../js/DDLview.js"
import * as map from "../js/DDLmap.js"
import { buildBgStatsUrl } from "../js/DDL_bgStats.js"
import { useModelStore } from "../stores/DDLstore.js"
import { usePersonalStore } from "../stores/DDLpersonal.js"

const store = useModelStore()
const personal = usePersonalStore()

// BG Stats export is opt-in per user (profile.bgStatsEnabled) and only makes
// sense for someone who actually sat at the table.
const bgStatsUrl = computed(() =>
	window.initData.bgStatsEnabled === 1 &&
	!personal.trainingGame &&
	(window.initData?.playerNames ?? []).includes(personal.name) &&
	store.gameflow.phase === rf.PHASE_GAME_OVER
		? buildBgStatsUrl()
		: undefined
)
const showBgStatsQr = ref(false)
const bgStatsCopied = ref(false)
const bgStatsQrSvg = computed(() => (showBgStatsQr.value ? window.OBGQR.toSvg(bgStatsUrl.value) : ""))

function copyBgStatsLink() {
	// Clipboard permission can be refused; the QR code below is the fallback.
	navigator.clipboard.writeText(bgStatsUrl.value).then(() => {
		bgStatsCopied.value = true
		setTimeout(() => (bgStatsCopied.value = false), 2000)
	})
}

const resignPending = ref(false)
const resignSaving = ref(false)
const privilegeSource = ref(null)
const rankedPlayers = computed(() => store.gameflow.finalPositions.flatMap((group, rank) => group.map((index) => {
	const player = store.players[index]
	let built = 0
	let sold = 0
	for (const entry of store.history) {
		if (entry[1] !== index) continue
		const params = entry[3] || []
		if (entry[0] === rf.HIST_BUILD && params[0] === "factory") built += params[2]
		if (entry[0] === rf.HIST_BUILD && params[0] === "site") built += params[1]
		if (entry[0] === rf.HIST_TRADE && params[0] === "consumer") sold += params[1]
	}
	return { player, index, rank, built, sold, other: player.score - built - sold }
})))
const hasOtherPoints = computed(() => rankedPlayers.value.some((row) => row.other !== 0))
async function confirmResignation() {
	if (resignSaving.value) return
	resignSaving.value = true
	try {
		if (await IO.resign()) resignPending.value = false
	} finally {
		resignSaving.value = false
	}
}
const randomGood = ref(-1)
const siteGearSlot = ref(-1)
const gearSlot = ref(-1)
const gearRandomGood = ref(-1)

const myIndex = computed(() => {
	if (personal.trainingGame) return store.gameflow.turnOrder[0]
	return personal.pov
})
const me = computed(() => (myIndex.value >= 0 ? store.players[myIndex.value] : null))
const currentIndex = computed(() => store.gameflow.turnOrder[0])
const current = computed(() => (currentIndex.value >= 0 ? store.players[currentIndex.value] : null))
const isMyTurn = computed(() => personal.canPlay() && currentIndex.value === myIndex.value)
// Virtual markers spend like real ones during a free action turn.
const yellowAvailable = computed(() => (me.value ? me.value.energy[rf.YELLOW_ENERGY] + me.value.virtual[rf.YELLOW_ENERGY] : 0))
const blueAvailable = computed(() => (me.value ? me.value.energy[rf.BLUE_ENERGY] + me.value.virtual[rf.BLUE_ENERGY] : 0))
const redAvailable = computed(() => (me.value ? me.value.energy[rf.RED_ENERGY] + me.value.virtual[rf.RED_ENERGY] : 0))
const planet = computed(() => (me.value ? rules.playerPlanet(store, myIndex.value) : null))
const planetState = computed(() => (planet.value ? rules.planetState(store, planet.value.id) : null))
const incomingTrades = computed(() => store.board.trades.filter((t) => t.status === "pending" && t.to === myIndex.value))
// A practice game drives every seat, so it answers every offer and never waits on one.
const openOffers = computed(() => (personal.trainingGame ? store.board.trades.filter((t) => t.status === "pending") : incomingTrades.value))
const outgoingTrades = computed(() => (personal.trainingGame ? [] : store.board.trades.filter((t) => t.status === "pending" && t.from === myIndex.value)))
const otherPlayersHere = computed(() => {
	if (!me.value || !me.value.ship.node) return []
	return store.players
		.map((p, idx) => ({ p, idx }))
		.filter((entry) => entry.idx !== myIndex.value && entry.p.ship.node === me.value.ship.node && rf.planetByNode(entry.p.ship.node))
})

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
function energyShort(colour) {
	return view.energyLabel(colour).charAt(0)
}
function addQueued(colour) {
	controller.queueCollect(colour)
}
function dropQueued(index) {
	controller.unqueueCollect(index)
}

const site = computed(() => (planetState.value ? planetState.value.site : null))
const siteCost = computed(() => (planet.value ? rules.siteCost(store, planet.value.id) : null))
const spaceyardType = computed(() => {
	if (!site.value || site.value.kind !== "spaceyard") return null
	return rf.SPACEYARD_TYPES[site.value.tileId]
})
const firstEmptyGearSlot = computed(() => (me.value ? rules.firstEmptyGearSlot(me.value) : -1))
const siteGearSlotNeeded = computed(() => !!site.value && site.value.kind === "spaceyard" && !site.value.built)
const validGearSlots = computed(() => me.value ? rf.SHIP_SLOTS.map((slot, index) => ({ slot, index })).filter((entry) => me.value.gear[entry.index] || entry.index === firstEmptyGearSlot.value) : [])
const ownedHighways = computed(() => Object.entries(store.board.highways).filter(([, owner]) => owner === myIndex.value).map(([node]) => node))
const ownedPrivileges = computed(() => store.board.planets.flatMap((planet) => Object.entries(planet.privileges).filter(([, owner]) => owner === myIndex.value).map(([kind]) => ({ planetId: planet.id, kind }))))
async function claim(kind) {
	if (await controller.claimPrivilege(kind, me.value.privileges <= 0 ? privilegeSource.value : null)) privilegeSource.value = null
}
const consumerTile = computed(() => {
	if (!site.value || site.value.kind !== "consumer") return null
	return rf.CONSUMER_TILES.find((t) => t.id === site.value.tileId)
})
const factoryRecipe = computed(() => {
	if (!planetState.value || !planetState.value.factory) return null
	return rf.FACTORIES_BY_ID[planetState.value.factory.typeId]
})
const buildableFactories = computed(() => {
	if (!planetState.value || planetState.value.factory || (planet.value && planet.value.start)) return []
	return store.board.factoryStock
		.filter((f) => f.count > 0)
		.map((stock) => {
			const factory = rf.FACTORIES_BY_ID[stock.id]
			return {
				...factory,
				count: stock.count,
				affordable: me.value && rules.hasGoods(me.value, factory.input) && yellowAvailable.value > 0,
			}
		})
})
const canClaim = (kind) => {
	if (!planetState.value) return false
	if (kind === "site" && !planetState.value.site) return false
	if (kind === "factory" && !planetState.value.factory) return false
	return planetState.value.privileges[kind] === -1 && me.value && (me.value.privileges > 0 || privilegeSource.value) && yellowAvailable.value >= 3
}
const canPlacePathways = computed(() => me.value && !me.value.pathways.placed && store.gameflow.turnType === rf.TURN_ACTION && store.context.selectedPathwayIn >= 0 && store.context.selectedPathwayOut >= 0 && store.context.selectedPathwayIn !== store.context.selectedPathwayOut)
// A privilege makes that one tile free after the first trade energy is paid.
const freeTradeHere = (kind) => !!(me.value && planet.value && me.value.freeTradeTiles.includes(planet.value.id + ":" + kind))
const hasIncoming = computed(() => incomingTrades.value.length > 0)
const currentPlanetShips = computed(() => {
	if (!planet.value) return []
	return store.players.filter((p) => p.ship.node === "P" + planet.value.id)
})

function collect(colour) {
	controller.collectEnergy(colour, { reuseHighwayNode: store.context.reuseHighwayNode })
}
function gainText(colour) {
	const gains = rules.energyGain(me.value, colour)
	return gains.map((n, i) => (n ? n + " " + view.energyLabel(i).charAt(0) : "")).filter(Boolean).join(" ")
}
function takeAction() {
	controller.chooseAction(store.context.reuseHighwayNode)
}
function stopMove() {
	controller.stopMovement()
}
function openHighways(costEnergy) {
	store.context.action = rf.ACT_PLACE_HIGHWAYS
	store.context.highwayCostsEnergy = costEnergy
}
function openMove() {
	controller.startMovement()
}
function openBuild() {
	store.context.selectedPlanet = planet.value ? planet.value.id : -1
	store.context.action = rf.ACT_BUILD
}
function openTrade() {
	store.context.selectedPlanet = planet.value ? planet.value.id : -1
	store.context.action = rf.ACT_TRADE
}
function openPathways() {
	store.context.action = rf.ACT_PATHWAY
}
async function buildSiteNow() {
	if (!siteCost.value) return
	const chosen = siteCost.value.random
		? randomGood.value >= 0
			? randomGood.value
			: (goodChoices.value.find((g) => g.id !== siteCost.value.printed)?.id ?? -1)
		: -1
	if (siteGearSlotNeeded.value && siteGearSlot.value < 0 && firstEmptyGearSlot.value < 0) return
	if (await controller.buildSite(chosen, siteGearSlotNeeded.value ? siteGearSlot.value : -1)) {
		randomGood.value = -1
		siteGearSlot.value = -1
	}
}
async function buyGearNow() {
	if (gearSlot.value < 0) return
	const chosen = gearRandomGood.value >= 0 ? gearRandomGood.value : (goodChoices.value.find((g) => g.id !== spaceyardType.value.cost[0])?.id ?? -1)
	if (await controller.buyGear(gearSlot.value, chosen)) {
		gearSlot.value = -1
		gearRandomGood.value = -1
	}
}
function placePathwaysNow() {
	controller.placePathways(store.context.selectedPathwayIn, store.context.selectedPathwayOut)
}
function skipMissing() {
	controller.skipMissingPlayerTurn()
}
function respond(tradeId, accept) {
	controller.respondTrade(tradeId, accept)
}
function openTradeModal() {
	store.viewSettings.showTrade = true
}
</script>

<template>
	<div id="actionPanel">
		<div v-if="store.gameMessages.actionError" class="errorText">{{ store.gameMessages.actionError }}</div>

		<div v-if="store.gameflow.phase === rf.PHASE_GAME_OVER" class="gameOverBox">
			<h2>{{ $t("action.gameOver") }}</h2>
			<div class="scoreBreakdown">
				<section v-for="row in rankedPlayers" :key="row.index" :class="{ winner: row.rank === 0 }">
					<h3>{{ view.placeLabel(row.rank + 1) }} · {{ row.player.displayName === rf.BOT_NAME ? row.player.name : row.player.displayName }}</h3>
					<dl>
						<dt>{{ $t("results.built") }}</dt><dd>{{ row.built }}</dd>
						<dt>{{ $t("results.sold") }}</dt><dd>{{ row.sold }}</dd>
						<template v-if="hasOtherPoints"><dt>{{ $t("results.other") }}</dt><dd>{{ row.other }}</dd></template>
						<dt>{{ $t("results.bid") }}</dt><dd>−{{ row.player.auctionBid || 0 }}</dd>
						<dt><b>{{ $t("results.total") }}</b></dt><dd><b>{{ rules.finalScore(row.player) }}</b></dd>
					</dl>
				</section>
			</div>
			<div v-if="bgStatsUrl" id="bgStatsDiv">
				<a :href="bgStatsUrl" target="_blank" rel="noopener">{{ $t("action.bgStats") }}</a>
				<br />
				<button type="button" class="actionsLineButton" @click="copyBgStatsLink">{{ bgStatsCopied ? $t("action.bgStatsCopied") : $t("action.bgStatsCopy") }}</button>
				<button type="button" class="actionsLineButton" @click="showBgStatsQr = !showBgStatsQr">{{ $t("action.bgStatsQr") }}</button>
				<br />
				<a href="/profile/#bgStatsEnabled">{{ $t("action.bgStatsSettings") }}</a>
				<div v-if="showBgStatsQr" class="bgStatsQr" role="img" :aria-label="$t('action.bgStats')" v-html="bgStatsQrSvg"></div>
			</div>
		</div>

		<div v-else-if="resignPending" class="resignConfirmation">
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
			<div v-if="store.gameflow.phase === rf.PHASE_SETUP" class="waitBox">
				<p v-if="store.gameflow.setup.auction && !store.gameflow.setup.auctionResolved">{{ $t("action.auctionInProgress") }}</p>
				<p v-else-if="store.gameflow.setup.stage === rf.TURN_SETUP_POSITION">{{ $t("auction.choosePosition") }}</p>
				<p v-else-if="store.gameflow.setup.stage === rf.TURN_SETUP_GEAR">{{ $t("action.placingGear") }}</p>
				<p v-else>{{ $t("map.chooseStart") }}</p>
			</div>

			<template v-else-if="isMyTurn">
				<template v-if="store.gameflow.turnType === rf.TURN_CHOOSE">
					<div class="buttonGrid">
						<button v-for="c in 3" :key="c" class="actionsLineButton energyButton" :style="{ backgroundColor: rf.ENERGY_HEX[c - 1], color: '#fff' }" @click="collect(c - 1)">
							{{ $t("energy.collect", { colour: view.energyLabel(c - 1) }) }}<br />
							<small>{{ gainText(c - 1) }}</small>
						</button>
					</div>
					<button class="actionsLineButton bigAction" @click="takeAction">{{ $t("action.takeAction") }}</button>

					<div class="subSection collectQueue">
						<b>{{ $t("collectQueue.title") }}</b>
						<div class="smallNote">{{ $t("collectQueue.hint") }}</div>
						<div class="buttonGrid">
							<button v-for="c in 3" :key="c" class="actionsLineButton queueAddButton" :style="{ borderColor: rf.ENERGY_HEX[c - 1] }" @click="addQueued(c - 1)">+ {{ view.energyLabel(c - 1) }}</button>
						</div>
						<div v-if="myQueue.length" class="queueList">
							<span v-for="(colour, index) in myQueue" :key="index" class="queueChip" :style="{ backgroundColor: rf.ENERGY_HEX[colour] }" :title="$t('collectQueue.chipTitle', { number: index + 1, colour: view.energyLabel(colour) })">
								{{ energyShort(colour) }}
								<button type="button" class="queueDrop" :aria-label="$t('collectQueue.remove', { colour: view.energyLabel(colour) })" @click="dropQueued(index)">×</button>
							</span>
							<button class="actionsLineButton queueClearButton" @click="controller.clearCollectQueue">{{ $t("collectQueue.clear") }}</button>
						</div>
					</div>
				</template>

				<template v-else-if="store.gameflow.turnType === rf.TURN_ACTION">
					<p v-if="store.gameflow.pendingExplore" class="hint">{{ $t("map.chooseExplore") }}</p>
					<template v-else>
						<div class="undoRow">
							<button type="button" class="actionsLineButton undoButton" :disabled="!canUndo" :title="$t('undo.undoHint')" @click="controller.undoActionStep">↶ {{ $t("undo.undo") }}</button>
							<button type="button" class="actionsLineButton undoButton" :disabled="!canRedo" :title="$t('undo.redoHint')" @click="controller.redoActionStep">↷ {{ $t("undo.redo") }}</button>
							<button type="button" class="actionsLineButton undoButton" :disabled="!canReset" :title="$t('undo.restartHint')" @click="controller.resetActionTurn">{{ $t("undo.restart") }}</button>
							<span class="smallNote">{{ $t("undo.steps", { count: stepsTaken }) }}</span>
						</div>
						<div class="buttonGrid">
							<button class="actionsLineButton" v-if="store.gameflow.freeHighwaysLeft > 0" @click="openHighways(false)">{{ $t("action.placeFreeHighway", { count: store.gameflow.freeHighwaysLeft }) }}</button>
							<button class="actionsLineButton" :disabled="yellowAvailable <= 0" @click="openHighways(true)">{{ $t("action.buildHighway") }}</button>
							<button class="actionsLineButton" :disabled="store.gameflow.movement.remaining > 0 ? false : redAvailable <= 0" @click="openMove">{{ $t("action.move") }}</button>
							<button class="actionsLineButton" @click="openBuild">{{ $t("action.build") }}</button>
							<button class="actionsLineButton" @click="openTrade">{{ $t("action.trade") }}</button>
							<button class="actionsLineButton" @click="openPathways">{{ $t("action.pathways") }}</button>
							<button class="actionsLineButton endTurnButton" @click="controller.endActionTurn">{{ $t("action.endTurn") }}</button>
						</div>
					</template>

					<div v-if="store.context.action === rf.ACT_PLACE_HIGHWAYS" class="subPanel">
						<b>{{ $t("action.placeHighway") }}</b> {{ $t("action.placeHighwayHint") }}
						<button class="actionsLineButton" @click="store.context.action = rf.ACT_NONE">{{ $t("action.finishPlacing") }}</button>
					</div>

					<div v-if="store.context.action === rf.ACT_MOVE" class="subPanel">
						<b>{{ $t("action.moving") }}</b> {{ $t("action.movingHint", { steps: store.gameflow.movement.remaining }) }}
						<button class="actionsLineButton" @click="stopMove">{{ $t("action.stopMoving") }}</button>
					</div>

					<div v-if="store.context.action === rf.ACT_BUILD" class="subPanel">
						<div v-if="!planet" class="hint">{{ $t("action.mustBeOnPlanetToBuild") }}</div>
						<template v-else>
							<div class="planetHeader">{{ planet.name }}</div>
							<div class="subSection">
								<b>{{ $t("action.factorySlot") }}</b>
								<button type="button" class="referenceLink" @click="store.viewSettings.showInfo = true">{{ $t("action.openReference") }}</button>
								<div v-if="planetState.factory" class="smallNote">{{ $t("action.factoryLine", { factory: rf.factoryName(planetState.factory.typeId) }) }}</div>
								<div v-else class="factoryList">
									<div v-for="factory in buildableFactories" :key="factory.id" class="factoryOption">
										<div class="factoryText">
											<span class="recipe" :title="rf.factoryName(factory.id)">
												<img v-for="(good, index) in factory.input" :key="index" :src="funcs.goodImage(good)" :alt="rf.goodName(good)" :title="rf.goodName(good)" />
												<span>→</span>
												<img :src="funcs.goodImage(factory.output)" :alt="rf.goodName(factory.output)" :title="rf.goodName(factory.output)" />
												<span>{{ factory.points }} {{ $t("common.vp") }} · ×{{ factory.count }}</span>
											</span>
											<span class="recipeNames">{{ rf.factoryName(factory.id) }}</span>
										</div>
										<button class="actionsLineButton" :disabled="!factory.affordable" @click="controller.buildFactory(factory.id)">{{ $t("action.build") }}</button>
									</div>
									<div v-if="buildableFactories.length === 0" class="smallNote">{{ $t("action.noFactories") }}</div>
								</div>
							</div>
							<div class="subSection">
								<b>{{ $t("action.siteSlot") }}</b>
								<div v-if="!site" class="smallNote">{{ $t("action.emptyExploreFirst") }}</div>
								<div v-else-if="site.built" class="smallNote">{{ $t("action.alreadyBuilt", { kind: site.kind === "spaceyard" ? $t("action.spaceyard") : $t("action.consumerSite") }) }}</div>
								<div v-else>
									<div v-if="siteCost.random">{{ $t("action.buildSiteLine", { kind: $t("action.spaceyard"), good: rf.goodName(siteCost.printed) }) }}</div>
									<div v-else>
										<div>{{ $t("action.buildConsumerLine", { good: rf.goodName(siteCost.printed) }) }}</div>
										<div class="smallNote">{{ $t("action.consumerThenSells", { good: rf.goodName(siteCost.printed), points: consumerTile ? consumerTile.points : 0 }) }}</div>
									</div>
									<select v-if="siteCost.random" v-model.number="randomGood">
										<option :value="-1">{{ $t("common.chooseSecondGood") }}</option>
										<option v-for="g in goodChoices" :key="g.id" :value="g.id" :disabled="g.id === siteCost.printed">{{ $t("common.goodCount", { good: rf.goodName(g.id), count: g.count }) }}</option>
									</select>
									<div v-if="site.kind === 'spaceyard'" class="smallNote">{{ $t("action.spaceyardReward", { gear: rf.gearName(spaceyardType.gear) }) }}</div>
									<select v-if="siteGearSlotNeeded" v-model.number="siteGearSlot">
										<option :value="-1">{{ $t("common.chooseSlot") }}</option>
										<option v-for="entry in validGearSlots" :key="entry.index" :value="entry.index">{{ $t("action.slotOption", { number: entry.index + 1, gear: me.gear[entry.index] ? view.gearLabel(me.gear[entry.index]) : $t("action.emptySlotSpeed", { number: entry.slot.number }) }) }}</option>
									</select>
									<button class="actionsLineButton" :disabled="yellowAvailable <= 0 || (siteGearSlotNeeded && siteGearSlot < 0 && firstEmptyGearSlot < 0)" @click="buildSiteNow">{{ $t("action.buildSite") }}</button>
								</div>
							</div>
							<div class="subSection">
								<b>{{ $t("action.privileges") }}</b>
								<label v-if="me.privileges <= 0" class="reuseChoice">
									{{ $t("action.reusePrivilege") }}
									<select v-model="privilegeSource"><option :value="null">{{ $t("action.choosePrivilege") }}</option><option v-for="source in ownedPrivileges" :key="source.planetId + source.kind" :value="source">{{ rf.PLANETS[source.planetId].name }} · {{ source.kind === 'mine' ? $t('action.mine') : source.kind === 'factory' ? $t('action.factory') : $t('common.site') }}</option></select>
								</label>
								<div class="buttonGrid">
									<button class="actionsLineButton" :disabled="!canClaim('mine')" @click="claim('mine')">{{ $t("action.claimMine") }}</button>
									<button class="actionsLineButton" :disabled="!canClaim('site')" @click="claim('site')">{{ $t("action.claimSite") }}</button>
									<button class="actionsLineButton" :disabled="!canClaim('factory')" @click="claim('factory')">{{ $t("action.claimFactory") }}</button>
								</div>
							</div>
						</template>
					</div>

					<div v-if="store.context.action === rf.ACT_TRADE" class="subPanel">
						<div v-if="!planet" class="hint">{{ $t("action.mustBeOnPlanetToTrade") }}</div>
						<template v-else>
							<div class="planetHeader">{{ planet.name }} — {{ currentPlanetShips.map((p) => p.displayName).join(", ") }}</div>
							<div class="subSection">
								<b>{{ $t("action.mine") }}</b>
								<div>{{ $t("action.produces", { good: rf.goodName(planetState.mine) }) }}</div>
								<button class="actionsLineButton" :disabled="blueAvailable <= 0 && !freeTradeHere('mine')" @click="controller.tradeMine">{{ $t("action.takeGood", { good: rf.goodName(planetState.mine) }) }}</button>
							</div>
							<div v-if="site && !site.built" class="subSection">
								<div class="smallNote">{{ $t("action.siteNotBuilt", { kind: site.kind === "spaceyard" ? $t("action.spaceyard") : $t("action.consumerSite") }) }}</div>
								<div class="smallNote">{{ siteCost && siteCost.random ? $t("action.buildSiteLine", { kind: $t("action.spaceyard"), good: rf.goodName(siteCost.printed) }) : $t("action.buildConsumerLine", { good: rf.goodName(siteCost.printed) }) }}</div>
								<button class="actionsLineButton" @click="openBuild">{{ $t("action.buildSite") }}</button>
							</div>
							<div v-if="!factoryRecipe && !planet.start" class="subSection">
								<div class="smallNote">{{ $t("action.noFactoryHere") }}</div>
							</div>
							<div v-if="factoryRecipe" class="subSection">
								<b>{{ $t("action.factory") }}</b>
								<div>{{ rf.factoryName(factoryRecipe.id) }}</div>
								<button class="actionsLineButton" :disabled="blueAvailable <= 0 && !freeTradeHere('factory')" @click="controller.tradeFactory">{{ $t("action.produceGood", { good: rf.goodName(factoryRecipe.output) }) }}</button>
							</div>
							<div v-if="site && site.built && site.kind === 'consumer'" class="subSection">
								<b>{{ $t("action.consumer") }}</b>
								<div>{{ $t("action.wants", { good: rf.goodName(consumerTile.good), points: consumerTile.points }) }}</div>
								<button class="actionsLineButton" :disabled="blueAvailable <= 0 && !freeTradeHere('site')" @click="controller.tradeConsumer">{{ $t("action.sellGood", { good: rf.goodName(consumerTile.good) }) }}</button>
							</div>
							<div v-if="site && site.built && site.kind === 'spaceyard'" class="subSection">
								<b>{{ $t("action.spaceyardSection") }}</b>
								<div>{{ $t("action.buildsGear", { gear: rf.gearName(spaceyardType.gear), good: rf.goodName(spaceyardType.cost[0]) }) }}</div>
								<select v-model.number="gearSlot">
									<option :value="-1">{{ $t("common.chooseSlot") }}</option>
									<option v-for="entry in validGearSlots" :key="entry.index" :value="entry.index">{{ $t("action.slotOption", { number: entry.index + 1, gear: me.gear[entry.index] ? view.gearLabel(me.gear[entry.index]) : $t("action.emptySlotSpeed", { number: entry.slot.number }) }) }}</option>
								</select>
								<select v-model.number="gearRandomGood">
									<option :value="-1">{{ $t("common.chooseSecondGood") }}</option>
									<option v-for="g in goodChoices" :key="g.id" :value="g.id" :disabled="g.id === spaceyardType.cost[0]">{{ $t("common.goodCount", { good: rf.goodName(g.id), count: g.count }) }}</option>
								</select>
								<button class="actionsLineButton" :disabled="gearSlot < 0 || (blueAvailable <= 0 && !freeTradeHere('site'))" @click="buyGearNow">{{ $t("action.buyGear") }}</button>
							</div>
							<div class="subSection">
								<b>{{ $t("action.tradeWithPlayers") }}</b>
								<div v-if="otherPlayersHere.length === 0" class="smallNote">{{ $t("action.noOtherPlayer") }}</div>
								<div v-else>
									<select v-model.number="store.context.selectedTradePlayer">
										<option :value="-1">{{ $t("common.choosePlayer") }}</option>
										<option v-for="entry in otherPlayersHere" :key="entry.idx" :value="entry.idx">{{ entry.p.displayName }}</option>
									</select>
									<button class="actionsLineButton" :disabled="store.context.selectedTradePlayer < 0" @click="openTradeModal">{{ $t("action.proposeTrade") }}</button>
								</div>
							</div>
						</template>
					</div>

					<div v-if="store.context.action === rf.ACT_PATHWAY" class="subPanel">
						<div v-if="me.pathways.placed" class="smallNote">{{ $t("action.pathwaysAlready") }}</div>
						<template v-else>
							<div>{{ $t("map.choosePathways") }}</div>
							<div class="pathwaySelection">
								<span>{{ $t("action.entrancePlanet") }}: {{ store.context.selectedPathwayIn >= 0 ? rf.PLANETS[store.context.selectedPathwayIn].name : "…" }}</span>
								<span>→ {{ $t("action.exitPlanet") }}: {{ store.context.selectedPathwayOut >= 0 ? rf.PLANETS[store.context.selectedPathwayOut].name : "…" }}</span>
								<button class="actionsLineButton" @click="store.context.selectedPathwayIn = -1; store.context.selectedPathwayOut = -1">{{ $t("common.clear") }}</button>
							</div>
							<button class="actionsLineButton" :disabled="!canPlacePathways" @click="placePathwaysNow">{{ $t("action.placePathways") }}</button>
						</template>
					</div>

					<div class="subSection offers" v-if="openOffers.length || outgoingTrades.length">
						<b>{{ $t("action.tradeOffers") }}</b>
						<div v-for="trade in openOffers" :key="trade.id" class="tradeOffer">
							<div>{{ $t("action.offerLine", { player: store.players[trade.from].displayName, give: funcs.formatGoods(trade.give), receive: funcs.formatGoods(trade.receive) }) }}</div>
							<button class="actionsLineButton" @click="respond(trade.id, true)">{{ $t("common.accept") }}</button>
							<button class="actionsLineButton" @click="respond(trade.id, false)">{{ $t("common.decline") }}</button>
						</div>
						<div v-for="trade in outgoingTrades" :key="trade.id" class="tradeOffer out">
							{{ $t("action.waitingOffer", { player: store.players[trade.to].displayName, give: funcs.formatGoods(trade.give), receive: funcs.formatGoods(trade.receive) }) }}
						</div>
					</div>
				</template>
			</template>

			<template v-else>
				<div class="waitBox">
					<p>{{ $t("action.waitingFor", { player: current ? current.displayName : $t("action.otherPlayers") }) }}</p>
					<div v-if="hasIncoming" class="subSection offers">
						<b>{{ $t("action.tradeOffersForYou") }}</b>
						<div v-for="trade in openOffers" :key="trade.id" class="tradeOffer">
							<div>{{ $t("action.offerLine", { player: store.players[trade.from].displayName, give: funcs.formatGoods(trade.give), receive: funcs.formatGoods(trade.receive) }) }}</div>
							<button class="actionsLineButton" @click="respond(trade.id, true)">{{ $t("common.accept") }}</button>
							<button class="actionsLineButton" @click="respond(trade.id, false)">{{ $t("common.decline") }}</button>
						</div>
					</div>
					<button v-if="personal.pov >= 0 && personal.kickoutRequired > 0 && current && current.displayName !== rf.BOT_NAME && store.gameflow.phase !== rf.PHASE_GAME_OVER" class="actionsLineButton" @click="skipMissing">{{ $t("action.skipTimedOut") }}</button>
					<button v-if="personal.pov >= 0 && personal.kickoutRequired > 0 && current && current.displayName !== rf.BOT_NAME && store.gameflow.phase !== rf.PHASE_GAME_OVER" class="actionsLineButton" @click="IO.kickout()">{{ $t("action.voteKickout", { player: current ? current.displayName : $t("action.playerFallback") }) }}</button>
				</div>
			</template>
			<button v-if="personal.canResign()" class="actionsLineButton resignButton" @click="resignPending = true">{{ $t("topMenu.resign") }}</button>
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
	font-size: 12px;
	flex: 0 0 auto;
	display: flex;
	flex-wrap: wrap;
	align-content: flex-start;
	gap: 6px 18px;
}
.hint { color: #444; font-size: 12px; }
.buttonGrid { display: flex; flex-wrap: wrap; gap: 3px; }
.energyButton { min-width: 84px; padding: 4px; font-size: 12px; }
.energyButton small { font-size: 10px; font-weight: normal; }
.bigAction { margin-top: 0; font-size: 14px; }
.endTurnButton { border-color: #a33; color: #800; }
.subPanel {
	width: 100%;
	box-sizing: border-box;
	border: 1px solid #b49a54;
	border-radius: 4px;
	padding: 4px 6px;
	background: #fffbe8;
}
#actionPanel .actionsLineButton { margin: 2px; padding: 4px 8px; }
.planetHeader { font-weight: bold; font-size: 14px; margin-bottom: 4px; }
.subSection { border-top: 1px solid #d8c58f; padding-top: 4px; margin-top: 4px; }
/* Cap the offers list so a pile of trade offers scrolls instead of growing the panel and shifting the board. */
.subSection.offers { max-height: 40vh; overflow-y: auto; }
.smallNote { color: #666; font-size: 11px; }
.recipe { display: flex; align-items: center; gap: 2px; flex-wrap: wrap; }
.recipe img { width: 26px; height: 26px; object-fit: contain; }
.recipeNames { display: block; font-size: 10px; color: #444; line-height: 1.2; margin-top: 1px; }
.factoryList { display: flex; flex-direction: column; gap: 3px; }
.factoryOption { display: grid; grid-template-columns: 1fr auto; align-items: center; gap: 4px; font-size: 11px; }
.factoryOption .actionsLineButton { margin: 0; padding: 2px 5px; font-size: 11px; }
.referenceLink { border: 0; background: transparent; color: #1c4f8b; text-decoration: underline; cursor: pointer; font-size: 10px; padding: 0 0 0 4px; }
.undoRow { display: flex; align-items: center; flex-wrap: wrap; gap: 4px; margin-bottom: 4px; padding-bottom: 4px; border-bottom: 1px dashed #9fb4cc; }
#actionPanel .undoButton { margin: 0; padding: 2px 6px; font-size: 11px; border-color: #3d5a80; }
.collectQueue { width: 100%; }
.collectQueue .queueAddButton { margin: 2px 2px 0 0; padding: 2px 6px; font-size: 11px; background: #fff; border-width: 2px; }
.queueList { display: flex; flex-wrap: wrap; align-items: center; gap: 3px; margin-top: 4px; }
.queueChip { display: inline-flex; align-items: center; gap: 1px; color: #fff; font-weight: bold; font-size: 11px; border-radius: 10px; padding: 1px 2px 1px 6px; border: 1px solid #222; }
.queueDrop { border: 0; background: transparent; color: #fff; cursor: pointer; font-size: 12px; line-height: 1; padding: 0 3px; }
#actionPanel .queueClearButton { margin: 0; padding: 1px 5px; font-size: 10px; border-color: #a33; color: #800; }
.pathwaySelection { display: flex; flex-direction: column; gap: 4px; }
select { max-width: 100%; font-size: 11px; margin: 2px; }
.tradeOffer { border: 1px solid #c9b06a; border-radius: 3px; padding: 3px; margin-top: 3px; background: #fff; }
.tradeOffer.out { background: #eef3ff; color: #445; }
.waitBox { text-align: left; margin-top: 0; }
.gameOverBox { text-align: left; width: 100%; }
.scoreBreakdown { font-size: 13px; }
.scoreBreakdown section { padding: 6px; border-bottom: 1px solid #bbb; }
.scoreBreakdown h3 { margin: 0 0 4px; font-size: 14px; overflow-wrap: anywhere; }
.scoreBreakdown dl { display: grid; grid-template-columns: 1fr auto; gap: 2px 8px; margin: 0; }
.scoreBreakdown dd { margin: 0; text-align: right; }
.scoreBreakdown .winner { background: #e0f6dc; }
.resignConfirmation { width: 100%; font-size: 15px; text-align: center; }
.resignConfirmation p { margin: 8px 0; }
.resignConfirmation img { display: block; max-width: 180px; margin: 8px auto; }
.reuseChoice { display: flex; flex-direction: column; font-size: 12px; margin: 4px 0; }
.resignButton { border-color: #a33; }
.finalGroup { margin: 4px 0; }
.finalPlayer { margin-left: 6px; }
#bgStatsDiv { font-size: 16px; margin-top: 10px; }
:deep(.bgStatsQr svg) { display: block; width: 100%; max-width: 564px; height: auto; margin: 8px auto; border: 1px solid black; }
</style>
