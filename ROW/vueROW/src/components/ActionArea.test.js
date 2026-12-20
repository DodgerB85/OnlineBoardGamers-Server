import { expect, it } from "vitest"
import { createSSRApp } from "vue"
import { renderToString } from "vue/server-renderer"
import { createPinia, setActivePinia } from "pinia"
import ActionArea from "./ActionArea.vue"
import i18n from "../i18n"
import { useModelStore } from "../stores/ROWstore"
import { usePersonalStore } from "../stores/ROWpersonal"
import { ActionStack, ActionType, Game, JavaRandom, PossibleAction, Worker, defaultOptions } from "../js/ROWindex"

/** A two-player game whose current player just activated a neutral building. */
function activatedBuilding(name) {
	const game = Game.start([{ name: "One", color: "RED", type: "HUMAN" }, { name: "Two", color: "BLUE", type: "HUMAN" }], defaultOptions(), new JavaRandom(0))
	const location = game.getTrail().getLocation("FLOOD-RISK-1")
	location.building = { name, player: null }
	game.getTrail().movePlayer(game.currentPlayer, location.name)
	game.state.actionStack = new ActionStack([game.activateLocation(location)])
	return { game, location }
}

it("offers the current building next to the auxiliary action on the player board", async () => {
	const pinia = createPinia()
	setActivePinia(pinia)
	const store = useModelStore()
	usePersonalStore().trainingGame = true
	const { game, location } = activatedBuilding("D")
	store.setGame(game)
	store.focusedBuildingAction = { location: location.name, action: ActionType.SINGLE_OR_DOUBLE_AUXILIARY_ACTION }
	i18n.global.locale.value = "en"
	const html = await renderToString(createSSRApp(ActionArea).use(pinia).use(i18n))
	expect(html).toMatch(/<div class="nextStep"[^>]*>[\s\S]*?Use your current building, OR choose an auxiliary action on your player board[\s\S]*?<\/div>/)
	expect(html).not.toContain("Click the highlighted item on the board or your player board")
	expect(html.match(/Use your current building, OR choose an auxiliary action on your player board/g)).toHaveLength(1)
})

it("replaces End Turn with a concise required action", async () => {
	const pinia = createPinia()
	setActivePinia(pinia)
	const store = useModelStore()
	usePersonalStore().trainingGame = true
	const game = Game.start([{ name: "One", color: "RED", type: "HUMAN" }, { name: "Two", color: "BLUE", type: "HUMAN" }], defaultOptions(), new JavaRandom(0))
	const render = () => renderToString(createSSRApp(ActionArea).use(pinia).use(i18n))
	store.setGame(game)
	i18n.global.locale.value = "en"

	// Kansas City: each mandatory subphase gets a short instruction, never End Turn.
	for (const [type, label] of [
		[ActionType.CHOOSE_FORESIGHT_1, "Pick #1 Tile"],
		[ActionType.CHOOSE_FORESIGHT_2, "Pick #2 Tile"],
		[ActionType.CHOOSE_FORESIGHT_3, "Pick #3 Tile"],
		[ActionType.DELIVER_TO_CITY, "Pick Delivery City"],
		[ActionType.UNLOCK_WHITE, "Remove Player Disc"],
		[ActionType.UNLOCK_BLACK_OR_WHITE, "Remove Player Disc"],
	]) {
		game.state.actionStack = ActionStack.initial([PossibleAction.mandatory(type)])
		store.touch()
		const html = await render()
		expect(html).toContain(label)
		expect(html).not.toContain("End Turn")
	}

	// Once nothing is mandatory, End Turn comes back.
	game.state.actionStack = ActionStack.initial([PossibleAction.optionalAction(ActionType.GAIN_1_DOLLAR)])
	store.touch()
	expect(await render()).toContain("End Turn")
})

function activeGame() {
	const pinia = createPinia()
	setActivePinia(pinia)
	const store = useModelStore()
	const personal = usePersonalStore()
	personal.name = "One"
	personal.pov = 0
	personal.trainingGame = false
	personal.automaGame = false
	const game = Game.start([{ name: "One", color: "RED", type: "HUMAN" }, { name: "Two", color: "BLUE", type: "HUMAN" }], defaultOptions(), new JavaRandom(0))
	store.setGame(game)
	i18n.global.locale.value = "en"
	const render = () => renderToString(createSSRApp(ActionArea).use(pinia).use(i18n))
	return { store, personal, game, render }
}

it("shows the move instruction only once, in the green next-step bar", async () => {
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
	const html = await renderToString(createSSRApp(ActionArea).use(pinia).use(i18n))
	expect(html.match(/Move — click a highlighted spot/g) ?? []).toHaveLength(1)
	expect(html).toContain("nextStep")
})

it("offers Resign in the action bar left of Undo", async () => {
	const { render } = activeGame()
	const html = await render()
	expect(html).toContain('class="actionsLineButton resignButton"')
	expect(html).not.toContain("Cannot Resign")
})

it("shows the resign confirmation inline instead of in a modal", async () => {
	const { store, render } = activeGame()
	store.viewSettings.showResignConfirm = true
	const html = await render()
	expect(html).toContain("Resigning will unbalance the game for the remaining players")
	expect(html).toContain("Carry on playing")
	expect(html).toContain("Confirm Resignation")
	expect(html).toContain("/static/ROW/images/resign.webp")
	expect(html).not.toContain("Reset Whole Turn")
})

it("shows available building art inside the green next-step panel under the hint", async () => {
	const pinia = createPinia()
	setActivePinia(pinia)
	const store = useModelStore()
	const personal = usePersonalStore()
	personal.name = "One"
	personal.pov = 0
	const game = Game.start([{ name: "One", color: "RED", type: "HUMAN" }, { name: "Two", color: "BLUE", type: "HUMAN" }], defaultOptions(), new JavaRandom(0))
	const ps = game.currentPlayerState()
	ps.buildings = ["1a"]
	ps.workers[Worker.CRAFTSMAN] = 1
	ps.balance = 10
	game.state.actionStack = ActionStack.initial([PossibleAction.mandatory(ActionType.PLACE_BUILDING)])
	store.setGame(game)
	i18n.global.locale.value = "en"
	const html = await renderToString(createSSRApp(ActionArea).use(pinia).use(i18n))

	expect(html).toContain("Place building")
	expect(html).toContain("nextStepBuilding")
	expect(html).toContain("/static/ROW/images/row/buildings/1a_red.jpg")
	expect(html.indexOf("Place building")).toBeLessThan(html.indexOf("nextStepBuilding"))
	expect(html).not.toContain('class="supply"')
	expect(html).not.toContain('class="buildingTile display"')
})

it("hides Resign in practice and automa games", async () => {
	const practice = activeGame()
	practice.personal.trainingGame = true
	expect(await practice.render()).not.toContain("resignSlot")

	const automa = activeGame()
	automa.personal.automaGame = true
	expect(await automa.render()).not.toContain("resignSlot")
})

it("shows the draw-two hint that belongs to the cattle draw pile", async () => {
	const { game, store, render } = activeGame()
	game.state.actionStack = ActionStack.initial([PossibleAction.optionalAction(ActionType.DRAW_2_CATTLE_CARDS)])
	store.touch()
	const html = await render()
	expect(html).not.toContain("Other actions")
	expect(html).toContain("Click the draw pile to draw 2 cattle cards")
})

it("blocks Resign once the job market token is on its last two rows or gone", async () => {
	const { game, store, render } = activeGame()
	const jm = game.getJobMarket()

	jm.currentRowIndex = jm.rows.length - 2
	store.touch()
	let html = await render()
	expect(html).toContain("Cannot Resign: Game nearly over")
	expect(html).not.toContain('class="actionsLineButton resignButton"')

	jm.currentRowIndex = jm.rows.length
	store.touch()
	html = await render()
	expect(html).toContain("Cannot Resign: Game nearly over")
	expect(html).not.toContain('class="actionsLineButton resignButton"')
})
