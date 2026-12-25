import { expect, it } from "vitest"
import { createSSRApp } from "vue"
import { renderToString } from "vue/server-renderer"
import { createPinia, setActivePinia } from "pinia"
import NextStepHint from "./NextStepHint.vue"
import i18n from "../i18n"
import { ActionStack, ActionType, Game, JavaRandom, PossibleAction, defaultOptions } from "../js/ROWindex"
import { useModelStore } from "../stores/ROWstore"
import { usePersonalStore } from "../stores/ROWpersonal"

function setup(stack) {
	const pinia = createPinia()
	setActivePinia(pinia)
	const store = useModelStore()
	const personal = usePersonalStore()
	const game = Game.start(
		[
			{ name: "One", color: "RED", type: "HUMAN" },
			{ name: "Two", color: "BLUE", type: "HUMAN" },
		],
		defaultOptions(),
		new JavaRandom(0),
	)
	personal.name = game.currentPlayer
	personal.pov = 0
	personal.trainingGame = false
	store.setGame(game)
	if (stack) game.state.actionStack = stack
	store.touch()
	i18n.global.locale.value = "en"
	return pinia
}

const render = (pinia) => renderToString(createSSRApp(NextStepHint).use(pinia).use(i18n))

it("explains the hired engineer's Jersey-cow bonus", async () => {
	const stack = new ActionStack([], [PossibleAction.optionalAction(ActionType.DISCARD_1_JERSEY_TO_GAIN_1_CERTIFICATE)])
	const html = await render(setup(stack))
	expect(html).toContain("Click the matching card in your hand: Discard 1 Jersey to gain 1 certificate")
})

it("walks the station upgrade from the disc to the optional station master", async () => {
	const disc = new ActionStack([], [PossibleAction.mandatory(ActionType.UNLOCK_WHITE)])
	expect(await render(setup(disc))).toContain("Place a white disc from your player board on to the station")

	const master = new ActionStack([], [PossibleAction.optionalAction(ActionType.APPOINT_STATION_MASTER)])
	expect(await render(setup(master))).toContain("Optional: Click a worker on your player board")
})

it("offers the station-upgrade disc on the player board instead of the station click", async () => {
	const pinia = createPinia()
	setActivePinia(pinia)
	const store = useModelStore()
	const personal = usePersonalStore()
	const game = Game.start(
		[
			{ name: "One", color: "RED", type: "HUMAN" },
			{ name: "Two", color: "BLUE", type: "HUMAN" },
		],
		defaultOptions(),
		new JavaRandom(0),
	)
	personal.name = game.currentPlayer
	personal.pov = 0
	personal.trainingGame = false
	game.getRailroadTrack().players[game.currentPlayer] = "4.5"
	game.currentPlayerState().balance = 10
	game.state.actionStack = new ActionStack([], [PossibleAction.optionalAction(ActionType.UPGRADE_STATION)])
	store.setGame(game)
	i18n.global.locale.value = "en"
	const html = await render(pinia)
	expect(html).toContain("Optional: Place a white disc from your player board on to the station")
	expect(html).not.toContain("Click the highlighted item")
	expect(store.canSkip).toBe(true)
})

it("explains a single card step from a building", async () => {
	const stack = new ActionStack([], [])
	stack.addActions([PossibleAction.optionalAction(ActionType.DISCARD_1_BLACK_ANGUS_TO_GAIN_2_DOLLARS)])
	const html = await render(setup(stack))
	expect(html).toContain("Click the matching card in your hand: Discard 1 Black Angus to gain 2 dollars")
})

it("stays quiet when several actions are still available", async () => {
	const stack = new ActionStack([], [])
	stack.addActions([PossibleAction.anyActions([ActionType.GAIN_1_DOLLAR, ActionType.DRAW_CARD])])
	const html = await render(setup(stack))
	expect(html).not.toContain("nextStep")
})

it("prompts the mandatory opening move", async () => {
	const html = await render(setup(null))
	expect(html).toContain("Move — click a highlighted spot")
})

it("keeps the move instruction when other actions are also available", async () => {
	const stack = new ActionStack([], [])
	stack.addActions([PossibleAction.anyActions([ActionType.MOVE, ActionType.GAIN_1_DOLLAR])])
	const html = await render(setup(stack))
	expect(html).toContain("Move — click a highlighted spot")
})

it("shows the range when a building arms a trail move", async () => {
	const stack = new ActionStack([], [])
	stack.addActions([PossibleAction.anyActions([ActionType.MOVE_3_FORWARD, ActionType.GAIN_1_DOLLAR])])
	const pinia = setup(stack)
	const store = useModelStore()
	store.selectedAction = ActionType.MOVE_3_FORWARD
	store.touch()
	const html = await render(pinia)
	expect(html).toContain("Move — click a highlighted spot (at most 3 steps)")
})

it("asks for the building tile action before its target after a hire", async () => {
	const pinia = createPinia()
	setActivePinia(pinia)
	const store = useModelStore()
	const personal = usePersonalStore()
	const game = Game.start(
		[
			{ name: "One", color: "RED", type: "HUMAN" },
			{ name: "Two", color: "BLUE", type: "HUMAN" },
		],
		defaultOptions(),
		new JavaRandom(0),
	)
	personal.name = game.currentPlayer
	personal.pov = 0
	store.setGame(game)
	const loc = [...game.getTrail().locations.values()].find((location) => location.building?.name === "A")
	const ps = game.currentPlayerState()
	ps.balance = 50
	ps.hand.push({ type: "GUERNSEY", value: 2, points: 0 })
	game.getTrail().movePlayer(game.currentPlayer, loc.name)
	const jm = game.getJobMarket()
	jm.rows[0].workers = ["COWBOY", "COWBOY"]
	jm.currentRowIndex = 1
	game.state.actionStack = new ActionStack([game.activateLocation(loc)])
	store.focusedBuildingAction = { location: loc.name, action: ActionType.HIRE_WORKER }
	store.touch()
	i18n.global.locale.value = "en"
	let html = await render(pinia)
	expect(html).toContain("Click a highlighted worker in the job market.")
	const rng = new JavaRandom(1)
	game.perform(game.currentPlayer, { type: ActionType.DISCARD_1_GUERNSEY }, rng)
	game.perform(game.currentPlayer, { type: ActionType.HIRE_WORKER, row: 0, worker: "COWBOY" }, rng)
	store.clearAction()
	store.touch()
	html = await render(pinia)
	expect(html).toContain("Click the Hire a worker (-$2) action on the building tile")
})

it("points to using the building or an auxiliary action after moving onto any neutral building", async () => {
	const pinia = createPinia()
	setActivePinia(pinia)
	const store = useModelStore()
	const personal = usePersonalStore()
	const game = Game.start(
		[
			{ name: "One", color: "RED", type: "HUMAN" },
			{ name: "Two", color: "BLUE", type: "HUMAN" },
		],
		defaultOptions(),
		new JavaRandom(0),
	)
	personal.name = game.currentPlayer
	personal.pov = 0
	store.setGame(game)
	i18n.global.locale.value = "en"
	for (const name of ["A", "B", "C", "D", "E", "F", "G"]) {
		const loc = [...game.getTrail().locations.values()].find((location) => location.building?.name === name)
		game.getTrail().movePlayer(game.currentPlayer, loc.name)
		game.state.actionStack = new ActionStack([game.activateLocation(loc)])
		store.focusedBuildingAction = null
		store.touch()
		const html = await render(pinia)
		expect(html, name).toContain("Use your current building, OR choose an auxiliary action on your player board")
		expect(html, name).not.toContain("Click the draw pile")
	}
})

it("points to a single auxiliary action at an opponent's building", async () => {
	const pinia = createPinia()
	setActivePinia(pinia)
	const store = useModelStore()
	const personal = usePersonalStore()
	const game = Game.start(
		[
			{ name: "One", color: "RED", type: "HUMAN" },
			{ name: "Two", color: "BLUE", type: "HUMAN" },
		],
		defaultOptions(),
		new JavaRandom(0),
	)
	personal.name = game.currentPlayer
	personal.pov = 0
	store.setGame(game)
	const loc = [...game.getTrail().locations.values()].find((location) => location.building?.name === "A")
	loc.building = { name: "1a", player: "Two" }
	game.getTrail().movePlayer(game.currentPlayer, loc.name)
	game.state.actionStack = new ActionStack([game.activateLocation(loc)])
	store.touch()
	i18n.global.locale.value = "en"
	const html = await render(pinia)
	expect(html).toContain("Choose an auxiliary action on your player board")
	expect(html).not.toContain("Use your current building")
})
