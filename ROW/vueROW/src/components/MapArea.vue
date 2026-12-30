<script setup>
/**
 * Interactive trail board, ported from the boardgamefiesta GWT trail.component
 * SVG (GPL-3.0, Tom Wetjens). Same absolute coordinates as the original board
 * artwork, and the same click semantics: click a trail spot / city / job-market
 * worker / track space / station / foresight tile to run the matching engine
 * action. Spots with more than one legal interpretation open a chooser.
 */
import { computed, ref, watch, onMounted, onBeforeUnmount } from "vue"
import OriginalFeeHand from "./OriginalFeeHand.vue"
import { buildingSpotArtworkCrop, cattlePriceTrackCrop, cityArtworkCrop, stationArtworkCrop } from "../js/ROWartwork"
import { trailArrows } from "../js/ROWarrows"
import { useI18n } from "vue-i18n"
import * as rf from "../js/ROWreference"
import * as controller from "../js/ROWcontroller"
import * as model from "../js/ROWmodel"
import * as map from "../js/ROWmap"
import * as view from "../js/ROWview"
import { handFee } from "../js/ROWcore"
import { cityStrip, RTTN_BIG_TOWNS } from "../js/ROWdata"
import { CERTIFICATE_STEPS } from "../js/ROWengine"
import { useModelStore } from "../stores/ROWstore.js"

const { ActionType } = rf
const DRAW_ACTIONS = new Set([
	ActionType.DRAW_CARD,
	ActionType.DRAW_2_CARDS,
	ActionType.DRAW_3_CARDS,
	ActionType.DRAW_4_CARDS,
	ActionType.DRAW_5_CARDS,
	ActionType.DRAW_6_CARDS,
])
const { t } = useI18n()
const store = useModelStore()

const {
	CITY_POSITIONS,
	FORESIGHT_SLOTS,
	JOB_MARKET,
	RTTN_CITY_SPOTS,
	RTTN_MEDIUM_TOWN_SPOTS,
	RTTN_STATION_SPOTS,
	RTTN_TOWN_SPOTS,
	SPACE_RECTS,
	STATION_DISCS,
	STATION_MASTERS,
	STATION_POSITIONS,
	TRAIL_SPOTS,
} = map
const { BUILD_ACTIONS, HAZARD_ACTIONS, WORKER_ACTIONS } = map

const game = computed(() => {
	store.version
	return store.game
})
function g() {
	const v = game.value
	if (!v) throw new Error("no game")
	return v
}

const actable = computed(() => !!game.value && controller.canAct())
const arrows = computed(() => (store.viewSettings.showTrailArrows && game.value ? trailArrows(game.value.edition) : []))

const rttn = computed(() => game.value?.isRailsToTheNorth() ?? false)
const shift = computed(() => (rttn.value ? 195 : 0))
const board = computed(() => (game.value ? view.boardImage(game.value.edition) : ""))
const rttnStrip = computed(() => (game.value ? view.editionImage(game.value.edition, "rttn.jpg") : ""))

const colorByPlayer = computed(() => {
	const out = {}
	for (const p of game.value?.state.players ?? []) out[p.name] = view.displayColour(p)
	return out
})

function spot(name) {
	const s = TRAIL_SPOTS[name]
	if (!s) return null
	if (s.edition && s.edition !== (game.value?.edition ?? "FIRST")) return null
	if (game.value?.edition === "SECOND" && s.x2 !== undefined && s.y2 !== undefined) return { ...s, x: s.x2, y: s.y2 }
	return s
}
function center(name) {
	const s = spot(name)
	return s ? { cx: s.x + s.w / 2, cy: s.y + s.h / 2 } : null
}

// ---------- candidate resolution: one click, what can it do? ----------
const chooser = ref(null)

/** Where the next click would count as a step from: the last spot clicked, else where the player stands. */
const moveOrigin = computed(() => {
	if (!game.value) return null
	const planned = store.plannedSteps
	if (planned.length) return planned[planned.length - 1]
	return g().getTrail().currentLocation(g().currentPlayer)
})

/** A MOVE-family action picked off a building, armed until a spot is clicked or it is cancelled. */
const armedMove = computed(() => (game.value ? map.armedTrailMove(g(), focusedLiveActions.value, store.selectedAction) : null))

/** Live trail moves other than the turn's own MOVE; objective cards and medium towns grant these. */
const liveTrailMoves = computed(() => {
	if (!game.value) return []
	if (armedMove.value) return [armedMove.value]
	if (store.selectedAction) return []
	return focusedLiveActions.value
		.filter((a) => a !== ActionType.MOVE && map.MOVE_FAMILY.includes(a))
		.map((a) => ({ type: a, limit: g().moveStepLimit(a) ?? g().getStepLimit() }))
})

const moves = computed(() => {
	if (!game.value || !store.currentPlayer) return []
	// The turn's own move is planned step by step; every other trail move is a single commit.
	if (!armedMove.value && focusedLiveActions.value.includes(ActionType.MOVE)) {
		try {
			return model.possibleMovesFor(store.currentPlayer, store.moveStepsLeft, moveOrigin.value).map((m) => ({ ...m, type: ActionType.MOVE }))
		} catch {
			return []
		}
	}
	const out = []
	for (const tm of liveTrailMoves.value) {
		try {
			for (const m of model.possibleMovesFor(store.currentPlayer, tm.limit)) {
				// Objective-card moves may not reach Kansas City (RULES 12.3).
				if (!map.trailMoveAllowed(tm.type, map.moveDestination(m))) continue
				out.push({ ...m, type: tm.type })
			}
		} catch {
			// A building move can be illegal from the current spot; leave the board unlit.
		}
	}
	return out
})

/**
 * Walk towards `name`: take the highlighted route when it spends the last of the
 * turn's steps, otherwise record the step and keep highlighting what is left.
 * The opening placement goes straight onto a building, and Kansas City ends the
 * trail, so both commit at once.
 */
function takeMove(name) {
	const target = moveTargets.value.get(name)
	if (!target) return
	if (target.type !== ActionType.MOVE) {
		controller.perform({ type: target.type, steps: target.steps })
		return
	}
	const steps = [...store.plannedSteps, ...target.steps]
	const endsMove = !moveOrigin.value || map.moveDestination(target) === "KANSAS_CITY" || store.moveStepsLeft <= target.steps.length
	if (endsMove) {
		const to = controller.commitMove(steps)
		// Out of steps: drop straight into the actions of the spot we landed on.
		if (to) enterBuilding(to)
	} else {
		store.planMove(steps)
	}
}

function candidatesFor(name) {
	if (!game.value || !actable.value) return []
	const acts = focusedLiveActions.value
	const player = g().currentPlayer
	const out = []

	const armed = armedMove.value
	const target = moveTargets.value.get(name)
	if (target) {
		// One move per spot: the cheapest route, the same one drawn in light green.
		out.push({ label: moveLabel(target), run: armed ? () => controller.perform({ type: armed.type, steps: target.steps }) : () => takeMove(name) })
	}

	const loc = g().getTrail().locations.get(name)
	if (!loc) return out

	const sel = store.selectedAction
	const buildAction = sel && BUILD_ACTIONS.includes(sel) ? sel : !sel ? BUILD_ACTIONS.find((a) => acts.includes(a)) ?? null : null
	if (loc.hazard) {
		const hz = HAZARD_ACTIONS.find((a) => acts.includes(a))
		if (hz) out.push({ label: t("row.map.removeHazard"), run: () => controller.perform({ type: hz, location: name }) })
	}
	if (loc.teepee && acts.includes(ActionType.TRADE_WITH_TRIBES) && map.canAffordTrade(loc, g().currentPlayerState().balance)) {
		out.push({ label: t("row.map.tradeWithTribe"), run: () => controller.perform({ type: ActionType.TRADE_WITH_TRIBES, location: name }) })
	}
	if (buildAction && loc.kind === "BUILDING" && (!loc.building || loc.building.player === player)) {
		// The chooser on the clicked spot is where the building is picked; unaffordable
		// ones are shown dimmed so the spot's options stay readable.
		const color = colorByPlayer.value[player] ?? "red"
		for (const b of g().playerState(player).buildings) {
			out.push({
				label: t("row.map.placeBuilding", { building: b }),
				img: view.buildingImage(g().edition, b, color),
				enabled: map.canPlaceBuilding(g(), player, loc, b, buildAction),
				run: () => controller.perform({ type: buildAction, location: name, building: b }),
			})
		}
	} else if (sel === ActionType.USE_ADJACENT_BUILDING && loc.building && map.buildingInteraction(name, g(), store.actions)?.mode === "adjacent") {
		out.push({ label: t("row.map.useBuilding", { building: loc.building.name }), run: () => controller.perform({ type: ActionType.USE_ADJACENT_BUILDING, location: name }) })
	}
	return out
}

function playerFeesLabel(m) {
	return Object.entries(m.playerFees)
		.map(([p, f]) => t("row.map.playerFee", { fee: f, player: p }))
		.join(", ")
}

// ---------- trail moves: cheapest/shortest path per destination ----------
const moveTargets = computed(() => map.cheapestMovePerDestination(moves.value))

/** Destinations that only allow one single auxiliary action in phase B. */
const singleAuxDestinations = computed(() => {
	const out = new Set()
	if (!game.value || !actable.value) return out
	const player = g().currentPlayer
	for (const name of moveTargets.value.keys()) {
		const loc = g().getTrail().getLocation(name)
		if (!loc) continue
		if (map.singleAuxiliaryOnly(loc, player)) out.add(name)
	}
	return out
})

/** Small warning badges in the corner of those destinations. */
const singleAuxBadges = computed(() => {
	const out = []
	for (const name of singleAuxDestinations.value) {
		const rect = spot(name)
		if (rect) out.push({ name, x: rect.x + rect.w - 18, y: rect.y + 1 })
	}
	return out
})

function moveLabel(m) {
	const fee = playerFeesLabel(m)
	const label = fee ? t("row.map.moveHereWithFees", { cost: m.cost, fees: fee }) : t("row.map.moveHere", { cost: m.cost })
	return singleAuxDestinations.value.has(map.moveDestination(m)) ? `${label} — ${t("row.actions.buttons.SINGLE_AUXILIARY_ACTION")}` : label
}

/** The spot under the cursor that is a move destination, if any. */
const hoveredMove = ref(null)

/** Spots to light green: those already walked, plus the hovered destination's route. */
const moveRoute = computed(() => {
	if (!game.value) return new Set()
	const trail = g().getTrail()
	const player = g().currentPlayer
	const out = new Set()
	const add = (steps, from) => {
		if (!from) return
		for (const spot of map.trailRoute(trail, from, steps) ?? []) out.add(spot)
	}
	// Walked so far: stays lit until the move is committed or changed.
	add(store.plannedSteps, trail.currentLocation(player))
	// One step away the outline itself is enough; further lights the whole route.
	const target = hoveredMove.value ? moveTargets.value.get(hoveredMove.value) : null
	if (target && target.steps.length > 1) add(target.steps, target.from)
	return out
})

/** Highlight tone: cyan when more than one step away, light green on the shown route, else the default yellow. */
function locationTone(name) {
	if (moveRoute.value.has(name)) return "route"
	const target = moveTargets.value.get(name)
	return target && target.steps.length > 1 ? "far" : ""
}

/** Numbered markers for the steps of the route shown for the hovered destination. */
const routeSteps = computed(() => {
	if (!game.value) return []
	const target = hoveredMove.value ? moveTargets.value.get(hoveredMove.value) : null
	if (!target || target.steps.length < 2) return []
	const fees = map.routeStepFees(g(), target.steps)
	return target.steps
		.map((name, i) => {
			const s = spot(name)
			if (!s) return null
			const cumulative = fees[i].cumulative
			return {
				key: `${name}-${i}`,
				label: `#${i + 1}${cumulative > 0 ? ` ($${cumulative})` : ""}`,
				cx: s.x + s.w / 2,
				cy: s.y + Math.min(12, s.h * 0.18),
			}
		})
		.filter(Boolean)
})

/** Route steps visible on the main board (excludes the currently zoomed location). */
const visibleRouteSteps = computed(() => {
	const zoomedName = hoveredBuilding.value?.name ?? (preview.value?.kind === "hazard" || preview.value?.kind === "outlaw" ? preview.value.key : null)
	if (!zoomedName) return routeSteps.value
	return routeSteps.value.filter((s) => !s.key.startsWith(zoomedName + "-"))
})

/** Top edge of the spot the planned walk has reached: where the Stay Here popup hangs. */
const stayHereAt = computed(() => {
	if (!store.plannedSteps.length) return null
	const s = spot(store.plannedSteps[store.plannedSteps.length - 1])
	return s ? { cx: s.x + s.w / 2, cy: s.y } : null
})

function clickLocation(name) {
	if (!actable.value) return
	const cands = candidatesFor(name)
	if (!cands.length) return
	if (cands.length === 1 && cands[0].enabled !== false) return cands[0].run()
	const c = center(name)
	if (!c) return
	chooser.value = { x: c.cx, y: c.cy, cands }
}

function choose(c) {
	if (!actable.value || c.enabled === false) return
	if (c.blocked) {
		store.gameMessages.successPos = null
		store.gameMessages.errorText = t("row.errors.NO_SPACE_FOR_CERTIFICATE")
		chooser.value = null
		return
	}
	c.run()
	chooser.value = null
}

// ---------- other click targets ----------
/** Cash the bank pays for delivering to `city` when using `total` certificates (temp + perm). */
/** Breeding-value income the bank pays before the delivery's separate transport cost. */
function deliveryIncome(city, total) {
	const ps = g().currentPlayerState()
	// Income is a Kansas City subphase, not part of an extraordinary 9a delivery.
	let income = g().atKansasCity() ? ps.handValue() + total : 0
	if (city === "KANSAS_CITY") income += g().edition === "FIRST" ? 6 : 4
	return income
}
function deliveryTransport(city) {
	// Extraordinary deliveries pay no transport costs (RULES 10.12).
	if (!g().atKansasCity()) return 0
	return g().getRailroadTrack().transportCosts(g().currentPlayer, city)
}
/** Certificate totals a Kansas City delivery may use, cheapest first. */
function deliveryTotals(pd) {
	const ps = g().currentPlayerState()
	const perm = ps.permanentCertificates()
	const minTotal = Math.max(pd.certificates, perm)
	// Permanent certificates are always free value; the choice is how much of the
	// temporary track to spend, which must land on a printed step.
	return [...new Set(CERTIFICATE_STEPS.filter((s) => s <= ps.tempCertificates).map((s) => perm + (ps.tempCertificates - s)))]
		.filter((cert) => cert >= minTotal)
		.sort((a, b) => a - b)
}

function clickCity(idx, city) {
	if (!game.value || !actable.value || !focusedLiveActions.value.includes(ActionType.DELIVER_TO_CITY)) return
	const name = city ?? cityStrip(g().edition, g().isRailsToTheNorth())[idx]
	const pd = g().possibleDeliveries().find((d) => d.city === name)
	if (!pd) {
		// A big town reached by a branchlet but short on breeding value: let the engine
		// reject it with its translated reason instead of a dead crest.
		if (branchletBigTowns.value.has(name)) {
			const ps = g().currentPlayerState()
			controller.perform({ type: ActionType.DELIVER_TO_CITY, city: name, certificates: ps.tempCertificates + ps.permanentCertificates() })
		}
		return
	}
	const atKc = g().atKansasCity()
	// An extraordinary delivery has no income subphase, so no certificate choice applies.
	const totals = atKc ? deliveryTotals(pd) : [0]
	const cands = totals.map((total) => {
		const income = deliveryIncome(name, total)
		const transport = deliveryTransport(name)
		return {
			label: t("row.map.deliveryOption", { certificates: total, income, transport, net: income - transport }),
			run: () => controller.perform({ type: ActionType.DELIVER_TO_CITY, city: pd.city, certificates: total }),
		}
	})
	if (cands.length === 0) {
		controller.perform({ type: ActionType.DELIVER_TO_CITY, city: pd.city, certificates: pd.certificates })
		return
	}
	if (cands.length === 1) {
		cands[0].run()
		return
	}
	const grp = cityGroups.value.find((cg) => cg.city === name)
	const pos = grp?.pos?.disc ?? grp?.pos?.rect
	const x = pos ? (pos.cx ?? pos.x + (pos.w ?? 0) / 2) : 400
	const y = pos ? (pos.cy ?? pos.y + (pos.h ?? 0) / 2) : 400
	chooser.value = { x, y, cands }
}

/** Bonus station masters are taken at New York City: click the city, then the tile. */
function clickBonusStationMasters() {
	if (!game.value || !actable.value || !focusedLiveActions.value.includes(ActionType.TAKE_BONUS_STATION_MASTER)) return
	const masters = g().getRailroadTrack().stationMasters
	if (!masters.length) return
	const grp = cityGroups.value.find((cg) => cg.city === "NEW_YORK_CITY")
	const pos = grp?.pos?.disc ?? grp?.pos?.rect
	const x = pos ? (pos.cx ?? pos.x + (pos.w ?? 0) / 2) : 400
	const y = pos ? (pos.cy ?? pos.y + (pos.h ?? 0) / 2) : 400
	chooser.value = {
		x,
		y,
		cands: masters.map((m) => ({
			label: view.humanizeAction(m),
			img: view.stationMasterImage(m),
			run: () => controller.perform({ type: ActionType.TAKE_BONUS_STATION_MASTER, stationMaster: m }),
		})),
	}
}

function clickSpace(space) {
	if (!game.value || !actable.value) return
	const selected = store.selectedAction
	const live = []
	if (selected) {
		if (map.engineMoveRange(selected, g()) && map.reachableSpacesFor(selected, g()).has(space)) live.push(selected)
	} else {
		for (const a of focusedLiveActions.value) {
			if (map.reachableSpacesFor(a, g()).has(space) && !live.includes(a)) live.push(a)
		}
	}
	if (!live.length) return
	if (live.length === 1) {
		controller.perform({ type: live[0], to: space })
		return
	}
	const sr = SPACE_RECTS.find((s) => s.space === space)
	const x = sr ? sr.x + sr.w / 2 : 400
	const y = sr ? sr.y + sr.h / 2 : 400
	chooser.value = { x, y, cands: live.map((a) => ({ label: view.humanizeAction(a), run: () => controller.perform({ type: a, to: space }) })) }
}

function stationUpgradeAction(i) {
	const acts = focusedLiveActions.value
	const player = g().currentPlayer
	const rt = g().getRailroadTrack()
	const station = rt.stations[i]
	if (!station) return null
	if (acts.includes(ActionType.UPGRADE_STATION) && station.space === rt.currentSpace(player)) return ActionType.UPGRADE_STATION
	if (acts.includes(ActionType.UPGRADE_STATION_TOWN) && rt.stationForTown(g().currentPlayerState().lastPlacedBranchlet) === i) return ActionType.UPGRADE_STATION_TOWN
	// Same as the station town: an unaffordable upgrade stays clickable so the engine reports why.
	if (acts.includes(ActionType.UPGRADE_ANY_STATION_BEHIND_ENGINE) && parseFloat(rt.currentSpace(player)) > parseFloat(station.space))
		return ActionType.UPGRADE_ANY_STATION_BEHIND_ENGINE
	return null
}

function stationClickable(i) {
	if (!game.value || !actable.value) return false
	const player = g().currentPlayer
	const ps = g().currentPlayerState()
	const rt = g().getRailroadTrack()
	const station = rt.stations[i]
	if (!station) return false
	const upgrade = stationUpgradeAction(i)
	if (upgrade === ActionType.UPGRADE_STATION || upgrade === ActionType.UPGRADE_STATION_TOWN) return !directStationUpgrade.value
	if (upgrade) return true
	if (focusedLiveActions.value.includes(ActionType.DOWNGRADE_STATION) && station.upgradedBy.includes(player))
		return ps.pendingStationUpgrade !== i
	return false
}

function stationUnaffordable(i) {
	return stationClickable(i) && !!stationUpgradeAction(i) && g().currentPlayerState().balance < g().getRailroadTrack().stations[i].cost
}

function clickStation(i) {
	if (!game.value || !actable.value || !stationClickable(i)) return
	const acts = focusedLiveActions.value
	const player = g().currentPlayer
	const rt = g().getRailroadTrack()
	const station = rt.stations[i]
	if (!station) return
	if (acts.includes(ActionType.UPGRADE_STATION) && station.space === rt.currentSpace(player))
		return controller.perform({ type: ActionType.UPGRADE_STATION })
	// Rails to the North: the station town you just branched onto offers its own upgrade.
	if (acts.includes(ActionType.UPGRADE_STATION_TOWN) && rt.stationForTown(g().currentPlayerState().lastPlacedBranchlet) === i)
		return controller.perform({ type: ActionType.UPGRADE_STATION_TOWN })
	if (acts.includes(ActionType.DOWNGRADE_STATION) && station.upgradedBy.includes(player))
		return controller.perform({ type: ActionType.DOWNGRADE_STATION, station: i })
	if (acts.includes(ActionType.UPGRADE_ANY_STATION_BEHIND_ENGINE) && parseFloat(rt.currentSpace(player)) > parseFloat(station.space)) {
		return controller.perform({ type: ActionType.UPGRADE_ANY_STATION_BEHIND_ENGINE, station: i })
	}
}

function clickStationGroup(st) {
	if (!stationClickable(st.i)) return
	clickStation(st.i)
	inspectArtwork("station", st, true)
}

function hireActionFor(row, worker) {
	if (!game.value || !actable.value) return null
	const jm = g().getJobMarket()
	if (row >= jm.currentRowIndex) return null
	const hire = WORKER_ACTIONS.find((a) => focusedLiveActions.value.includes(a))
	if (!hire) return null
	const mod = hire === ActionType.HIRE_WORKER_PLUS_2 ? 2 : hire === ActionType.HIRE_WORKER_MINUS_1 ? -1 : hire === ActionType.HIRE_WORKER_MINUS_2 ? -2 : 0
	if (jm.cost(row, worker) + mod > g().playerState(g().currentPlayer).balance) return null
	return hire
}

function clickWorker(row, worker) {
	const hire = hireActionFor(row, worker)
	if (!hire) return
	controller.perform({ type: hire, row, worker })
}

function clickForesight(col, row) {
	if (!game.value || !actable.value) return
	const a = [ActionType.CHOOSE_FORESIGHT_1, ActionType.CHOOSE_FORESIGHT_2, ActionType.CHOOSE_FORESIGHT_3][col]
	if (!focusedLiveActions.value.includes(a)) return
	controller.perform({ type: a, choice: row })
}

// ---------- render data ----------
const trailLocations = computed(() => {
	if (!game.value) return []
	return [...g().getTrail().locations].map(([name, location]) => {
		const vacant = location.kind === "BUILDING" && !location.building
		return { name, building: !!location.building, vacant, inspectable: !!(location.hazard || location.teepee) || vacant, rect: spot(name) }
	}).filter((l) => !!l.rect)
})

const buildingTiles = computed(() => {
	if (!game.value) return []
	const out = []
	for (const [name, loc] of g().getTrail().locations) {
		if (!loc.building) continue
		const rect = spot(name)
		if (!rect) continue
		const img = loc.building.player
			? view.buildingImage(g().edition, loc.building.name, colorByPlayer.value[loc.building.player] ?? "red")
			: view.editionImage("FIRST", `${loc.building.name.toLowerCase()}.jpg`)
		out.push({ name, building: loc.building.name, img, rect, owner: colorByPlayer.value[loc.building.player] || "#8a806c", hand: loc.getHand(g().edition), fee: handFee(loc.getHand(g().edition), g().state.players.length) })
	}
	return out
})

const hazardTiles = computed(() => {
	if (!game.value) return []
	const out = []
	for (const [name, loc] of g().getTrail().locations) {
		if (!loc.hazard) continue
		const rect = spot(name)
		if (!rect) continue
		out.push({ name, img: view.hazardImage(loc.hazard.type, loc.hazard.hand), points: loc.hazard.points, rect })
	}
	return out
})

const teepeeTiles = computed(() => {
	if (!game.value) return []
	const out = []
	for (const [name, loc] of g().getTrail().locations) {
		if (!loc.teepee) continue
		const rect = spot(name)
		if (!rect) continue
		const reward = loc.def?.reward ?? 0
		out.push({ name, img: view.teepeeImage(loc.teepee), rect, value: reward >= 0 ? `+$${reward}` : `-$${-reward}` })
	}
	return out
})

/** Trade with the Indians is active: show each teepee's money value. */
const tradeWithTribesActive = computed(() => focusedLiveActions.value.includes(ActionType.TRADE_WITH_TRIBES))

// +20% from the old 7/9px pieces; still overlaps a neighbour by under 50%.
const RANCHER_RADIUS = 8.4
const RANCHER_HALO_RADIUS = 10.8

const ranchers = computed(() => {
	if (!game.value) return []
	const byLoc = {}
	for (const [player, loc] of Object.entries(g().getTrail().playerLocations)) (byLoc[loc] ??= []).push(player)
	const out = []
	for (const [loc, players] of Object.entries(byLoc)) {
		const s = spot(loc)
		if (!s) continue
		// Printed building action panels start at 176/376 of the tile. Keep the
		// halo fully above that line, with 2px to spare.
		const actionTop = s.y + s.h * (176 / 376)
		const y = g().getTrail().getLocation(loc)?.kind === "BUILDING"
			? actionTop - RANCHER_HALO_RADIUS - 2
			: s.y + Math.min(28, s.h * 0.4)
		players.forEach((p, i) => out.push({ player: p, loc, color: colorByPlayer.value[p] ?? "red", x: s.x + s.w / 2 + i * 10 - ((players.length - 1) * 10) / 2, y }))
	}
	return out
})

const engines = computed(() => {
	if (!game.value) return []
	const rt = g().getRailroadTrack()
	const bySpace = {}
	for (const [p, space] of Object.entries(rt.players)) (bySpace[space] ??= []).push(p)
	return SPACE_RECTS.filter((sr) => bySpace[sr.space]?.length).map((sr) => ({ rect: sr, players: bySpace[sr.space] }))
})

const stations = computed(() => {
	if (!game.value) return []
	return g()
		.getRailroadTrack()
		.stations.map((st, i) => {
			// Stations 10/11 only exist on the Rails to the North strip.
			const extra = rttn.value ? RTTN_STATION_SPOTS[i] : null
			if (i >= 10 && !extra) return null
			const pos = extra ? { x: extra.rect.x, y: extra.rect.y - shift.value } : STATION_POSITIONS[i]
			const disc = extra ? { cx: extra.disc.cx, cy: extra.disc.cy - shift.value } : STATION_DISCS[i]
			const masterPos = extra ? { x: extra.master.x, y: extra.master.y - shift.value } : STATION_MASTERS[i]
			return {
				i,
				pos,
				discs: st.upgradedBy.map((p, k) => ({ color: colorByPlayer.value[p] ?? "red", cx: disc.cx, cy: disc.cy - k * 4 })),
				masterPos: st.stationMaster || st.worker ? masterPos : null,
				masterImg: st.stationMaster ? view.stationMasterImage(st.stationMaster) : null,
				workerImg: st.worker ? view.workerImage(st.worker) : null,
			}
		})
		.filter(Boolean)
})

const cityGroups = computed(() => {
	if (!game.value) return []
	const rt = g().getRailroadTrack()
	const strip = cityStrip(g().edition, g().isRailsToTheNorth())
	// On the expansion strip the city crests live at their own coordinates instead of the
	// board's printed strip, which the expansion covers. The big towns you reach behind a
	// branchlet sit on the strip too, so they get delivery discs there as well.
	const table = g().isRailsToTheNorth() ? RTTN_CITY_SPOTS : null
	const cities = table ? [...strip, ...Object.keys(RTTN_BIG_TOWNS)] : strip
	return cities
		.map((city, i) => {
			const spot = table ? table[city] : CITY_POSITIONS[i]
			if (!spot) return null
			const pos = table
				? { rect: { x: spot.rect.x, y: spot.rect.y - shift.value, w: spot.rect.w, h: spot.rect.h }, disc: { cx: spot.disc.cx, cy: spot.disc.cy - shift.value } }
				: spot
			return {
				idx: i,
				pos,
				city,
				discs: (rt.cities[city] ?? []).map((p, k) => ({ color: colorByPlayer.value[p] ?? "red", cx: pos.disc.cx, cy: pos.disc.cy - k * 4 })),
			}
		})
		.filter(Boolean)
})

/** Towns on the expansion strip: branchlet markers plus the medium town tile sitting on them. */
const towns = computed(() => {
	if (!game.value || !rttn.value) return []
	const track = g().getRailroadTrack()
	return Object.entries(RTTN_TOWN_SPOTS).map(([name, sp]) => ({
		name,
		x: sp.x,
		y: sp.y - shift.value,
		branchlets: (track.branchlets[name] ?? []).map((p) => colorByPlayer.value[p] ?? "red"),
		tileImg: track.mediumTownTiles[name] ? view.stationMasterImage(track.mediumTownTiles[name]) : null,
	}))
})
const mediumTownTiles = computed(() => towns.value.filter((t) => t.tileImg))
const branchletMarkers = computed(() =>
	towns.value.flatMap((t) => t.branchlets.map((color, i) => ({ color, cx: t.x + 9 + (i % 2) * 17, cy: t.y + 11 + Math.floor(i / 2) * 15 })))
)

const jobWorkers = computed(() => {
	if (!game.value) return []
	const jm = g().getJobMarket()
	const playerCount = g().state.players.length
	const out = []
	jm.rows.forEach((row, ri) => {
		// Workers are right-aligned in the 4-wide row area and keep the column they
		// were placed on: a hired worker leaves a gap instead of moving the row.
		const rowStart = 4 - playerCount
		const taken = row.takenSlots ?? []
		const slots = Array.from({ length: playerCount }, (_, slot) => slot).filter((slot) => !taken.includes(slot))
		row.workers.forEach((w, ci) => {
			out.push({
				key: `${ri}-${slots[ci]}-${w}`,
				worker: w,
				img: view.workerImage(w),
				x: JOB_MARKET.x + (rowStart + slots[ci]) * JOB_MARKET.workerW,
				y: JOB_MARKET.y0 + ri * JOB_MARKET.rowStep,
				row: ri,
				hireable: !!hireActionFor(ri, w),
			})
		})
	})
	return out
})
const jobToken = computed(() => {
	if (!game.value) return null
	const jm = g().getJobMarket()
	return { img: view.jobMarketTokenImage(), x: JOB_MARKET.tokenX, y: JOB_MARKET.tokenY0 + jm.currentRowIndex * JOB_MARKET.rowStep }
})

// ---- history/replay highlight overlay ----
const historyProjections = computed(() => {
	const h = store.historyHighlights
	const rects = new Map()
	const add = (key, x, y, w, h, transform = null) => {
		if (!rects.has(key)) rects.set(key, { key, x, y, w, h, transform })
	}
	for (const name of h.locations) {
		const r = spot(name)
		if (r) add("loc:" + name, r.x, r.y, r.w, r.h)
	}
	for (const city of h.cities) {
		const c = cityGroups.value.find((group) => group.city === city)
		if (c) add("city:" + city, c.pos.rect.x, c.pos.rect.y, 52, 50)
	}
	for (const name of h.towns) {
		const t = towns.value.find((town) => town.name === name)
		if (t) add("town:" + name, t.x, t.y, 36, 36)
	}
	for (const i of h.stations) {
		const st = stations.value.find((station) => station.i === i)
		if (st) add("station:" + i, st.pos.x, st.pos.y, 33, 33)
	}
	for (const space of h.spaces) {
		const sr = SPACE_RECTS.find((rect) => rect.space === space)
		if (sr) add("space:" + space, 0, 0, sr.w, sr.h, `translate(${sr.x},${sr.y}) ${sr.transform ?? ""}`)
	}
	for (const to of h.tos) {
		const r = spot(to)
		if (r) { add("loc:" + to, r.x, r.y, r.w, r.h); continue }
		const c = cityGroups.value.find((group) => group.city === to)
		if (c) { add("city:" + to, c.pos.rect.x, c.pos.rect.y, 52, 50); continue }
		const t = towns.value.find((town) => town.name === to)
		if (t) { add("town:" + to, t.x, t.y, 36, 36); continue }
		const sr = SPACE_RECTS.find((rect) => rect.space === to)
		if (sr) add("space:" + to, 0, 0, sr.w, sr.h, `translate(${sr.x},${sr.y}) ${sr.transform ?? ""}`)
	}
	return [...rects.values()]
})

// ---- clickable-target highlighting (yellow = available, green = hover) ----
/** Live actions whose targets/choices may light up right now. */
const focusedLiveActions = computed(() => {
	if (!game.value) return []
	return map.focusedActions(g(), store.actions, store.focusedBuildingAction)
})
/** A station upgrade that can be completed by clicking a player-board disc instead of the station. */
const directStationUpgrade = computed(() => (game.value && actable.value ? map.stationUpgradeByDisc(g(), focusedLiveActions.value) : null))
const reachableSpaces = computed(() => {
	const out = new Set()
	if (!game.value) return out
	// A picked engine move keeps the board focused; otherwise every live engine
	// move lights its reachable spaces, whether granted by a building or a card.
	const selected = store.selectedAction
	if (selected) {
		for (const s of map.reachableSpacesFor(selected, g())) out.add(s)
		return out
	}
	for (const a of focusedLiveActions.value) for (const s of map.reachableSpacesFor(a, g())) out.add(s)
	return out
})

const deliverableCities = computed(() => {
	if (!game.value || !actable.value || !focusedLiveActions.value.includes(ActionType.DELIVER_TO_CITY)) return new Set()
	try {
		return new Set(g().possibleDeliveries().map((d) => d.city))
	} catch {
		return new Set()
	}
})

/**
 * Big towns the player is connected to by a branchlet, even when the hand value is
 * currently too low to deliver. They stay clickable so the engine reports why.
 */
const branchletBigTowns = computed(() => {
	if (!game.value || !rttn.value || !actable.value || !g().atKansasCity()) return new Set()
	if (!focusedLiveActions.value.includes(ActionType.DELIVER_TO_CITY)) return new Set()
	const rt = g().getRailroadTrack()
	const player = g().currentPlayer
	return new Set(
		Object.keys(RTTN_BIG_TOWNS).filter((city) =>
			rt.hasBranchlet(RTTN_BIG_TOWNS[city], player) && (rt.isMultipleDeliveries(city) || !rt.hasMadeDelivery(player, city)),
		),
	)
})

/** Transport cost and net income for each city the player may deliver to right now. */
const cityDeliveryInfo = computed(() => {
	const info = new Map()
	if (!deliverableCities.value.size || !g().atKansasCity()) return info
	for (const d of g().possibleDeliveries()) {
		// Cheapest certificate use: the net the delivery pays before spending more certificates.
		const total = deliveryTotals(d)[0]
		if (total === undefined) continue
		const transport = deliveryTransport(d.city)
		const income = deliveryIncome(d.city, total)
		info.set(d.city, { income, transport, net: income - transport })
	}
	return info
})
function cityDelivery(city) {
	return cityDeliveryInfo.value.get(city)
}

const activeBuildingRegions = computed(() => {
	if (!game.value || !actable.value) return []
	return buildingTiles.value.flatMap((tile) => {
		const inter = map.buildingInteraction(tile.name, g(), store.actions)
		if (!inter) return []
		// Adjacent-building targets stay dark until the current building's region is picked.
		if (inter.mode === "adjacent" && !focusedLiveActions.value.includes(ActionType.USE_ADJACENT_BUILDING)) return []
		const building = g().getTrail().getLocation(tile.name).building.name
		return map.buildingActionRegions(building, tile.rect, inter, g()).map((region) => ({ ...region, name: tile.name, mode: inter.mode }))
	})
})

const foresightActive = computed(() => {
	const acts = actable.value ? focusedLiveActions.value : []
	return {
		0: acts.includes(ActionType.CHOOSE_FORESIGHT_1),
		1: acts.includes(ActionType.CHOOSE_FORESIGHT_2),
		2: acts.includes(ActionType.CHOOSE_FORESIGHT_3),
	}
})

const foresightTiles = computed(() => {
	if (!game.value) return []
	const fs = g().getForesights()
	const finalTurns = g().getJobMarket().isClosed()
	const out = []
	for (const slot of FORESIGHT_SLOTS) {
		const t = fs.spaces[slot.col][slot.row]
		if (!t) continue
		const img = "worker" in t ? view.workerImage(t.worker) : "teepee" in t ? view.teepeeImage(t.teepee) : view.hazardImage(t.hazard.type, t.hazard.hand)
		// Workers stay face up in the final turns but may not be taken (RULES 14.1/14.2).
		out.push({ slot, key: `${slot.col}-${slot.row}`, name: `${slot.col + 1}-${slot.row + 1}`, kind: "hazard" in t ? "hazard" : "teepee" in t ? "outlaw" : "worker", img, points: "hazard" in t ? t.hazard.points : 0, selectable: !finalTurns || !("worker" in t) })
	}
	return out
})

const priceTrack = computed(() => cattlePriceTrackCrop(g().edition))

const bonusCrops = {
	"ROCKFALL-RISK-2": { x: 468, y: 200, w: 50, h: 20 },
	"ROCKFALL-RISK-1": { x: 566, y: 202, w: 33, h: 20 },
	"DROUGHT-RISK-1": { x: 263, y: 382, w: 18, h: 37 },
	"INDIAN-TRADE-RISK-2": { x: 697, y: 438, w: 19, h: 58 },
	"INDIAN-TRADE-RISK-1": { x: 697, y: 526, w: 19, h: 37 },
	"FLOOD-RISK-2": { x: 327, y: 741, w: 49, h: 20 },
	"FLOOD-RISK-1": { x: 412, y: 742, w: 48, h: 20 },
}
function bonusCropFor(name) {
	return name === "FLOOD-RISK-1" && g().edition === "SECOND" ? { x: 420, y: 742, w: 33, h: 22 } : bonusCrops[name]
}
const buildingBonuses = computed(() => buildingTiles.value.flatMap((tile) => {
	const crop = bonusCropFor(tile.name)
	const actions = actable.value ? map.buildingBonusActions(tile.name, g(), store.actions) : []
	if (!crop || !actions.length) return []
	return [{
		name: tile.name,
		x: crop.x,
		y: crop.y,
		w: crop.w,
		h: crop.h,
		actions,
		affordable: actions.some((action) => map.canAffordAction(g(), action)),
		blocked: actions.every((action) => map.certificateGainBlocked(g(), action)),
		mode: "activate",
	}]
}))

// Inspect the original scene, including the pieces currently covering its artwork.
const inspection = ref(null)
/** Pointer is on the zoom: the highlighted border follows the board's hover green. */
const previewHovered = ref(false)
/** Hit-target key matching a preview, or null when the preview has no click target. */
function previewHitKey(kind, key) {
	if (kind === "city") return "city:" + key
	if (kind === "foresight") return "fs:" + key
	if (kind === "station" || kind === "price") return null
	return "loc:" + key
}
const preview = computed(() => {
	const selected = inspection.value
	if (!selected) return null
	const { kind, key } = selected
	const item = kind === "price" ? priceTrack.value
		: kind === "city" ? cityGroups.value.find((city) => city.city === key)
		: kind === "station" ? stations.value.find((station) => station.i === key)
		: kind === "foresight" ? foresightTiles.value.find((tile) => tile.key === key)
		: kind === "vacant" ? trailLocations.value.find((location) => location.name === key)
		: (kind === "hazard" ? hazardTiles.value : teepeeTiles.value).find((tile) => tile.name === key)
	if (!item) return null
	let data
	if (kind === "price") {
		const centered = { ...item, x: (800 - item.w) / 2 }
		data = { href: board.value, sourceWidth: 800, sourceHeight: 800, rect: item, mapRect: centered, scale: 792 / item.w, label: t("row.cattleMarket.priceTrack"), images: [], circles: [] }
	} else if (kind === "vacant") {
		const crop = buildingSpotArtworkCrop(item.rect)
		data = { href: board.value, sourceWidth: 800, sourceHeight: 800, rect: crop, mapRect: crop, scale: 2.5, label: item.name, images: [], circles: [] }
	} else if (kind === "city" || kind === "station") {
		const offset = rttn.value && (kind === "city" || item.i >= 10) ? shift.value : 0
		const sourceHeight = offset ? 250 : 800
		const rect = kind === "city" ? { ...item.pos.rect, y: item.pos.rect.y + offset } : { ...item.pos, y: item.pos.y + offset, w: 33, h: 33 }
		const master = item.masterPos ? { ...item.masterPos, y: item.masterPos.y + offset } : null
		const crop = kind === "city" ? cityArtworkCrop(rect, sourceHeight) : stationArtworkCrop(rect, master, sourceHeight)
		data = {
			href: offset ? rttnStrip.value : board.value, sourceWidth: 800, sourceHeight,
			rect: crop, mapRect: { ...crop, y: crop.y - offset }, scale: 2.5,
			label: kind === "city" ? item.city.replaceAll("_", " ") : t("row.actions.buttons.UPGRADE_STATION"),
			circles: item.discs.map((disc) => ({ ...disc, cy: disc.cy + offset })),
			images: master ? [{ href: item.workerImg || item.masterImg, ...master, w: 33, h: 39 }] : [],
			// Delivery numbers ride along with the crest into the zoom.
			delivery: kind === "city" ? cityDelivery(item.city) ?? null : null,
			disc: kind === "city" ? item.pos.disc : null,
		}
	} else {
		const at = item.slot ?? item.rect
		const isHazardOrTeepee = kind === "hazard" || kind === "outlaw"
		// Single auxiliary action badge for this location, if applicable.
		const singleAux = isHazardOrTeepee && singleAuxDestinations.value.has(item.name)
			? { x: at.x + at.w - 18, y: at.y + 1 }
			: null
		// Route step numbers that fall on this location (e.g. "#2 ($2)").
		const locationRouteSteps = routeSteps.value.filter((s) => s.key.startsWith(item.name + "-"))
		data = {
			href: item.img, sourceWidth: 33, sourceHeight: 39,
			rect: { x: 0, y: 0, w: 33, h: 39 },
			mapRect: { x: at.x, y: at.y, w: 33, h: 39 },
			scale: 3, label: item.name, images: [], circles: [],
			// Foresight hazards arrive with preview kind "foresight"; the shield still needs its number.
			points: kind === "hazard" || item.kind === "hazard" ? { x: 21, y: 33, value: item.points } : null,
			teepeeValue: kind === "outlaw" && tradeWithTribesActive.value && item.value ? { x: at.x + 16.5, y: at.y + 12, value: item.value } : null,
			singleAux,
			routeSteps: locationRouteSteps,
		}
	}
	const hitKey = previewHitKey(kind, key)
	// Stations highlight through stationClickable, not a hit rect; cities/crests and
	// foresight tiles through their live hit targets.
	const active = kind === "station" ? stationClickable(key) : !!hitKey && hitTargets.value.some((t) => t.key === hitKey)
	// Same yellow border the board draws on the item, kept visible over the zoom.
	// Foresight/hazard previews already frame the item itself.
	const highlight = !active ? null
		: kind === "city" ? item.pos.rect
		: kind === "station" ? { x: item.pos.x, y: item.pos.y, w: 33, h: 33 }
		: kind === "vacant" ? item.rect
		: null
	return { ...data, kind, key, pinned: selected.pinned, active, highlight, ...zoomTransform(data.mapRect, data.scale) }
})
// Scale a map rect about its centre, nudged so the zoom stays on the board.
function zoomTransform(r, k) {
	const cx = r.x + r.w / 2, cy = r.y + r.h / 2
	const x = Math.min(800 - r.w * k / 2, Math.max(r.w * k / 2, cx))
	// The visible board is 800 tall in the group's own units, whatever the strip adds.
	const y = Math.min(800 - r.h * k / 2, Math.max(r.h * k / 2 - 20 - shift.value, cy))
	// `origin` is the same point for the CSS grow animation, in user units.
	return { transform: `translate(${x},${y}) scale(${k}) translate(${-cx},${-cy})`, origin: `${x}px ${y}px`, scale: k }
}
// Clicking the zoom does what clicking the spot under it would; otherwise it pins/unpins.
function clickPreview() {
	const p = preview.value
	const key = previewHitKey(p.kind, p.key)
	const target = key && hitTargets.value.find((t) => t.key === key)
	if (target) { closePreview(); clickTarget(target) }
	else if (p.kind === "station" && stationClickable(p.key)) { closePreview(); clickStation(p.key) }
	else if (p.pinned) closePreview()
	else inspection.value = { ...inspection.value, pinned: true }
}
let previewDelay = null
let previewLeave = null
function closePreview() {
	clearTimeout(previewDelay)
	clearTimeout(previewLeave)
	previewHovered.value = false
	inspection.value = null
}
function holdPreview() {
	clearTimeout(previewLeave)
}
function leavePreview() {
	clearTimeout(previewDelay)
	previewHovered.value = false
	if (preview.value?.pinned) return
	previewLeave = setTimeout(closePreview, 250)
}
/** A click pins the artwork (and a second click closes it); hover shows it briefly. */
function inspectArtwork(kind, item, immediate = false) {
	const key = kind === "city" ? item.city : kind === "station" ? item.i : kind === "foresight" ? item.key : kind === "price" ? "track" : item.name
	clearTimeout(previewDelay)
	holdPreview()
	if (immediate) {
		const showing = preview.value
		if (showing?.pinned && showing.kind === kind && showing.key === key) closePreview()
		else {
			inspection.value = { kind, key, pinned: true }
			previewHovered.value = true
		}
		return
	}
	if (inspection.value?.pinned) return
	previewDelay = setTimeout(() => {
		inspection.value = { kind, key, pinned: false }
		previewHovered.value = true
	}, 200)
}
function closeInspectionOnEscape(event) {
	if (event.key === "Escape") { closePreview(); closeBuilding() }
}
/** A pinned zoom is dismissed by clicking anywhere but its own picture or spot. */
function closeInspectionOnClick(event) {
	if (!preview.value?.pinned) return
	if (event.target.closest(".buildingOverlay, .previewSource")) return
	closePreview()
}
watch(game, () => { closePreview(); closeBuilding() })
onMounted(() => {
	window.addEventListener("keydown", closeInspectionOnEscape)
	window.addEventListener("click", closeInspectionOnClick)
})
onBeforeUnmount(() => {
	closePreview()
	closeBuilding()
	window.removeEventListener("keydown", closeInspectionOnEscape)
	window.removeEventListener("click", closeInspectionOnClick)
})

// ---- building hover: zoom to 2.5x + clickable action hotspots ----
const hovered = ref(null)
let hoverTimer = null
let buildingDelay = null

function closeBuilding() {
	clearTimeout(buildingDelay)
	clearTimeout(hoverTimer)
	hovered.value = null
}
function enterBuilding(name) {
	clearTimeout(hoverTimer)
	clearTimeout(buildingDelay)
	if (hovered.value === name) return
	buildingDelay = setTimeout(() => { hovered.value = name }, 200)
}
function leaveBuilding() {
	clearTimeout(buildingDelay)
	clearTimeout(hoverTimer)
	hoverTimer = setTimeout(() => {
		hovered.value = null
	}, 250)
}

const hoveredBuilding = computed(() => {
	const name = hovered.value
	if (!name || !game.value) return null
	const tile = buildingTiles.value.find((t) => t.name === name)
	if (!tile) return null
	const inter = map.buildingInteraction(name, g(), store.actions)
	const focusableInter = inter && (inter.mode !== "adjacent" || focusedLiveActions.value.includes(ActionType.USE_ADJACENT_BUILDING)) ? inter : null
	const r = tile.rect
	const building = tile.building
	const regions = actable.value && focusableInter ? map.buildingActionRegions(building, r, focusableInter, g()).map((region) => ({ ...region, name, mode: focusableInter.mode })) : []
	const bonusActions = actable.value && focusableInter ? map.buildingBonusActions(name, g(), store.actions) : []
	const bonusCrop = bonusActions.length ? bonusCropFor(name) : null
	const bonus = bonusCrop ? {
		name,
		...bonusCrop,
		actions: bonusActions,
		affordable: bonusActions.some((action) => map.canAffordAction(g(), action)),
		blocked: bonusActions.every((action) => map.certificateGainBlocked(g(), action)),
		mode: "activate",
	} : null
	// Single auxiliary action badge for this building, if applicable.
	const singleAux = singleAuxDestinations.value.has(name) ? { x: r.x + r.w - 18, y: r.y + 1 } : null
	// Route step numbers that fall on this building (e.g. "#2 ($2)").
	const buildingRouteSteps = routeSteps.value.filter((s) => s.key.startsWith(name + "-"))
	return {
		name,
		building,
		hand: tile.hand,
		fee: tile.fee,
		owner: tile.owner,
		rect: r,
		img: tile.img,
		bonus,
		singleAux,
		routeSteps: buildingRouteSteps,
		// Pieces standing on the tile ride along with the zoom, so the cattleman
		// does not vanish behind the enlarged building.
		ranchers: ranchers.value.filter((rn) => rn.loc === name),
		// The zoomed tile covers the board's own border, so it redraws it:
		// light green while the spot would be lit under the mouse (a clickable
		// target or part of the shown route), black otherwise.
		active: moveRoute.value.has(name) || candidatesFor(name).length > 0 || !!focusableInter,
		mode: focusableInter ? focusableInter.mode : null,
		regions,
		...zoomTransform(r, 2.5),
	}
})

/** The on-board bonus hotspot is replaced by the zoomed copy while its building is enlarged. */
const visibleBuildingBonuses = computed(() => {
	const zoomedName = hovered.value
	return buildingBonuses.value.filter((bonus) => bonus.name !== zoomedName)
})

function runHotspot(opt, name, mode) {
	if (!actable.value) return
	if (map.certificateGainBlocked(g(), opt)) {
		store.gameMessages.successPos = null
		store.gameMessages.errorText = t("row.errors.NO_SPACE_FOR_CERTIFICATE")
		return
	}
	if (mode === "activate") store.focusedBuildingAction = { location: name, action: opt }
	if (mode === "adjacent") {
		controller.perform({ type: ActionType.USE_ADJACENT_BUILDING, location: name })
		return
	}
	if (opt !== ActionType.MOVE && map.MOVE_FAMILY.includes(opt)) {
		const options = map.trailMoveTargets(g(), opt)
		// Nothing to choose between: take the only spot straight away.
		if (options.length < 2) {
			if (options.length === 1) controller.perform({ type: opt, steps: options[0].steps })
			return
		}
		store.selectAction(opt)
		return
	}
	// The auxiliary wrapper opens a choice on the player board; focus it first so
	// the auxiliary rows do not light up before the player picks that region.
	if (opt === ActionType.SINGLE_AUXILIARY_ACTION || opt === ActionType.SINGLE_OR_DOUBLE_AUXILIARY_ACTION) {
		store.selectAction(opt)
		return
	}
	// Drawing from the cattle deck is done on the draw pile; focus it first.
	if (opt === ActionType.DRAW_2_CATTLE_CARDS) {
		store.selectAction(opt)
		return
	}
	// Actions that need a further choice are armed; the board/top choosers finish them.
	if (map.NEEDS_PARAMS.has(opt) || map.engineMoveRange(opt, g())) {
		store.selectAction(opt)
		return
	}
	controller.perform(DRAW_ACTIONS.has(opt) ? { type: opt, upTo: true } : { type: opt })
}

function clickBuildingRegion(region, mode = region.mode, event = null) {
	if (!region.affordable) return
	if (region.blocked) {
		store.gameMessages.successPos = null
		store.gameMessages.errorText = t("row.errors.NO_SPACE_FOR_CERTIFICATE")
		return
	}
	// The cattle market is run from the panel below the board; no map chooser needed.
	if (region.actions.some((a) => a === ActionType.BUY_CATTLE || a === ActionType.DRAW_2_CATTLE_CARDS)) {
		store.gameMessages.successText = t("row.cattleMarket.seeBelowBoard")
		store.gameMessages.successPos = event ? { x: event.clientX, y: event.clientY } : null
		return
	}
	store.gameMessages.successPos = null
	if (region.actions.length === 1) {
		runHotspot(region.actions[0], region.name, mode)
		return
	}
	const pos = center(region.name)
	if (!pos) return
	chooser.value = {
		x: pos.cx,
		y: pos.cy,
		cands: region.actions.map((action) => ({
			label: view.humanizeAction(action),
			enabled: map.canAffordAction(g(), action),
			blocked: map.certificateGainBlocked(g(), action),
			run: () => runHotspot(action, region.name, mode),
		})),
	}
}

// ---- top-layer clickable borders (drawn last so they are never covered) ----
const hitTargets = computed(() => {
	if (!game.value || !actable.value) return []
	const out = []
	for (const l of trailLocations.value) {
		const hasTargets = candidatesFor(l.name).length > 0
		const building = map.buildingInteraction(l.name, g(), store.actions)
		if (!hasTargets && !building) continue
		// The printed regions are the click surface; a bare building outline would
		// add a non-action highlight and, when unfocused, a dead click target.
		if (building && !hasTargets) continue
		out.push({ key: "loc:" + l.name, type: "location", name: l.name, singleAux: singleAuxDestinations.value.has(l.name), tone: locationTone(l.name), x: l.rect.x, y: l.rect.y, w: l.rect.w, h: l.rect.h, rx: 2, transform: null })
	}
	for (const c of cityGroups.value) {
		const deliverable = deliverableCities.value.has(c.city)
		if (!deliverable && !branchletBigTowns.value.has(c.city)) continue
		out.push({ key: "city:" + c.city, type: "city", idx: c.idx, city: c.city, tone: deliverable ? null : "disabled", x: c.pos.rect.x, y: c.pos.rect.y, w: 52, h: 50, rx: 2, transform: null })
	}
	if (focusedLiveActions.value.includes(ActionType.TAKE_BONUS_STATION_MASTER)) {
		const ny = cityGroups.value.find((c) => c.city === "NEW_YORK_CITY")
		if (ny) out.push({ key: "city:bonus", type: "bonus", x: ny.pos.rect.x, y: ny.pos.rect.y, w: 52, h: 50, rx: 2, transform: null })
	}
	// Rails to the North: towns the player may put a branchlet on.
	if (focusedLiveActions.value.includes(ActionType.PLACE_BRANCHLET)) {
		const allowed = new Set(g().getRailroadTrack().possibleTowns(g().currentPlayer))
		for (const [name, sp] of Object.entries(RTTN_TOWN_SPOTS)) {
			if (!allowed.has(name)) continue
			out.push({ key: "town:" + name, type: "town", name, x: sp.x, y: sp.y - shift.value, w: 36, h: 36, rx: 2, transform: null })
		}
	}
	for (const sr of SPACE_RECTS) {
		if (!reachableSpaces.value.has(sr.space)) continue
		out.push({ key: "space:" + sr.space, type: "space", space: sr.space, x: 0, y: 0, w: sr.w, h: sr.h, rx: 3, transform: `translate(${sr.x},${sr.y}) ${sr.transform ?? ""}` })
	}
	for (const f of foresightTiles.value) {
		if (!foresightActive.value[f.slot.col] || f.selectable === false) continue
		out.push({ key: "fs:" + f.slot.col + "-" + f.slot.row, type: "foresight", col: f.slot.col, row: f.slot.row, x: f.slot.x, y: f.slot.y, w: 33, h: 39, rx: 3, transform: null })
	}
	return out
})

function targetLabel(target) {
	let label
	if (target.type === "location") label = target.name
	else if (target.type === "city") label = target.city
	else if (target.type === "space") label = target.space
	else if (target.type === "town") label = target.name
	else if (target.type === "foresight") label = `${target.col + 1}-${target.row + 1}`
	else if (target.type === "bonus") label = "NEW_YORK_CITY"
	else label = target.key
	return target.singleAux ? `${label} — ${t("row.actions.buttons.SINGLE_AUXILIARY_ACTION")}` : label
}

function clickTarget(t) {
	if (t.type === "location") clickLocation(t.name)
	else if (t.type === "city") clickCity(t.idx, t.city)
	else if (t.type === "bonus") clickBonusStationMasters()
	else if (t.type === "space") clickSpace(t.space)
	else if (t.type === "foresight") clickForesight(t.col, t.row)
	else if (t.type === "town") clickTown(t.name)
}

/** Rails to the North: drop a branchlet on the clicked town. */
function clickTown(name) {
	if (!game.value || !actable.value) return
	controller.perform({ type: ActionType.PLACE_BRANCHLET, town: name })
}

/** Hovering a spot: zoom the building and light the route to it. */
function hoverLocation(name) {
	enterBuilding(name)
	hoveredMove.value = moveTargets.value.has(name) ? name : null
}

function unhoverLocation(name) {
	// Don't clear hoveredMove here; it persists while a move is being planned
	// so that route steps remain visible on zoomed tiles along the route.
	leaveBuilding()
}

function enterLocation(name, immediate = false) {
	enterBuilding(name)
	const hazard = hazardTiles.value.find((tile) => tile.name === name)
	const outlaw = teepeeTiles.value.find((tile) => tile.name === name)
	if (hazard || outlaw) { inspectArtwork(hazard ? "hazard" : "outlaw", hazard || outlaw, immediate); return }
	const vacant = trailLocations.value.find((location) => location.name === name && location.vacant)
	if (vacant) inspectArtwork("vacant", vacant, immediate)
}
function enterTarget(t) {
	if (t.type === "foresight") {
		const tile = foresightTiles.value.find((tile) => tile.slot.col === t.col && tile.slot.row === t.row)
		if (tile) inspectArtwork("foresight", tile)
	}
	if (t.type === "location") { hoverLocation(t.name); enterLocation(t.name) }
	if (t.type === "city") {
		const city = cityGroups.value.find((city) => city.city === t.city)
		if (city) inspectArtwork("city", city)
	}
}

function leaveTarget(t) {
	leavePreview()
	if (t.type === "location") unhoverLocation(t.name)
	else leaveBuilding()
}
</script>

<template>
	<div id="trailBoard" v-if="game">
		<svg :viewBox="`0 -20 800 ${rttn ? 1015 : 820}`">
			<defs>
				<symbol id="singleAuxIcon" viewBox="0 0 17 17">
					<circle cx="8" cy="8" r="7" fill="#606060" stroke="#ff2525" stroke-width="2" />
					<image :href="view.getImage('icon-auxiliary')" x="2.5" y="2.5" width="11" height="11" />
					<text x="15.75" y="15.5" text-anchor="end" fill="white" stroke="#242424" stroke-width="1.5" paint-order="stroke" font-size="7.5" font-weight="bold">×1</text>
				</symbol>
			</defs>
			<image :href="board" x="0" :y="shift" width="800" height="800" />
			<image v-if="rttn" :href="rttnStrip" x="0" y="0" width="800" height="250" />

			<g :transform="`translate(0 ${shift})`">
				<g v-if="arrows.length" class="trailArrows" aria-hidden="true">
					<path v-for="(arrow, i) in arrows" :key="i" d="M -7 -7 L 4 0 L -7 7 L -4 0 Z" :transform="`translate(${arrow.x} ${arrow.y}) rotate(${arrow.angle})`" />
				</g>
				<!-- foresights -->
				<g v-for="f in foresightTiles" :key="'fs' + f.slot.col + '-' + f.slot.row" class="foresight previewSource" role="button" tabindex="0" :aria-label="`${f.slot.col + 1}-${f.slot.row + 1}`" @mouseenter="inspectArtwork('foresight', f)" @mouseleave="leavePreview" @click="inspectArtwork('foresight', f, true)" @keydown.enter.prevent="inspectArtwork('foresight', f, true)" @keydown.space.prevent="inspectArtwork('foresight', f, true)">
					<image :href="f.img" :x="f.slot.x" :y="f.slot.y" width="33" height="39" />
					<text v-if="f.points" :x="f.slot.x + 21" :y="f.slot.y + 33" class="points">{{ f.points }}</text>
				</g>

				<!-- delivery cities -->
				<g v-for="c in cityGroups" :key="'city' + c.city" class="cityGroup previewSource" role="button" tabindex="0" :aria-label="c.city" @mouseenter="inspectArtwork('city', c)" @mouseleave="leavePreview" @click="inspectArtwork('city', c, true)" @keydown.enter.prevent="inspectArtwork('city', c, true)" @keydown.space.prevent="inspectArtwork('city', c, true)">
					<circle v-for="(d, i) in c.discs" :key="i" :class="'disc ' + d.color" :cx="d.cx" :cy="d.cy" r="11" />
					<rect class="city" :x="c.pos.rect.x" :y="c.pos.rect.y" width="52" height="50" rx="2" ry="2" />
					<g v-if="cityDelivery(c.city)" class="cityDelivery">
						<title>{{ t('row.map.cityDelivery', cityDelivery(c.city)) }}</title>
						<text :x="c.pos.disc.cx" :y="c.pos.disc.cy - 5" text-anchor="middle" class="transport">{{ cityDelivery(c.city).transport ? '-' + cityDelivery(c.city).transport : '0' }}</text>
						<text :x="c.pos.disc.cx" :y="c.pos.disc.cy + 4" text-anchor="middle" class="net">{{ cityDelivery(c.city).net >= 0 ? '+' : '' }}{{ cityDelivery(c.city).net }}</text>
					</g>
				</g>

				<!-- railroad track spaces -->
				<g v-for="sr in SPACE_RECTS" :key="'space' + sr.space" :transform="`translate(${sr.x},${sr.y}) ${sr.transform ?? ''}`">
					<rect class="space" rx="3" ry="3" :width="sr.w" :height="sr.h" />
				</g>
				<g v-for="e in engines" :key="'eng' + e.rect.space" :transform="`translate(${e.rect.x},${e.rect.y}) ${e.rect.transform ?? ''}`">
					<circle v-for="(p, i) in e.players" :key="p" :class="'engine ' + (colorByPlayer[p] ?? 'red')" cx="8" :cy="8 + i * 11" r="7" />
				</g>

				<!-- stations -->
				<g
					v-for="st in stations"
					:key="'station' + st.i"
					class="stationGroup previewSource"
					:class="{ selectable: stationClickable(st.i), unaffordable: stationUnaffordable(st.i) }"
					:tabindex="stationClickable(st.i) ? 0 : undefined"
					:role="stationClickable(st.i) ? 'button' : undefined"
					:aria-label="t('row.actions.buttons.UPGRADE_STATION')"
					@mouseenter="inspectArtwork('station', st)"
					@mouseleave="leavePreview"
					@click="clickStationGroup(st)"
					@keydown.enter.prevent="clickStationGroup(st)"
					@keydown.space.prevent="clickStationGroup(st)"
				>
					<rect class="station" :x="st.pos.x" :y="st.pos.y" width="33" height="33" rx="6" ry="6" />
					<circle v-for="(d, i) in st.discs" :key="i" :class="'disc ' + d.color" :cx="d.cx" :cy="d.cy" r="11" />
					<image v-if="st.masterImg && st.masterPos" :href="st.masterImg" :x="st.masterPos.x" :y="st.masterPos.y" width="33" height="39" />
					<image v-if="st.workerImg && st.masterPos" :href="st.workerImg" :x="st.masterPos.x" :y="st.masterPos.y" width="33" height="39" />
				</g>

				<!-- job market -->
				<g
					v-for="w in jobWorkers"
					:key="'jm' + w.key"
					class="workerGroup"
					:class="{ hireable: w.hireable }"
					:tabindex="w.hireable ? 0 : undefined"
					:role="w.hireable ? 'button' : undefined"
					:aria-label="view.humanizeAction(ActionType.HIRE_WORKER)"
					@click="clickWorker(w.row, w.worker)"
					@keydown.enter.prevent="clickWorker(w.row, w.worker)"
					@keydown.space.prevent="clickWorker(w.row, w.worker)"
				>
					<image :href="w.img" :x="w.x" :y="w.y" width="33" height="39" />
					<rect class="hireOutline" :x="w.x" :y="w.y" width="33" height="39" rx="4" ry="4" />
				</g>
				<image v-if="jobToken" :href="jobToken.img" :x="jobToken.x" :y="jobToken.y" width="30" height="30" />

				<!-- trail tiles -->
				<g class="buildings">
					<g v-for="b in buildingTiles" :key="'b' + b.name">
						<image :href="b.img" :x="b.rect.x" :y="b.rect.y" :width="b.rect.w" :height="b.rect.h" />
						<text :x="b.rect.x - 3" :y="b.rect.y + 12" text-anchor="end" class="buildingId">{{ b.building }}</text>
						<g v-if="b.fee" class="buildingFee" @mouseenter="enterBuilding(b.name)" @mouseleave="leaveBuilding">
							<OriginalFeeHand :hand="b.hand" :x="b.rect.x + b.rect.w - 62" :y="b.rect.y - 30" :width="b.hand === 'BOTH' ? 48 : 40" height="44" />
							<text :x="b.rect.x + b.rect.w - 20" :y="b.rect.y - 2" class="buildingId feeValue">{{ b.fee }}</text>
						</g>
					</g>
				</g>
				<g class="hazards">
					<image v-for="h in hazardTiles" :key="'hz' + h.name" :href="h.img" :x="h.rect.x" :y="h.rect.y" width="33" height="39" />
					<text v-for="h in hazardTiles" :key="'hzp' + h.name" class="points" :x="h.rect.x + 21" :y="h.rect.y + 33">{{ h.points }}</text>
				</g>
				<g class="teepees">
					<image v-for="t in teepeeTiles" :key="'tp' + t.name" :href="t.img" :x="t.rect.x" :y="t.rect.y" width="33" height="39" />
					<text v-if="tradeWithTribesActive" v-for="t in teepeeTiles" :key="'tpv' + t.name" class="teepeeValue" :x="t.rect.x + 16.5" :y="t.rect.y + 12" text-anchor="middle">{{ t.value }}</text>
				</g>

				<!-- location hit-rects: hover any location to peek at buildings (click handled by the top layer) -->
				<rect
					v-for="l in trailLocations"
					:key="l.name"
					class="location"
					:class="{ building: l.building, previewSource: l.inspectable }"
					:x="l.rect.x"
					:y="l.rect.y"
					:width="l.rect.w"
					:height="l.rect.h"
					rx="2"
					ry="2"
					:role="l.inspectable ? 'button' : undefined"
					:tabindex="l.inspectable ? 0 : undefined"
					:aria-label="l.name"
					@mouseenter="enterLocation(l.name)"
					@mouseleave="leaveBuilding(); leavePreview()"
					@click="enterLocation(l.name, true)"
					@keydown.enter.prevent="enterLocation(l.name, true)"
					@keydown.space.prevent="enterLocation(l.name, true)"
				>
					<title>{{ l.name }}</title>
				</rect>

				<!-- cattle market price track along the bottom edge -->
				<rect
					class="priceTrack previewSource"
					:x="priceTrack.x"
					:y="priceTrack.y"
					:width="priceTrack.w"
					:height="priceTrack.h"
					role="button"
					tabindex="0"
					:aria-label="t('row.cattleMarket.priceTrack')"
					@mouseenter="inspectArtwork('price')"
					@mouseleave="leavePreview"
					@click="inspectArtwork('price', null, true)"
					@keydown.enter.prevent="inspectArtwork('price', null, true)"
					@keydown.space.prevent="inspectArtwork('price', null, true)"
				/>

				<!-- ranchers -->
				<g class="ranchers">
					<g v-for="r in ranchers" :key="'r' + r.player">
						<circle class="rancherHalo" :cx="r.x" :cy="r.y" :r="RANCHER_HALO_RADIUS" />
						<circle :class="'rancher ' + r.color" :cx="r.x" :cy="r.y" :r="RANCHER_RADIUS" />
					</g>
				</g>

				<!-- Rails to the North: medium town tiles and branchlets on the strip -->
				<g v-if="rttn" class="mediumTownTiles">
					<image v-for="t in mediumTownTiles" :key="'mt' + t.name" :href="t.tileImg" :x="t.x" :y="t.y" width="36" height="36" />
				</g>
				<g v-if="rttn" class="branchlets">
					<circle v-for="(m, i) in branchletMarkers" :key="'bl' + i" :class="'disc ' + m.color" :cx="m.cx" :cy="m.cy" r="7" />
				</g>

				<!-- clickable-target borders, drawn on top so they never get covered -->
				<g class="hitLayer">
					<rect
						v-for="target in hitTargets"
						:key="target.key"
						:class="target.tone ? 'hit ' + target.tone : 'hit'"
						:x="target.x"
						:y="target.y"
						:width="target.w"
						:height="target.h"
						:rx="target.rx"
						:ry="target.rx"
						:transform="target.transform || undefined"
						tabindex="0"
						role="button"
						:aria-label="targetLabel(target)"
						@mouseenter="enterTarget(target)"
						@mouseleave="leaveTarget(target)"
						@click="clickTarget(target)"
						@keydown.enter.prevent="clickTarget(target)"
						@keydown.space.prevent="clickTarget(target)"
					/>
				</g>

				<!-- history/replay highlight overlay -->
				<g v-if="historyProjections.length" class="historyOverlay" aria-hidden="true">
					<rect v-for="rect in historyProjections" :key="rect.key" class="historyHighlightRect" :x="rect.x" :y="rect.y" :width="rect.w" :height="rect.h" :transform="rect.transform || undefined" rx="3" ry="3" />
				</g>

				<!-- phase B warning: stopping here only allows one single auxiliary action -->
				<g v-if="singleAuxBadges.length" class="singleAuxBadges" aria-hidden="true">
					<g v-for="b in singleAuxBadges" :key="'aux-' + b.name" :transform="`translate(${b.x},${b.y})`">
						<use href="#singleAuxIcon" width="17" height="17" />
						<title>{{ b.name }} — {{ t('row.actions.buttons.SINGLE_AUXILIARY_ACTION') }}</title>
					</g>
				</g>
				<polygon
					v-for="(region, index) in activeBuildingRegions"
					:key="'building-region-' + region.name + '-' + index"
					class="hotspot originalHotspot"
					:class="{ disabled: !region.affordable, blocked: region.blocked }"
					:points="region.points"
					tabindex="0"
					role="button"
					:aria-label="region.actions.map((a) => view.humanizeAction(a)).join(', ')"
					@mouseenter="enterBuilding(region.name)"
					@mouseleave="leaveBuilding"
					@click.stop="clickBuildingRegion(region, region.mode, $event)"
					@keydown.enter.prevent="clickBuildingRegion(region)"
					@keydown.space.prevent="clickBuildingRegion(region)"
				/>

				<!-- the location bonus printed outside the building's action panels -->
				<rect
					v-for="bonus in visibleBuildingBonuses"
					:key="'bonus-' + bonus.name"
					class="hotspot"
					:class="{ disabled: !bonus.affordable, blocked: bonus.blocked }"
					:x="bonus.x"
					:y="bonus.y"
					:width="bonus.w"
					:height="bonus.h"
					role="button"
					tabindex="0"
					:aria-label="bonus.actions.map((a) => view.humanizeAction(a)).join(', ')"
					@mouseenter="enterBuilding(bonus.name)"
					@mouseleave="leaveBuilding"
					@click.stop="clickBuildingRegion(bonus, bonus.mode, $event)"
					@keydown.enter.prevent="clickBuildingRegion(bonus)"
					@keydown.space.prevent="clickBuildingRegion(bonus)"
				/>

				<!-- hovered token / city / station: zoomed in place like the buildings -->
				<transition name="buildingZoom">
					<g v-if="preview" :key="preview.kind + preview.key" class="buildingOverlay artZoom" :style="{ transformOrigin: preview.origin }" role="img" :aria-label="preview.label" @mouseenter="holdPreview(); previewHovered = true" @mouseleave="leavePreview" @click.stop="clickPreview">
						<g :transform="preview.transform">
							<svg :x="preview.mapRect.x" :y="preview.mapRect.y" :width="preview.mapRect.w" :height="preview.mapRect.h" :viewBox="`${preview.rect.x} ${preview.rect.y} ${preview.rect.w} ${preview.rect.h}`">
								<image :href="preview.href" :width="preview.sourceWidth" :height="preview.sourceHeight" />
								<image v-for="(image, i) in preview.images" :key="i" :href="image.href" :x="image.x" :y="image.y" :width="image.w" :height="image.h" />
								<circle v-for="(disc, i) in preview.circles" :key="'d' + i" :class="'disc ' + disc.color" :cx="disc.cx" :cy="disc.cy" r="11" />
								<text v-if="preview.points" class="points" :x="preview.points.x" :y="preview.points.y">{{ preview.points.value }}</text>
							</svg>
							<use v-if="preview.singleAux" href="#singleAuxIcon" :x="preview.singleAux.x" :y="preview.singleAux.y" width="17" height="17" />
							<text v-if="preview.teepeeValue" class="teepeeValue" :x="preview.teepeeValue.x" :y="preview.teepeeValue.y" :transform="`translate(${preview.teepeeValue.x} ${preview.teepeeValue.y}) scale(${(1 + preview.scale) / (2 * preview.scale)}) translate(${-preview.teepeeValue.x} ${-preview.teepeeValue.y})`" text-anchor="middle">{{ preview.teepeeValue.value }}</text>
							<text v-for="s in preview.routeSteps" :key="s.key" :x="s.cx" :y="s.cy" :transform="`translate(${s.cx} ${s.cy}) scale(${(1 + preview.scale) / (2 * preview.scale)}) translate(${-s.cx} ${-(s.cy)})`" text-anchor="middle" class="routeNumber">{{ s.label }}</text>
							<rect class="buildingOutline previewOutline" :class="{ active: preview.active, over: preview.active && previewHovered }" :x="preview.mapRect.x" :y="preview.mapRect.y" :width="preview.mapRect.w" :height="preview.mapRect.h" rx="2" ry="2" style="stroke-width: 2" />
							<rect v-if="preview.highlight" class="previewHighlight" :class="{ over: previewHovered }" :x="preview.highlight.x" :y="preview.highlight.y" :width="preview.highlight.w" :height="preview.highlight.h" rx="2" ry="2" />
							<g v-if="preview.delivery" class="cityDelivery">
								<title>{{ t('row.map.cityDelivery', preview.delivery) }}</title>
								<text :x="preview.disc.cx" :y="preview.disc.cy - 5" text-anchor="middle" class="transport">{{ preview.delivery.transport ? '-' + preview.delivery.transport : '0' }}</text>
								<text :x="preview.disc.cx" :y="preview.disc.cy + 4" text-anchor="middle" class="net">{{ preview.delivery.net >= 0 ? '+' : '' }}{{ preview.delivery.net }}</text>
							</g>
						</g>
					</g>
				</transition>

				<!-- hovered building: zoomed, with action hotspots -->
				<transition name="buildingZoom">
					<g
						v-if="hoveredBuilding"
						:key="hoveredBuilding.name"
						class="buildingOverlay"
						role="button"
						tabindex="0"
						:aria-label="hoveredBuilding.name"
						@mouseenter="hoverLocation(hoveredBuilding?.name)"
						@mouseleave="unhoverLocation(hoveredBuilding?.name)"
						@click="clickLocation(hoveredBuilding?.name)"
						@keydown.enter.prevent="clickLocation(hoveredBuilding?.name)"
						@keydown.space.prevent="clickLocation(hoveredBuilding?.name)"
					>
						<g :transform="hoveredBuilding.transform">
							<image :href="hoveredBuilding.img" :x="hoveredBuilding.rect.x" :y="hoveredBuilding.rect.y" :width="hoveredBuilding.rect.w" :height="hoveredBuilding.rect.h" />
							<use v-if="hoveredBuilding.singleAux" href="#singleAuxIcon" :x="hoveredBuilding.singleAux.x" :y="hoveredBuilding.singleAux.y" width="17" height="17" />
							<OriginalFeeHand v-if="hoveredBuilding.fee" :hand="hoveredBuilding.hand" :x="hoveredBuilding.rect.x + hoveredBuilding.rect.w - 62" :y="hoveredBuilding.rect.y - 34" :width="hoveredBuilding.hand === 'BOTH' ? 48 : 40" height="44" />
							<text v-if="hoveredBuilding.fee" :x="hoveredBuilding.rect.x + hoveredBuilding.rect.w - 20" :y="hoveredBuilding.rect.y - 6" class="buildingId feeValue">{{ hoveredBuilding.fee }}</text>
							<g v-for="r in hoveredBuilding.ranchers" :key="'rn' + r.player">
								<circle class="rancherHalo" :cx="r.x" :cy="r.y" :r="RANCHER_HALO_RADIUS" />
								<circle :class="'rancher ' + r.color" :cx="r.x" :cy="r.y" :r="RANCHER_RADIUS" />
							</g>
							<rect
								class="buildingOutline"
								:class="{ active: hoveredBuilding.active }"
								:style="{ stroke: hoveredBuilding.active ? '#90ee90' : hoveredBuilding.owner }"
								:x="hoveredBuilding.rect.x"
								:y="hoveredBuilding.rect.y"
								:width="hoveredBuilding.rect.w"
								:height="hoveredBuilding.rect.h"
								rx="2"
								ry="2"
							/>

							<!-- The location bonus printed outside the building tile must ride with the zoom. -->
							<svg
								v-if="hoveredBuilding.bonus"
								:x="hoveredBuilding.bonus.x"
								:y="hoveredBuilding.bonus.y"
								:width="hoveredBuilding.bonus.w"
								:height="hoveredBuilding.bonus.h"
								:viewBox="`${hoveredBuilding.bonus.x} ${hoveredBuilding.bonus.y} ${hoveredBuilding.bonus.w} ${hoveredBuilding.bonus.h}`"
							>
								<image :href="board" x="0" y="0" width="800" height="800" />
							</svg>
							<rect
								v-if="hoveredBuilding.bonus"
								class="hotspot"
								:class="{ disabled: !hoveredBuilding.bonus.affordable, blocked: hoveredBuilding.bonus.blocked }"
								:x="hoveredBuilding.bonus.x"
								:y="hoveredBuilding.bonus.y"
								:width="hoveredBuilding.bonus.w"
								:height="hoveredBuilding.bonus.h"
								tabindex="0"
								role="button"
								:aria-label="hoveredBuilding.bonus.actions.map((a) => view.humanizeAction(a)).join(', ')"
								@click.stop="clickBuildingRegion(hoveredBuilding.bonus, hoveredBuilding.bonus.mode, $event)"
								@keydown.enter.prevent="clickBuildingRegion(hoveredBuilding.bonus)"
								@keydown.space.prevent="clickBuildingRegion(hoveredBuilding.bonus)"
							/>

							<polygon
								v-for="(region, index) in hoveredBuilding.regions"
								:key="index"
								class="hotspot"
								:class="{ disabled: !region.affordable, blocked: region.blocked }"
								:points="region.points"
								tabindex="0"
								role="button"
								:aria-label="region.actions.map((a) => view.humanizeAction(a)).join(', ')"
								@click.stop="clickBuildingRegion(region, region.mode, $event)"
								@keydown.enter.prevent="clickBuildingRegion(region)"
								@keydown.space.prevent="clickBuildingRegion(region)"
							/>
							<!-- Route step numbers go last so another player's disc can never cover them. -->
							<text v-for="s in hoveredBuilding.routeSteps" :key="s.key" :x="s.cx" :y="s.cy" :transform="`translate(${s.cx} ${s.cy}) scale(${(1 + hoveredBuilding.scale) / (2 * hoveredBuilding.scale)}) translate(${-s.cx} ${-(s.cy)})`" text-anchor="middle" class="routeNumber">{{ s.label }}</text>
						</g>
					</g>
				</transition>

				<!-- steps of the hovered move, numbered so the route reads at a glance -->
				<g v-if="visibleRouteSteps.length" class="routeNumbers">
					<text v-for="s in visibleRouteSteps" :key="s.key" :x="s.cx" :y="s.cy" text-anchor="middle">{{ s.label }}</text>
				</g>
			</g>
		</svg>

		<div
			v-if="chooser"
			class="chooser"
			:class="{ tiled: chooser.cands.some((c) => c.img) }"
			:style="{ left: (chooser.x / 800) * 100 + '%', top: ((chooser.y + shift) / (rttn ? 1035 : 840)) * 100 + '%' }"
		>
			<template v-for="(c, i) in chooser.cands" :key="i">
				<img v-if="c.img" class="cand" :class="c.enabled === false ? 'disabled' : 'enabled'" :src="c.img" :title="c.label" :alt="c.label" draggable="false" :role="c.enabled === false ? undefined : 'button'" :tabindex="c.enabled === false ? undefined : 0" :aria-disabled="c.enabled === false ? 'true' : undefined" @click="choose(c)" @keydown.enter.prevent="choose(c)" @keydown.space.prevent="choose(c)" />
				<button v-else class="actionsLineButton" :class="{ blocked: c.blocked }" :disabled="c.enabled === false" @click="choose(c)">{{ c.label }}</button>
			</template>
			<button class="actionsLineButton cancel" @click="chooser = null">{{ t('panels.cancel') }}</button>
		</div>

		<!-- Stop the walk early: anchored to the spot the plan has reached. -->
		<div
			v-if="stayHereAt"
			class="stayHere"
			role="button"
			tabindex="0"
			:aria-label="t('row.map.stayHere')"
			:style="{ left: (stayHereAt.cx / 800) * 100 + '%', top: ((stayHereAt.cy + shift + 20) / (rttn ? 1015 : 820)) * 100 + '%' }"
			@click="controller.commitMove(store.plannedSteps)"
			@keydown.enter.prevent="controller.commitMove(store.plannedSteps)"
			@keydown.space.prevent="controller.commitMove(store.plannedSteps)"
		>
			{{ t('row.map.stayHere') }}<span class="arrow">▼</span>
		</div>
		<div v-if="singleAuxDestinations.size" class="singleAuxLegend" role="note">
			<svg width="20" height="20" aria-hidden="true"><use href="#singleAuxIcon" width="20" height="20" /></svg>
			<span>{{ t('row.actions.buttons.SINGLE_AUXILIARY_ACTION') }}</span>
		</div>
	</div>
</template>

<style scoped>
.location.building, .location.previewSource, .priceTrack { cursor: zoom-in; }
.foresight:focus-visible, .cityGroup:focus-visible, .location:focus-visible, .buildingOverlay:focus-visible { outline: 2px solid #177daf; outline-offset: 2px; }
.priceTrack { fill: transparent; }

.buildingId.feeValue { font-size: 24px; }
.buildingId { font-size: 13px; font-weight: bold; fill: #181611; stroke: #fff9e0; stroke-width: 3px; paint-order: stroke; pointer-events: none; }

#trailBoard { position: relative; display: inline-block; margin: 8px; max-width: 100%; }
#trailBoard > svg { width: min(760px, 92vw); height: auto; display: block; }

.location {
	stroke-opacity: 1;
	stroke: #ffffff;
	stroke-width: 2;
	fill: rgb(0, 0, 0, 0.1);
	cursor: pointer;
}
.location:hover { stroke: black; }

.space {
	fill: rgb(0, 0, 0, 0.1);
	stroke: #ffffff;
	stroke-width: 1;
	cursor: pointer;
}
.space:hover { stroke: black; }

.city {
	fill: rgb(0, 0, 0, 0.01);
	stroke: #ffffff;
	stroke-width: 2;
	cursor: pointer;
}
.cityGroup:hover .city { stroke: black; }
/* Delivery numbers on the crest's empty disc spot: transport cost (red), net income (green). */
.cityDelivery text { font-size: 9px; font-weight: bold; paint-order: stroke; stroke: #ffffff; stroke-width: 1.5px; }
.cityDelivery .transport { fill: #cc0000; }
.cityDelivery .net { fill: #0a6c0a; }

.station {
	fill: rgb(0, 0, 0, 0.1);
	stroke: #ffffff;
	stroke-width: 2;
	cursor: default;
}
.stationGroup.selectable .station { cursor: pointer; }
.stationGroup:hover .station { stroke: black; }
.stationGroup.selectable .station { stroke: #ffd400; stroke-width: 4; }
.stationGroup.selectable:hover .station { stroke: #90ee90; stroke-width: 6; }
.stationGroup.selectable.unaffordable .station { stroke: orange; stroke-width: 4; }
.stationGroup.selectable.unaffordable:hover .station { stroke: orange; stroke-width: 6; }
.stationGroup:focus-visible .station,
.stationGroup.selectable.unaffordable:focus-visible .station { stroke: #177daf; stroke-width: 6; }

.foresight { cursor: pointer; }
.workerGroup { cursor: default; pointer-events: none; }
.workerGroup.hireable { cursor: pointer; pointer-events: all; }
.hireOutline { fill: transparent; stroke: none; pointer-events: none; }
.workerGroup.hireable .hireOutline { stroke: #ffd400; stroke-width: 4; }
.workerGroup.hireable:hover .hireOutline { stroke: #90ee90; stroke-width: 6; }
.workerGroup:focus-visible .hireOutline { stroke: #177daf; stroke-width: 6; }

/* Clickable targets: yellow border, cyan when more than one step away, light green on hover or on a shown route. */
.hit {
	fill: transparent;
	stroke: #ffd400;
	stroke-width: 6;
	cursor: pointer;
}
.hit.far { stroke: #00cfe0; }
.hit.disabled { stroke: orange; }
.hit.disabled:hover { stroke: orange; }
.hit.route { stroke: #90ee90; stroke-width: 7; }
.hit:hover { stroke: #90ee90; stroke-width: 7; }
.hit:focus-visible { stroke: #177daf; stroke-width: 7; }
.hitLayer { pointer-events: all; }

.trailArrows { pointer-events: none; fill: #ffd24a; stroke: #2f291c; stroke-width: 1.5px; stroke-linejoin: round; }

.points {
	fill: white;
	font-size: 10px;
	font-weight: bold;
	text-shadow: -1px -1px 0 #000, 1px 1px 0 #000;
	pointer-events: none;
}

.teepeeValue {
	fill: #ffe34a;
	font-size: 11px;
	font-weight: bold;
	paint-order: stroke;
	stroke: #242424;
	stroke-width: 2.5px;
	pointer-events: none;
}

.singleAuxBadges { pointer-events: none; }
.singleAuxLegend {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	justify-content: center;
	gap: 6px;
	margin: 2px 8px 6px;
	font-size: 13px;
	font-weight: bold;
	color: #8b0000;
}

.disc, .engine, .rancher { stroke: black; stroke-width: 0.5; }
/* White disc ring + dark outline so player pieces stand out on any tile artwork. */
.rancherHalo { fill: #ffffff; stroke: #1b1b1b; stroke-width: 1.5; pointer-events: none; }
.disc.red, .engine.red, .rancher.red { fill: red; }
.disc.blue, .engine.blue, .rancher.blue { fill: blue; }
.disc.yellow, .engine.yellow, .rancher.yellow { fill: yellow; }
.disc.white, .engine.white, .rancher.white { fill: #d9d9d9; }
.disc.green, .engine.green, .rancher.green { fill: green; }
.disc.orange, .engine.orange, .rancher.orange { fill: orange; }
.disc.purple, .engine.purple, .rancher.purple { fill: purple; }
.disc.black, .engine.black, .rancher.black { fill: black; }

/* Hovered-building action hotspots. The zoom grows out of the tile: transform-box
   makes the scale pivot on the overlay's own (already zoomed) box, whose centre is
   the tile's centre. */
.buildingOverlay {
	pointer-events: all;
	transform-box: fill-box;
	transform-origin: center;
	animation: buildingZoom 150ms ease-out;
}
/* Artwork previews contain a nested <svg>, so their box is not the zoomed spot's box;
   these pivot on the zoom centre set inline instead. */
.artZoom { transform-box: view-box; }
@keyframes buildingZoom {
	from { transform: scale(0.5); }
}
/* Mousing off plays that same zoom backwards, so the tile shrinks back into the board.
   Its own keyframes: a direction change on the finished zoom-in does not restart it. */
@keyframes buildingZoomOut {
	to { transform: scale(0.5); }
}
.buildingOverlay.buildingZoom-leave-active {
	animation: buildingZoomOut 150ms ease-out forwards;
}
/* Border of the 2x tile, drawn over its artwork so it is not lost behind it. */
.buildingOutline { fill: none; stroke: black; stroke-width: 6; pointer-events: none; }
.buildingOutline.active { stroke: #90ee90; }
/* The board's target border: yellow while the pointer is outside, green while it is on the zoom. */
.previewOutline.active { stroke: #ffd400; }
.previewOutline.active.over { stroke: #90ee90; }
.previewHighlight { fill: none; stroke: #ffd400; stroke-width: 2; pointer-events: none; }
.previewHighlight.over { stroke: #90ee90; }
.hotspot {
	fill: rgb(255, 255, 0, 0.32);
	stroke: #ffd400;
	stroke-width: 1.5;
	cursor: pointer;
}
.hotspot:hover { fill: rgb(144, 238, 144, 0.55); stroke: #90ee90; }
.hotspot:focus-visible { fill: rgb(144, 238, 144, 0.55); stroke: #177daf; stroke-width: 3; }
/* No dollars or no card to discard: orange, no hover state, click ignored. */
.hotspot.disabled { fill: rgb(255, 165, 0, 0.4); stroke: orange; cursor: default; }
.hotspot.disabled:hover { fill: rgb(255, 165, 0, 0.4); stroke: orange; }
/* No room on the certificate track: red, still clickable to explain why. */
.hotspot.blocked { fill: rgb(255, 0, 0, 0.35); stroke: #dc0000; }
.hotspot.blocked:hover { fill: rgb(255, 0, 0, 0.45); stroke: #dc0000; }
.hotspot.blocked:focus-visible { fill: rgb(255, 0, 0, 0.35); stroke: #177daf; stroke-width: 3; }

.chooser {
	position: absolute;
	transform: translate(-50%, 0);
	background: #fffde8;
	border: 1px solid #666;
	border-radius: 6px;
	padding: 4px;
	display: flex;
	flex-direction: column;
	gap: 2px;
	z-index: 10;
	box-shadow: 0 2px 6px rgba(0, 0, 0, 0.4);
}
.chooser .actionsLineButton { margin: 2px 0; white-space: nowrap; }
.chooser .actionsLineButton:disabled { opacity: 0.4; cursor: default; }

/* Numbered step markers on the route to the hovered destination, with its hand fee. */
.routeNumbers text, .routeNumber {
	fill: white;
	font-size: 14px;
	font-weight: bold;
	paint-order: stroke;
	stroke: black;
	stroke-width: 3px;
	pointer-events: none;
}

/* Stay Here bubble, hanging just above the spot the planned walk reached. */
.stayHere {
	position: absolute;
	transform: translate(-50%, -100%);
	background: #cfe8cf;
	border: 1px solid #333;
	border-radius: 6px;
	padding: 2px 8px 0;
	font-size: 12px;
	font-weight: bold;
	cursor: pointer;
	z-index: 6;
	box-shadow: 0 2px 4px rgba(0, 0, 0, 0.4);
	white-space: nowrap;
}
.stayHere:hover { background: #b7e0b7; }
.stayHere:focus-visible { outline: 2px solid #177daf; outline-offset: 2px; }
.stayHere .arrow { display: block; text-align: center; font-size: 11px; line-height: 10px; }
/* Building picker: tile images in a wrapped grid instead of a text list. */
.chooser.tiled { flex-direction: row; flex-wrap: wrap; width: 284px; }
.chooser .cand { box-sizing: border-box; width: 92px; height: 108px; padding: 0; border: 5px solid #000; border-radius: 6px; background: #fff; cursor: pointer; }
.chooser .cand.enabled { border-color: #ffd400; }
.chooser .cand.enabled:hover { border-color: #90ee90; }
.chooser .cand.disabled { opacity: 0.55; cursor: default; }
.chooser .actionsLineButton.blocked { border-color: #dc0000; background: #ffe8e8; color: #b00000; }
.chooser .actionsLineButton.blocked:hover { background: #ffd6d6; }
.chooser .cand:focus-visible { outline: 2px solid #177daf; outline-offset: 2px; }
.chooser.tiled .cancel { width: 100%; text-align: center; }

.historyOverlay { pointer-events: none; }
.historyHighlightRect {
	fill: rgba(255, 215, 0, 0.25);
	stroke: #ffd700;
	stroke-width: 3;
	animation: historyGlow 0.6s infinite alternate;
}
@keyframes historyGlow {
	to {
		opacity: 0.3;
	}
}
</style>
