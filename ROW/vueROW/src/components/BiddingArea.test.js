import { expect, it } from "vitest"
import { createSSRApp } from "vue"
import { renderToString } from "vue/server-renderer"
import { createPinia, setActivePinia } from "pinia"
import BiddingArea from "./BiddingArea.vue"
import i18n from "../i18n"
import { useModelStore } from "../stores/ROWstore"
import { usePersonalStore } from "../stores/ROWpersonal"
import { ActionType, Edition, Game, JavaRandom, defaultOptions } from "../js/ROWindex"

it("stops offering bid buttons once the player has placed their bid", async () => {
	const pinia = createPinia()
	setActivePinia(pinia)
	const store = useModelStore()
	const personal = usePersonalStore()
	personal.name = "One"
	personal.pov = 0
	const players = [{ name: "One", color: "RED", type: "HUMAN" }, { name: "Two", color: "BLUE", type: "HUMAN" }]
	const game = Game.start(players, { ...defaultOptions(Edition.FIRST), playerOrder: "BIDDING" }, new JavaRandom(0))
	store.setGame(game)
	i18n.global.locale.value = "en"
	const render = () => renderToString(createSSRApp(BiddingArea).use(pinia).use(i18n))
	const bidButtons = (html) => (html.match(/class="actionsLineButton bid"/g) ?? []).length

	const before = await render()
	expect(bidButtons(before)).toBeGreaterThan(0)

	game.perform(game.currentPlayer, { type: ActionType.PLACE_BID, position: 0, points: 1 }, new JavaRandom(1))
	store.touch()

	const after = await render()
	expect(bidButtons(after)).toBe(0)
})
