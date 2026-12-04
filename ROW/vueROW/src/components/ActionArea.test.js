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
