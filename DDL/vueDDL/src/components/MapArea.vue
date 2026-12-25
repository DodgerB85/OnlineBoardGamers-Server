<script setup>
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from "vue"
import * as rf from "../js/DDLreference.js"
import * as map from "../js/DDLmap.js"
import * as rules from "../js/DDLrules.js"
import * as controller from "../js/DDLcontroller.js"
import * as view from "../js/DDLview.js"
import * as funcs from "../js/DDLfuncs.js"
import { useModelStore } from "../stores/DDLstore.js"
import { usePersonalStore } from "../stores/DDLpersonal.js"
import { useI18n } from "vue-i18n"

const { t } = useI18n()
const store = useModelStore()
const personal = usePersonalStore()

const boardStyle = computed(() => ({ backgroundImage: `url(${view.boardImage()})` }))

// The board art and every overlay are laid out for a 1060px wide board; the
// whole thing is scaled to the column width (zoom 100) and then by the user.
const BOARD_CSS_WIDTH = 1060
const BOARD_CSS_HEIGHT = 706
const MIN_ZOOM = 40
const MAX_ZOOM = 220
const wrapEl = ref(null)
const colWidth = ref(BOARD_CSS_WIDTH)
const wrapMaxHeight = ref(600)
// Zoom lives in the store so the top-menu buttons can drive it.
const zoomPct = computed(() => store.viewSettings.zoomPct)
let fitting = false
let resizeObserver = null

const fitScale = computed(() => colWidth.value / BOARD_CSS_WIDTH)
const scale = computed(() => Math.min(3, (fitScale.value * zoomPct.value) / 100))
const boardWidth = computed(() => BOARD_CSS_WIDTH * scale.value)
const boardHeight = computed(() => BOARD_CSS_HEIGHT * scale.value)

function measure() {
	if (!wrapEl.value) return
	const width = wrapEl.value.getBoundingClientRect().width
	if (width > 0) colWidth.value = width
	// Keep the map viewport inside the window so zooming never grows the page.
	const top = wrapEl.value.getBoundingClientRect().top + window.scrollY
	wrapMaxHeight.value = Math.max(240, window.innerHeight - top - 12)
}

function centerScroll() {
	const el = wrapEl.value
	if (!el) return
	el.scrollLeft = (el.scrollWidth - el.clientWidth) / 2
	el.scrollTop = (el.scrollHeight - el.clientHeight) / 2
}

function fitToScreen() {
	measure()
	fitting = true
	const target = Math.min(fitScale.value, wrapMaxHeight.value / BOARD_CSS_HEIGHT)
	const pct = Math.floor((target / fitScale.value) * 100)
	store.viewSettings.zoomPct = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, pct))
	window.scrollTo({ top: 0, behavior: "auto" })
	nextTick(() => {
		if (wrapEl.value) {
			wrapEl.value.scrollLeft = 0
			wrapEl.value.scrollTop = 0
		}
		fitting = false
	})
}

watch(() => store.viewSettings.zoomFitToken, fitToScreen)
watch(zoomPct, () => {
	if (fitting) return
	nextTick(centerScroll)
})

function onResize() {
	measure()
}

onMounted(() => {
	measure()
	fitToScreen()
	resizeObserver = new ResizeObserver(measure)
	resizeObserver.observe(wrapEl.value)
	window.addEventListener("resize", onResize)
})
onUnmounted(() => {
	resizeObserver.disconnect()
	window.removeEventListener("resize", onResize)
})

function pct(pos) {
	return { left: (pos[0] / rf.BOARD_WIDTH) * 100 + "%", top: (pos[1] / rf.BOARD_HEIGHT) * 100 + "%" }
}

const planetItems = computed(() =>
	rf.PLANETS.map((planet) => {
		const state = rules.planetState(store, planet.id)
		const ships = store.players.map((p, i) => ({ p, i })).filter((entry) => entry.p.ship.node === "P" + planet.id)
		return {
			planet,
			state,
			ships,
			style: pct([planet.x, planet.y]),
			panelStyle: pct(rf.PLANET_PANELS[planet.id]),
			mine: state ? state.mine : null,
			site: state ? state.site : null,
			factory: state ? state.factory : null,
			pathways: state ? state.pathways : [],
		}
	})
)

const consumerCards = computed(() => {
	const cards = []
	for (let col = 0; col < store.board.consumerSlots.length; col++) {
		const slots = store.board.consumerSlots[col]
		let topFound = false
		for (let row = 0; row < slots.length; row++) {
			const tileId = slots[row]
			const pos = rf.CONSUMER_SLOT_POSITIONS[col][row]
			cards.push({
				col,
				row,
				tileId,
				style: pct(pos),
				top: !topFound && tileId !== null,
				value: rf.CONSUMER_COLUMNS[col][row],
			})
			if (tileId !== null) topFound = true
		}
	}
	return cards
})

const activePlayerIndex = computed(() => (personal.trainingGame ? store.gameflow.turnOrder[0] : personal.pov))
const activePlayer = computed(() => (activePlayerIndex.value >= 0 ? store.players[activePlayerIndex.value] : null))

const canAct = computed(() => personal.canPlay() && activePlayerIndex.value === store.gameflow.turnOrder[0])
const choosingStart = computed(() => canAct.value && store.gameflow.phase === rf.PHASE_SETUP && store.gameflow.setup.stage === rf.TURN_SETUP_PLANET)
const choosingExplore = computed(() => canAct.value && !!store.gameflow.pendingExplore && store.gameflow.pendingExplore.player === activePlayerIndex.value)
const choosingPathways = computed(() => canAct.value && store.gameflow.phase === rf.PHASE_MAIN && store.gameflow.turnType === rf.TURN_ACTION && store.context.action === rf.ACT_PATHWAY && !store.gameflow.pendingExplore && !!activePlayer.value && !activePlayer.value.pathways.placed)

const actionTurn = computed(() => canAct.value && store.gameflow.phase === rf.PHASE_MAIN && store.gameflow.turnType === rf.TURN_ACTION && !choosingExplore.value)
const yellowAvailable = computed(() => (activePlayer.value ? activePlayer.value.energy[rf.YELLOW_ENERGY] + activePlayer.value.virtual[rf.YELLOW_ENERGY] : 0))
const redAvailable = computed(() => (activePlayer.value ? activePlayer.value.energy[rf.RED_ENERGY] + activePlayer.value.virtual[rf.RED_ENERGY] : 0))

const freeHighwaysAuto = computed(() => actionTurn.value && store.gameflow.freeHighwaysLeft > 0 && !store.context.freeHighwaysFinished && [rf.ACT_NONE, rf.ACT_PLACE_HIGHWAYS].includes(store.context.action))
const highwayMode = computed(() => actionTurn.value && (store.context.action === rf.ACT_PLACE_HIGHWAYS || freeHighwaysAuto.value))
const placingFreeHighways = computed(() => highwayMode.value && !store.context.highwayCostsEnergy)

const highwayRoadTargets = computed(() => {
	if (!highwayMode.value) return new Set()
	if (!placingFreeHighways.value && yellowAvailable.value <= 0) return new Set()
	return new Set(map.ROAD_NODES.filter((id) => store.board.highways[id] === undefined && map.shipsOnNode(store, id).length === 0))
})

const movementSteps = computed(() => {
	if (!actionTurn.value || highwayMode.value || choosingPathways.value || !activePlayer.value) return 0
	const remaining = store.gameflow.movement?.remaining || 0
	if (remaining > 0) return remaining
	if (redAvailable.value <= 0) return 0
	return rules.shipSpeed(activePlayer.value)
})

const movementTargets = computed(() => {
	if (!movementSteps.value || !activePlayer.value?.ship?.node) return new Set()
	const node = activePlayer.value.ship.node
	return new Set(map.reachableNodes(store, activePlayerIndex.value, node, movementSteps.value).filter((id) => id !== node))
})

const roadTargets = computed(() => Array.from(new Set([...highwayRoadTargets.value, ...Array.from(movementTargets.value).filter((id) => map.isRoadNode(id))])))

const highlightedPlanets = computed(() => {
	const ids = new Set()
	if (choosingStart.value) {
		for (const p of rf.PLANETS) if (p.start && !store.players.some((player) => player.ship.node === "P" + p.id)) ids.add(p.id)
		return ids
	}
	if (choosingPathways.value) {
		for (const item of planetItems.value) if (item.pathways.length === 0 && item.planet.id !== store.context.selectedPathwayIn) ids.add(item.planet.id)
		return ids
	}
	if (!highwayMode.value && !choosingPathways.value) {
		for (const node of movementTargets.value) {
			const planet = rf.planetByNode(node)
			if (planet) ids.add(planet.id)
		}
	}
	return ids
})

function selectPathway(planetId) {
	if (!highlightedPlanets.value.has(planetId)) return
	if (store.context.selectedPathwayIn < 0) store.context.selectedPathwayIn = planetId
	else store.context.selectedPathwayOut = planetId
}

const highwayItems = computed(() =>
	Object.entries(store.board.highways).map(([node, owner]) => ({
		node,
		owner,
		style: pct(map.nodePosition(node)),
		colour: personal.getCorrectedColourHex(store.players[owner].colour),
	}))
)

function displayName(player) {
	return player.displayName === rf.BOT_NAME ? player.name : player.displayName
}

const shipItems = computed(() => {
	const items = []
	for (let i = 0; i < store.players.length; i++) {
		const player = store.players[i]
		if (!player.ship.node) continue
		const pos = map.nodePosition(player.ship.node)
		const onPlanet = map.shipsOnNode(store, player.ship.node)
		const offsetIndex = onPlanet.indexOf(i)
		const angle = (Math.PI * 2 * offsetIndex) / onPlanet.length
		const offset = onPlanet.length > 1 ? 16 : 0
		const canTrade =
			actionTurn.value &&
			!highwayMode.value &&
			!choosingPathways.value &&
			activePlayerIndex.value !== i &&
			!!activePlayer.value &&
			activePlayer.value.ship.node === player.ship.node &&
			!!rf.planetByNode(player.ship.node) &&
			!player.missing
		items.push({
			i,
			player,
			style: pct([pos[0] + Math.cos(angle) * offset, pos[1] + Math.sin(angle) * offset]),
			colour: personal.getCorrectedColourHex(player.colour),
			current: store.gameflow.turnOrder[0] === i,
			canTrade,
		})
	}
	return items
})

const turnCubeItems = computed(() =>
	store.board.turnCubes.map((cube) => {
		const turn = cube.turn
		const row = Math.floor((turn - 1) / 8)
		const col = (turn - 1) % 8
		return {
			...cube,
			style: pct([96 + col * 42, 1018 + row * 34]),
			colour: personal.getCorrectedColourHex(store.players[cube.player] ? store.players[cube.player].colour : 0),
		}
	})
)

const pathwayItems = computed(() => {
	const items = []
	for (const planet of rf.PLANETS) {
		const state = rules.planetState(store, planet.id)
		if (!state) continue
		for (const pathway of state.pathways) {
			items.push({
				planetId: planet.id,
				owner: pathway.owner,
				dir: pathway.dir,
				style: pct([planet.x + (pathway.dir === "in" ? -38 : 38), planet.y - 28]),
				colour: personal.getCorrectedColourHex(store.players[pathway.owner].colour),
			})
		}
	}
	return items
})

function onPlanetClick(planet) {
	if (choosingStart.value && highlightedPlanets.value.has(planet.id)) {
		controller.submitStartingPlanet(planet.id)
		return
	}
	if (choosingPathways.value && highlightedPlanets.value.has(planet.id)) {
		selectPathway(planet.id)
		return
	}
	if (movementTargets.value.has("P" + planet.id)) {
		controller.moveToTarget("P" + planet.id)
	}
}

function canPlanetAct(planetId) {
	return (
		actionTurn.value &&
		!highwayMode.value &&
		!choosingPathways.value &&
		!!activePlayer.value &&
		activePlayer.value.ship.node === "P" + planetId &&
		store.board.planets.some((p) => p.id === planetId)
	)
}

function canUsePathwayHere(planetId) {
	return actionTurn.value && !!activePlayer.value && activePlayer.value.ship.node === "P" + planetId
}

function openPanel(type, planetId) {
	store.context.selectedPlanet = planetId
	store.context.selectedBuildKind = type === "buildFactory" ? "factory" : type === "buildSite" ? "site" : "gear"
	store.context.panel = { type, planetId }
	store.context.action = type === "buildSite" || type === "buildFactory" ? rf.ACT_BUILD : rf.ACT_TRADE
	store.context.highwayCostsEnergy = false
}

function onMineClick(item) {
	if (!canPlanetAct(item.planet.id) || item.mine === null) return
	controller.tradeMine()
}

function onSiteClick(item) {
	if (!canPlanetAct(item.planet.id) || !item.site) return
	if (!item.site.built) {
		openPanel("buildSite", item.planet.id)
		return
	}
	if (item.site.kind === "consumer") {
		controller.tradeConsumer()
		return
	}
	openPanel("buyGear", item.planet.id)
}

function onFactoryClick(item) {
	if (!canPlanetAct(item.planet.id)) return
	if (item.factory) controller.tradeFactory()
	else if (!item.planet.start) openPanel("buildFactory", item.planet.id)
}

function onNodeClick(node) {
	if (highwayRoadTargets.value.has(node)) {
		controller.placeHighway(node, placingFreeHighways.value, store.context.reuseHighwayNode)
		return
	}
	if (movementTargets.value.has(node)) controller.moveToTarget(node)
}

function openShipTrade(ship) {
	if (!ship.canTrade) return
	controller.openTradeWith(ship.i)
}

function siteLabel(site) {
	if (!site) return ""
	if (site.kind === "consumer") {
		const tile = rf.CONSUMER_TILES.find((t) => t.id === site.tileId)
		if (!tile) return t("action.consumer")
		return site.built
			? t("map.siteValue", { good: rf.goodName(tile.good), points: tile.points })
			: t("map.siteBuildTo", { good: rf.goodName(tile.good), points: tile.buildPoints, sell: tile.points })
	}
	const type = rf.SPACEYARD_TYPES[site.tileId]
	if (!type) return t("action.spaceyard")
	return site.built
		? t("map.yardSellsGear", { gear: rf.gearName(type.gear), good: rf.goodName(type.cost[0]) })
		: t("map.yardBuildTo", { gear: rf.gearName(type.gear), good: rf.goodName(type.cost[0]) })
}

function consumerSiteValue(site) {
	if (!site || site.kind !== "consumer") return 0
	const tile = rf.CONSUMER_TILES.find((t) => t.id === site.tileId)
	if (!tile) return 0
	return site.built ? tile.points : tile.buildPoints
}
function siteVpText(site) {
	const value = consumerSiteValue(site)
	return value ? t("reference.pointsShort", { points: value }) : ""
}

const GEAR_SHORT = { navigator: "NAV", builder: "BLD", merchant: "MER", cargo: "CGO" }
const GEAR_COLOUR = { navigator: "#d33a3a", builder: "#e0b528", merchant: "#2f6fd0", cargo: "#333333" }

function spaceyardType(site) {
	return site && site.kind === "spaceyard" ? rf.SPACEYARD_TYPES[site.tileId] : null
}

function siteGood(site) {
	if (!site) return null
	if (site.kind === "consumer") {
		const tile = rf.CONSUMER_TILES.find((t) => t.id === site.tileId)
		return tile ? tile.good : null
	}
	return null
}

function factoryGood(factory) {
	if (!factory) return null
	const type = rf.FACTORIES_BY_ID[factory.typeId]
	return type ? type.output : null
}

function privilegeColour(owner) {
	return owner >= 0 ? personal.getCorrectedColourHex(store.players[owner].colour) : "transparent"
}

function planetTooltip(item) {
	const lines = [item.planet.name]
	if (item.mine !== null) lines.push(t("map.mineTitle", { good: rf.goodName(item.mine) }))
	if (item.factory) lines.push(t("action.factoryLine", { factory: rf.factoryName(item.factory.typeId) }))
	if (item.site) lines.push(siteLabel(item.site))
	if (item.ships.length > 0) lines.push(item.ships.map((entry) => displayName(entry.p)).join(", "))
	return lines.join("\n")
}
</script>

<template>
	<div class="boardWrap" ref="wrapEl" :style="{ maxHeight: wrapMaxHeight + 'px' }">
		<div class="boardScaler" :style="{ width: boardWidth + 'px', height: boardHeight + 'px' }">
		<div class="board" :style="[boardStyle, { transform: `scale(${scale})` }]">
			<template v-for="item in planetItems" :key="item.planet.id">
				<div
					class="planet"
					:class="{
						startPlanet: item.planet.start,
						highlighted: highlightedPlanets.has(item.planet.id),
						selected: store.context.selectedPlanet === item.planet.id,
						pathwaySelected: choosingPathways && [store.context.selectedPathwayIn, store.context.selectedPathwayOut].includes(item.planet.id),
						historyGlow: store.historyHelpers.planets.includes(item.planet.id),
					}"
					:style="item.style"
				>
					<button v-if="highlightedPlanets.has(item.planet.id)" type="button" class="planetDisc legal" :data-planet="item.planet.id" :class="{ start: item.planet.start, pathway: choosingPathways }" :title="planetTooltip(item)" :aria-label="item.planet.name" @click="onPlanetClick(item.planet)"></button>
					<span v-else class="planetDisc passive" :data-planet="item.planet.id" aria-hidden="true" :title="planetTooltip(item)"></span>
				</div>
				<div class="planetStatus" :class="{ historyGlow: store.historyHelpers.planets.includes(item.planet.id) }" :data-planet="item.planet.id" :style="item.panelStyle">
					<button v-if="item.mine !== null" type="button" class="mapTile mineTile" :class="{ tileTarget: canPlanetAct(item.planet.id) }" :disabled="!canPlanetAct(item.planet.id)" :title="$t('map.mineTitle', { good: rf.goodName(item.mine) })" :aria-label="$t('action.takeGood', { good: rf.goodName(item.mine) })" @click="onMineClick(item)">
						<img :src="funcs.goodImage(item.mine)" alt="" />
						<span v-if="item.state.privileges.mine >= 0" class="privDot" :style="{ backgroundColor: privilegeColour(item.state.privileges.mine) }" :title="$t('map.minePrivilege')"></span>
					</button>
					<button v-if="item.site" type="button" class="mapTile siteChip" :disabled="!canPlanetAct(item.planet.id)" :aria-label="siteLabel(item.site)" @click="onSiteClick(item)" :class="{ built: item.site.built, unbuilt: !item.site.built, tileTarget: canPlanetAct(item.planet.id) }" :title="siteLabel(item.site)">
						<img v-if="spaceyardType(item.site)" :src="funcs.goodImage(spaceyardType(item.site).cost[0])" :alt="rf.goodName(spaceyardType(item.site).cost[0])" />
						<img v-else-if="siteGood(item.site) !== null" :src="funcs.goodImage(siteGood(item.site))" :alt="rf.goodName(siteGood(item.site))" />
						<span v-if="spaceyardType(item.site)" class="gearBadge" :style="{ backgroundColor: GEAR_COLOUR[spaceyardType(item.site).gear] || '#333' }">
							<img :src="view.gearImage(spaceyardType(item.site).gear)" alt="" @error="$event.target.style.display = 'none'" />
							<span class="gearShort">{{ GEAR_SHORT[spaceyardType(item.site).gear] || "?" }}</span>
						</span>
						<span v-else-if="siteGood(item.site) === null" aria-hidden="true">⚙</span>
						<span v-if="consumerSiteValue(item.site)" class="siteVp">{{ siteVpText(item.site) }}</span>
						<span v-if="item.state.privileges.site >= 0" class="privDot" :style="{ backgroundColor: privilegeColour(item.state.privileges.site) }" :title="$t('map.sitePrivilege')"></span>
					</button>
					<button v-if="item.factory" type="button" class="mapTile factoryChip" :class="{ tileTarget: canPlanetAct(item.planet.id) }" :disabled="!canPlanetAct(item.planet.id)" :title="$t('action.produceGood', { good: rf.goodName(factoryGood(item.factory)) })" :aria-label="$t('action.produceGood', { good: rf.goodName(factoryGood(item.factory)) })" @click="onFactoryClick(item)">
						<img :src="funcs.goodImage(factoryGood(item.factory))" alt="" />
						<span v-if="item.state.privileges.factory >= 0" class="privDot" :style="{ backgroundColor: privilegeColour(item.state.privileges.factory) }" :title="$t('map.factoryPrivilege')"></span>
					</button>
					<button v-else-if="!item.planet.start && canPlanetAct(item.planet.id)" type="button" class="mapTile factoryChip emptyFactoryTile" :class="{ tileTarget: canPlanetAct(item.planet.id) }" :disabled="!canPlanetAct(item.planet.id)" :title="$t('action.factorySlot')" :aria-label="$t('action.factorySlot') + ' · ' + item.planet.name" @click="onFactoryClick(item)">
						<span class="emptyPlus" aria-hidden="true">+</span>
					</button>
				</div>
			</template>

			<div v-for="ship in shipItems" :key="ship.i" class="ship" :class="{ currentShip: ship.current, historyGlow: store.historyHelpers.ships.includes(ship.i) }" :style="ship.style">
				<button v-if="ship.canTrade" type="button" class="shipTarget legal" :aria-label="$t('action.tradeWithPlayers') + ' ' + displayName(ship.player)" :title="$t('action.tradeWithPlayers') + ' ' + displayName(ship.player)" @click="openShipTrade(ship)"></button>
				<span class="shipBody" :style="{ backgroundColor: ship.colour }" :title="displayName(ship.player)"></span>
			</div>

			<div v-for="hw in highwayItems" :key="hw.node" class="highwayCube" :class="{ historyGlow: store.historyHelpers.highways.includes(hw.node) }" :style="{ ...hw.style, '--cube-colour': hw.colour }" :title="$t('map.highwayOwned', { player: displayName(store.players[hw.owner]) })"></div>

			<div v-for="cube in turnCubeItems" :key="cube.turn" class="turnCube" :class="{ historyGlow: store.historyHelpers.turns.includes(cube.turn) }" :style="{ ...cube.style, backgroundColor: cube.colour }" :title="$t('map.turnCube', { turn: cube.turn })"></div>

			<button
				v-for="item in pathwayItems"
				:key="item.planetId + item.dir + item.owner"
				type="button"
				class="pathwayMarker legal"
				:class="[item.dir, { historyGlow: store.historyHelpers.pathways.includes(item.planetId + ':' + item.dir + ':' + item.owner) }]"
				:disabled="item.dir !== 'in' || !canUsePathwayHere(item.planetId)"
				:title="item.dir === 'in' ? $t('action.usePathway') : $t('action.exitPlanet')"
				:aria-label="item.dir === 'in' ? $t('action.usePathway') : $t('action.exitPlanet')"
				:style="{ ...item.style, borderColor: item.colour, color: item.colour }"
				@click="controller.usePathway"
			>
				<img :src="view.pathwayImage(item.dir)" alt="" @error="$event.target.style.display = 'none'" />
				<span class="pathwayFallback" aria-hidden="true">{{ item.dir === "in" ? "↘" : "↗" }}</span>
			</button>

			<svg class="overlaySvg" viewBox="0 0 1800 1200" preserveAspectRatio="none">
				<polygon
					v-for="node in roadTargets"
					:key="node"
					class="dotTarget legal"
					:class="{ highwayTarget: highwayRoadTargets.has(node), moveTarget: movementTargets.has(node) }"
					:data-node="node"
					:points="map.roadPolygon(node)"
					role="button"
					tabindex="0"
					:aria-label="map.nodeLabel(node)"
					@keydown.enter.prevent="onNodeClick(node)"
					@keydown.space.prevent="onNodeClick(node)"
					@click="onNodeClick(node)"
				><title>{{ map.nodeLabel(node) }}</title></polygon>
			</svg>

			<div v-for="card in consumerCards" :key="card.col + '-' + card.row" class="consumerCard" :class="{ empty: card.tileId === null, top: card.top, selectable: choosingExplore && card.top, historyGlow: store.historyHelpers.cards.includes(card.col + '-' + card.row) }" :style="card.style">
				<button v-if="choosingExplore && card.top" type="button" class="cardTarget legal" :data-column="card.col" :aria-label="$t('map.cardTitle', { good: rf.goodName(card.tileId), value: card.value })" @click="controller.explore(card.col)"></button>
				<img v-if="card.tileId !== null" :src="funcs.goodImage(card.tileId)" :title="$t('map.cardTitle', { good: rf.goodName(card.tileId), value: card.value })" :alt="rf.goodName(card.tileId)" />
				<span v-else class="emptySlot">{{ $t("map.emptySlotValue", { points: card.value }) }}</span>
				<span class="vpBadge">{{ card.value }}</span>
			</div>
		</div>
		</div>
	</div>
</template>

<style scoped>
.boardWrap {
	width: 100%;
	overflow: auto;
}
.boardScaler {
	position: relative;
	margin: 0 auto;
}
.board {
	position: absolute;
	top: 0;
	left: 0;
	width: 1060px;
	height: 706px;
	transform-origin: top left;
	background-size: 100% 100%;
	background-repeat: no-repeat;
	box-shadow: inset 0 0 0 3px #10233f, 0 2px 8px rgba(0, 0, 0, 0.35);
	overflow: hidden;
}
.overlaySvg {
	z-index: 20;
	position: absolute;
	inset: 0;
	width: 100%;
	height: 100%;
	pointer-events: none;
}
.planet {
	position: absolute;
	transform: translate(-50%, -50%);
	width: 150px;
	height: 150px;
	z-index: 4;
	pointer-events: none;
}
.planetDisc {
	position: absolute;
	left: 50%;
	top: 50%;
	transform: translate(-50%, -50%);
	width: 48px;
	height: 48px;
	border-radius: 50%;
	background: transparent;
	border: 2px solid transparent;
	color: transparent;
}
.planetDisc.passive { pointer-events: none; }
.planetDisc.legal {
	pointer-events: auto;
	cursor: pointer;
	outline: 3px solid rgba(84, 162, 255, 0.9);
	outline-offset: 3px;
	box-shadow: 0 0 10px rgba(84, 162, 255, 0.55);
}
.planetDisc.legal:hover { background: rgba(84, 162, 255, 0.16); }
.planetDisc.start { outline-color: rgba(174, 221, 255, 0.95); }
.planetDisc.pathway { outline-color: rgba(176, 132, 255, 0.95); box-shadow: 0 0 10px rgba(176, 132, 255, 0.55); }
.planet.highlighted .planetDisc { outline: 3px solid rgba(84, 162, 255, 0.9); outline-offset: 3px; }
.planet.selected .planetDisc { outline: 3px solid #1e5cff; outline-offset: 3px; box-shadow: 0 0 10px #1e5cff; }
.planet.pathwaySelected .planetDisc { outline: 3px solid #7b3fd1; outline-offset: 3px; box-shadow: 0 0 12px #7b3fd1; background: rgba(123, 63, 209, 0.16); }
.planetStatus {
	position: absolute;
	transform: translateX(-50%);
	width: 69px;
	display: grid;
	grid-template-rows: repeat(3, 34.4px);
	z-index: 4;
	pointer-events: none;
}
.mapTile {
	position: relative;
	display: flex;
	align-items: center;
	justify-content: center;
	gap: 3px;
	margin: 3px;
	padding: 0;
	border: 1px solid;
	border-radius: 3px;
	pointer-events: auto;
	cursor: pointer;
	min-height: 20px;
}
.mapTile img { width: 22px; height: 22px; object-fit: contain; }
.mapTile:disabled { cursor: default; pointer-events: none; }
.mapTile.tileTarget:enabled { outline: 2px solid rgba(84, 162, 255, 0.85); outline-offset: 1px; cursor: pointer; }
.mapTile.tileTarget:enabled:hover { filter: brightness(1.08); }
.mineTile { grid-row: 1; background: #25344d; border-color: #8293ac; }
.siteChip {
	grid-row: 2;
	font-size: 12px;
	font-weight: bold;
	color: #222;
	background: #e8d267;
	border-color: #6d5a19;
}
.siteChip.built { background: #4aa3df; color: #fff; border-color: #1e5c8a; }
.gearBadge { position: relative; display: inline-flex; align-items: center; justify-content: center; width: 20px; height: 20px; border-radius: 3px; overflow: hidden; flex: none; }
.gearBadge img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; z-index: 1; background: inherit; }
.gearShort { position: relative; font-size: 9px; font-weight: bold; color: #fff; line-height: 1; letter-spacing: 0.01em; }
.siteVp { font-size: 11px; font-weight: bold; line-height: 1.1; color: #fff; background: #1b3f6b; border-radius: 2px; padding: 0 2px; white-space: nowrap; }
.factoryChip { grid-row: 3; background: #685096; border-color: #3c2b5e; }
.emptyFactoryTile { background: rgba(104, 80, 150, 0.35); border-style: dashed; border-color: #b9a6dd; }
.emptyPlus { color: #fff; font-size: 16px; font-weight: bold; line-height: 1; }
.privDot {
	position: absolute;
	right: 1px;
	top: 1px;
	width: 7px;
	height: 7px;
	border-radius: 50%;
	border: 1px solid #ddd;
	z-index: 2;
}
.ship {
	position: absolute;
	transform: translate(-50%, -50%);
	z-index: 12;
	pointer-events: none;
}
.shipTarget {
	position: absolute;
	inset: -9px;
	width: 38px;
	height: 38px;
	border-radius: 50%;
	border: 0;
	background: transparent;
	pointer-events: auto;
	cursor: pointer;
	outline: 2px solid rgba(84, 162, 255, 0.9);
}
.shipTarget:hover, .shipTarget:focus-visible { background: rgba(84, 162, 255, 0.18); }
.shipBody {
	display: block;
	width: 20px;
	height: 20px;
	border-radius: 50% 50% 50% 10%;
	transform: rotate(45deg);
	border: 2px solid #fff;
	box-shadow: 0 0 4px #000;
	pointer-events: none;
}
.ship.currentShip .shipBody { box-shadow: 0 0 0 3px #ffe600, 0 0 10px #ffe600; }
.highwayCube {
	pointer-events: none;
	position: absolute;
	width: 14px;
	height: 14px;
	transform: translate(-50%, -50%);
	z-index: 8;
	clip-path: polygon(50% 0%, 100% 25%, 100% 75%, 50% 100%, 0% 75%, 0% 25%);
	background: linear-gradient(90deg, rgba(255, 255, 255, 0.12) 50%, rgba(0, 0, 0, 0.27) 50%), var(--cube-colour);
	filter: drop-shadow(0 0 1px #fff) drop-shadow(0 0 1px #000);
}
.highwayCube::before {
	content: "";
	position: absolute;
	inset: 0;
	clip-path: polygon(50% 0%, 100% 25%, 50% 50%, 0% 25%);
	background: color-mix(in srgb, var(--cube-colour), white 42%);
}
.turnCube {
	pointer-events: none;
	position: absolute;
	width: 12px;
	height: 12px;
	transform: translate(-50%, -50%);
	border: 1px solid #fff;
	z-index: 9;
	box-shadow: 0 0 2px #000;
}
.pathwayMarker {
	position: absolute;
	transform: translate(-50%, -50%);
	width: 22px;
	height: 22px;
	font-size: 11px;
	font-weight: bold;
	background: #111;
	border: 2px solid;
	border-radius: 5px;
	padding: 0;
	z-index: 10;
	overflow: hidden;
	display: inline-flex;
	align-items: center;
	justify-content: center;
}
.pathwayMarker img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; z-index: 1; background: inherit; }
.pathwayFallback { position: relative; }
.pathwayMarker:disabled { pointer-events: none; opacity: 0.85; }
.pathwayMarker:enabled { outline: 2px solid rgba(84, 162, 255, 0.9); cursor: pointer; }
.dotTarget {
	fill: rgba(255, 230, 0, 0.08);
	stroke: rgba(255, 212, 0, 0.95);
	stroke-width: 1.5;
	cursor: pointer;
	pointer-events: auto;
}
.dotTarget.moveTarget {
	fill: rgba(64, 156, 235, 0.1);
	stroke: rgba(64, 156, 235, 0.95);
}
.dotTarget:hover { fill: rgba(255, 230, 0, 0.32); }
.dotTarget.moveTarget:hover { fill: rgba(64, 156, 235, 0.32); }
.consumerCard {
	position: absolute;
	width: 5%;
	height: 5%;
	transform: translate(-50%, -50%);
	background: #f0d75e;
	border: 1px solid #7a6414;
	border-radius: 3px;
	display: flex;
	align-items: center;
	justify-content: center;
	z-index: 5;
}
.consumerCard.top { box-shadow: 0 0 0 2px rgba(84, 162, 255, 0.95), 0 0 8px rgba(84, 162, 255, 0.7); }
.consumerCard.empty { background: rgba(255, 255, 255, 0.12); border-color: #888; }
.consumerCard img { width: 88%; height: 88%; object-fit: contain; }
.consumerCard .vpBadge {
	position: absolute;
	right: 0;
	bottom: 0;
	min-width: 16px;
	text-align: center;
	font-size: 11px;
	font-weight: bold;
	line-height: 1.2;
	color: #fff;
	background: #1b3f6b;
	padding: 0 2px;
	border-radius: 2px;
}
.emptySlot { font-size: 11px; color: #eee; }
.planetDisc:focus-visible, .dotTarget:focus-visible, .mapTile:focus-visible, .pathwayMarker:focus-visible, .shipTarget:focus-visible { outline: 4px solid white; outline-offset: 2px; }
.cardTarget { position: absolute; inset: 0; width: 100%; height: 100%; cursor: pointer; background: transparent; border: 0; z-index: 1; }
.consumerCard.selectable { outline: 3px solid rgba(84, 162, 255, 0.95); outline-offset: 2px; }
.cardTarget:focus-visible { outline: 4px solid white; }

.planet.historyGlow .planetDisc {
	box-shadow: 0 0 0 4px #ffd700, 0 0 14px #ffd700;
	animation: historyPulse 0.6s infinite alternate;
}
.planetStatus.historyGlow {
	outline: 2px solid #ffd700;
	outline-offset: 2px;
	box-shadow: 0 0 10px #ffd700;
	animation: historyPulse 0.6s infinite alternate;
}
.ship.historyGlow .shipBody {
	box-shadow: 0 0 0 3px #ffd700, 0 0 10px #ffd700;
	animation: historyPulse 0.6s infinite alternate;
}
.highwayCube.historyGlow,
.turnCube.historyGlow,
.pathwayMarker.historyGlow,
.consumerCard.historyGlow {
	box-shadow: 0 0 0 3px #ffd700, 0 0 10px #ffd700;
	animation: historyPulse 0.6s infinite alternate;
}
@keyframes historyPulse {
	to {
		opacity: 0.35;
	}
}
</style>
