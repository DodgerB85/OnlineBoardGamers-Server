import { expect, it } from "vitest"
import { createSSRApp } from "vue"
import { renderToString } from "vue/server-renderer"
import { createPinia, setActivePinia } from "pinia"
import ActionArea from "./ActionArea.vue"
import i18n from "../i18n"
import { useModelStore } from "../stores/ROWstore"
import { usePersonalStore } from "../stores/ROWpersonal"
import { ActionStack, ActionType, Game, JavaRandom, PossibleAction, defaultOptions } from "../js/ROWindex"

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
	expect(html).toContain("Use your current building, OR choose an auxiliary action on your player board")
})

it("asks for the owed disc placement and hides End Turn", async () => {
	const pinia = createPinia()
	setActivePinia(pinia)
	const store = useModelStore()
	usePersonalStore().trainingGame = true
	const game = Game.start([{ name: "One", color: "RED", type: "HUMAN" }, { name: "Two", color: "BLUE", type: "HUMAN" }], defaultOptions(), new JavaRandom(0))
	game.state.actionStack = new ActionStack([PossibleAction.mandatory(ActionType.UNLOCK_WHITE)])
	store.setGame(game)
	i18n.global.locale.value = "en"
	const html = await renderToString(createSSRApp(ActionArea).use(pinia).use(i18n))
	expect(html).toContain("Place a white disc from your player board on to the station")
	expect(html).not.toContain("End Turn")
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

it("offers Resign in the action bar left of Undo", async () => {
	const { render } = activeGame()
	const html = await render()
	expect(html).toContain('class="actionsLineButton resignButton"')
	expect(html).not.toContain("Cannot Resign")
})

it("hides Resign in practice and automa games", async () => {
	const practice = activeGame()
	practice.personal.trainingGame = true
	expect(await practice.render()).not.toContain("resignSlot")

	const automa = activeGame()
	automa.personal.automaGame = true
	expect(await automa.render()).not.toContain("resignSlot")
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
