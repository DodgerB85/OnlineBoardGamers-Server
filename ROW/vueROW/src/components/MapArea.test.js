import { expect, it } from "vitest"
import { createSSRApp } from "vue"
import { renderToString } from "vue/server-renderer"
import { createPinia, setActivePinia } from "pinia"
import MapArea from "./MapArea.vue"
import i18n from "../i18n"
import { useModelStore } from "../stores/ROWstore"
import { usePersonalStore } from "../stores/ROWpersonal"
import { ActionStack, ActionType, Game, JavaRandom, PossibleAction, defaultOptions } from "../js/ROWindex"
import { JOB_MARKET, TRAIL_SPOTS } from "../js/ROWmap"

it("keeps building action hotspots on their printed action panels", async () => {
	const pinia = createPinia()
	setActivePinia(pinia)
	const store = useModelStore()
	usePersonalStore().trainingGame = true
	const game = Game.start([{ name: "One", color: "RED", type: "HUMAN" }, { name: "Two", color: "BLUE", type: "HUMAN" }], defaultOptions("SECOND"), new JavaRandom(0))
	const location = game.getTrail().getLocation("FLOOD-RISK-1")
	location.building = { name: "G", player: null }
	game.getTrail().movePlayer(game.currentPlayer, location.name)
	game.state.actionStack = new ActionStack([game.activateLocation(location)])
	store.setGame(game)
	i18n.global.locale.value = "en"
	const html = await renderToString(createSSRApp(MapArea).use(pinia).use(i18n))
	const points = [...html.matchAll(/<polygon[^>]*class="hotspot originalHotspot[^>]*points="([^"]+)"/g)].map((match) => match[1])
	expect(points).toHaveLength(2)
	const source = TRAIL_SPOTS[location.name]
	// The hotspots stay on the lower action strip of the full tile.
	const [x, y] = points[0].split(" ")[0].split(",").map(Number)
	expect(x).toBeCloseTo(source.x + source.w * 32 / 376)
	expect(y).toBeCloseTo(source.y + source.h * 176 / 376)
	// The location bonus is printed away from the action panels and keeps its own hotspot.
	expect(html).toContain('class="hotspot" x="420" y="742" width="33" height="22"')
})

it("highlights the neutral building C certificate action red when the track is full", async () => {
	const pinia = createPinia()
	setActivePinia(pinia)
	const store = useModelStore()
	usePersonalStore().trainingGame = true
	const game = Game.start([{ name: "One", color: "RED", type: "HUMAN" }, { name: "Two", color: "BLUE", type: "HUMAN" }], defaultOptions(), new JavaRandom(0))
	const location = game.getTrail().getLocation("C")
	location.building = { name: "C", player: null }
	game.getTrail().movePlayer(game.currentPlayer, location.name)
	game.currentPlayerState().tempCertificates = game.currentPlayerState().getTempCertificateLimit()
	game.state.actionStack = new ActionStack([game.activateLocation(location)])
	store.setGame(game)
	i18n.global.locale.value = "en"
	const html = await renderToString(createSSRApp(MapArea).use(pinia).use(i18n))
	const classes = [...html.matchAll(/<polygon[^>]*class="([^"]*)"[^>]*>/g)].map((match) => match[1])
	expect(classes.filter((cls) => cls.includes("originalHotspot"))).toHaveLength(3)
	expect(classes.filter((cls) => cls.includes("blocked"))).toHaveLength(1)
})

it("puts player pieces on the building artwork with a contrast halo", async () => {
	const pinia = createPinia()
	setActivePinia(pinia)
	const store = useModelStore()
	usePersonalStore().trainingGame = true
	const game = Game.start([{ name: "One", color: "RED", type: "HUMAN" }, { name: "Two", color: "BLUE", type: "HUMAN" }], defaultOptions(), new JavaRandom(0))
	game.getTrail().movePlayer(game.currentPlayer, "A")
	store.setGame(game)
	i18n.global.locale.value = "en"
	const html = await renderToString(createSSRApp(MapArea).use(pinia).use(i18n))
	const halo = html.match(/class="rancherHalo" cx="[^"]+" cy="([^"]+)"/)
	expect(halo).not.toBeNull()
	const source = TRAIL_SPOTS.A
	// The halo's bottom edge stays above the printed action panels (176/376).
	expect(Number(halo[1]) + 10.8).toBeLessThan(source.y + source.h * (176 / 376))
	expect(html).toContain('r="10.8"')
	expect(html).toContain('r="8.4"')
	expect(html).toContain('class="rancher red"')
})

it("shows transport cost and net income on deliverable city crests", async () => {
	const pinia = createPinia()
	setActivePinia(pinia)
	const store = useModelStore()
	usePersonalStore().trainingGame = true
	const game = Game.start([{ name: "One", color: "RED", type: "HUMAN" }, { name: "Two", color: "BLUE", type: "HUMAN" }], defaultOptions(), new JavaRandom(0))
	game.getTrail().movePlayer(game.currentPlayer, "KANSAS_CITY")
	game.state.actionStack = new ActionStack([PossibleAction.mandatory(ActionType.DELIVER_TO_CITY)])
	store.setGame(game)
	i18n.global.locale.value = "en"
	const html = await renderToString(createSSRApp(MapArea).use(pinia).use(i18n))
	expect(html).toContain('class="cityDelivery"')
	expect(html).toContain("Transport cost")
	expect(html).toContain("Net income")
})

it("lights the accessible towns when a branchlet can be placed", async () => {
	const pinia = createPinia()
	setActivePinia(pinia)
	const store = useModelStore()
	usePersonalStore().trainingGame = true
	const game = Game.start([{ name: "One", color: "RED", type: "HUMAN" }, { name: "Two", color: "BLUE", type: "HUMAN" }], defaultOptions("FIRST", { railsToTheNorth: true }), new JavaRandom(0))
	game.state.actionStack = new ActionStack([PossibleAction.mandatory(ActionType.PLACE_BRANCHLET)])
	store.setGame(game)
	i18n.global.locale.value = "en"
	const html = await renderToString(createSSRApp(MapArea).use(pinia).use(i18n))
	const towns = game.getRailroadTrack().possibleTowns(game.currentPlayer)
	expect(towns.length).toBeGreaterThan(0)
	expect((html.match(/class="hit"/g) ?? []).length).toBe(towns.length)
})

const selectableStations = (html) =>
	[...html.matchAll(/class="([^"]*stationGroup[^"]*)"[^>]*>\s*<rect class="station" x="([^"]+)"/g)]
		.filter((m) => m[1].split(" ").includes("selectable"))
		.map((m) => m[2])

it("lights only the station town just branched onto, even before paying", async () => {
	const pinia = createPinia()
	setActivePinia(pinia)
	const store = useModelStore()
	usePersonalStore().trainingGame = true
	const game = Game.start(
		[
			{ name: "One", color: "RED", type: "HUMAN" },
			{ name: "Two", color: "BLUE", type: "HUMAN" },
		],
		defaultOptions("SECOND", { railsToTheNorth: true }),
		new JavaRandom(0),
	)
	const player = game.currentPlayer
	const rt = game.getRailroadTrack()
	game.currentPlayerState().balance = 0
	rt.branchlets.MEM = [player]
	rt.cities.COLUMBIA = [player]
	rt.cities.MEMPHIS = [player]
	game.state.actionStack = new ActionStack([PossibleAction.mandatory(ActionType.PLACE_BRANCHLET)])
	game.perform(player, { type: ActionType.PLACE_BRANCHLET, town: "40" }, new JavaRandom(0))
	store.setGame(game)
	i18n.global.locale.value = "en"
	const html = await renderToString(createSSRApp(MapArea).use(pinia).use(i18n))
	// Station 10 sits at x=59, station 11 at x=456. The unaffordable upgrade stays
	// clickable so clicking it reports the missing dollars instead of doing nothing.
	expect(selectableStations(html)).toEqual(["59"])
	expect(html).toMatch(/class="[^"]*unaffordable[^"]*"/)
})

it("keeps an unaffordable station upgrade clickable so the engine explains why", async () => {
	const pinia = createPinia()
	setActivePinia(pinia)
	const store = useModelStore()
	usePersonalStore().trainingGame = true
	const game = Game.start(
		[
			{ name: "One", color: "RED", type: "HUMAN" },
			{ name: "Two", color: "BLUE", type: "HUMAN" },
		],
		defaultOptions("SECOND"),
		new JavaRandom(0),
	)
	const player = game.currentPlayer
	game.getRailroadTrack().players[player] = "10.5"
	game.currentPlayerState().balance = 2
	game.state.actionStack = new ActionStack([], [PossibleAction.optionalAction(ActionType.UPGRADE_STATION)])
	store.setGame(game)
	i18n.global.locale.value = "en"
	const html = await renderToString(createSSRApp(MapArea).use(pinia).use(i18n))
	// Station 10.5 sits at x=495 and costs $4; the balance of $2 stays clickable as
	// orange (unaffordable) so the engine reports NOT_ENOUGH_BALANCE instead of a dead spot.
	expect(selectableStations(html)).toEqual(["495"])
	expect(html).toContain("unaffordable")
})

it("skips the map station click when a player-board disc can pay for the station town upgrade", async () => {
	const pinia = createPinia()
	setActivePinia(pinia)
	const store = useModelStore()
	usePersonalStore().trainingGame = true
	const game = Game.start(
		[
			{ name: "One", color: "RED", type: "HUMAN" },
			{ name: "Two", color: "BLUE", type: "HUMAN" },
		],
		defaultOptions("SECOND", { railsToTheNorth: true }),
		new JavaRandom(0),
	)
	const player = game.currentPlayer
	const rt = game.getRailroadTrack()
	game.currentPlayerState().balance = 20
	rt.branchlets.MEM = [player]
	rt.cities.COLUMBIA = [player]
	rt.cities.MEMPHIS = [player]
	game.state.actionStack = new ActionStack([PossibleAction.mandatory(ActionType.PLACE_BRANCHLET)])
	game.perform(player, { type: ActionType.PLACE_BRANCHLET, town: "40" }, new JavaRandom(0))
	store.setGame(game)
	i18n.global.locale.value = "en"
	const html = await renderToString(createSSRApp(MapArea).use(pinia).use(i18n))
	expect(selectableStations(html)).toEqual([])
})

it("keeps a branchlet big-town crest clickable when the hand value is too low", async () => {
	const pinia = createPinia()
	setActivePinia(pinia)
	const store = useModelStore()
	usePersonalStore().trainingGame = true
	const game = Game.start(
		[
			{ name: "One", color: "RED", type: "HUMAN" },
			{ name: "Two", color: "BLUE", type: "HUMAN" },
		],
		defaultOptions("FIRST", { railsToTheNorth: true }),
		new JavaRandom(0),
	)
	const player = game.currentPlayer
	game.getRailroadTrack().branchlets.SFO = [player]
	game.state.trail.movePlayer(player, "KANSAS_CITY")
	game.currentPlayerState().hand = [{ type: "JERSEY", points: 0, value: 1 }]
	game.state.actionStack = new ActionStack([PossibleAction.mandatory(ActionType.DELIVER_TO_CITY)])
	store.setGame(game)
	i18n.global.locale.value = "en"
	const html = await renderToString(createSSRApp(MapArea).use(pinia).use(i18n))
	// San Francisco's crest sits at x=163, y=-160 in board-group space; the branchlet
	// makes it clickable so the engine can report the short hand value.
	expect(html).toContain('class="hit disabled" x="163" y="-160" width="52" height="50"')
})

it.each([2, 3, 4])("keeps the remaining job market workers in their columns after hires (%i players)", async (count) => {
	const pinia = createPinia()
	setActivePinia(pinia)
	const store = useModelStore()
	usePersonalStore().trainingGame = true
	const players = ["RED", "BLUE", "YELLOW", "GREEN"].slice(0, count).map((color, i) => ({ name: `Player ${i + 1}`, color, type: "HUMAN" }))
	const game = Game.start(players, defaultOptions("SECOND"), new JavaRandom(0))
	game.currentPlayerState().balance = 50
	const jm = game.getJobMarket()
	expect(jm.getRow(0)).toHaveLength(count)
	while (jm.getRow(0).length > 1) game.hireWorker(0, jm.getRow(0)[0], 0)
	store.setGame(game)
	i18n.global.locale.value = "en"
	const html = await renderToString(createSSRApp(MapArea).use(pinia).use(i18n))
	const rowX = [...html.split('class="workerGroup').slice(1)]
		.map((group) => /x="([\d.]+)"[^>]*y="([\d.]+)"/.exec(group))
		.filter((match) => Number(match[2]) === JOB_MARKET.y0)
		.map((match) => Number(match[1]))
	// Every hired worker leaves its own column empty, so the last one never slides left.
	expect(rowX).toEqual([JOB_MARKET.x + 3 * JOB_MARKET.workerW])
})
