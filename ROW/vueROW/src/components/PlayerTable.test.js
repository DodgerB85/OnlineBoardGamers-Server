import { expect, it } from "vitest"
import { createSSRApp } from "vue"
import { renderToString } from "vue/server-renderer"
import { createPinia, setActivePinia } from "pinia"
import PlayerTable from "./PlayerTable.vue"
import i18n from "../i18n"
import { useModelStore } from "../stores/ROWstore"
import { usePersonalStore } from "../stores/ROWpersonal"
import { Game, JavaRandom, defaultOptions } from "../js/ROWindex"

it("counts the buildings in a player's own supply on their board", async () => {
	const pinia = createPinia()
	setActivePinia(pinia)
	const store = useModelStore()
	usePersonalStore().name = "One"
	const game = Game.start([{ name: "One", color: "RED", type: "HUMAN" }, { name: "Two", color: "BLUE", type: "HUMAN" }], defaultOptions("SECOND"), new JavaRandom(0))
	store.setGame(game)
	i18n.global.locale.value = "en"
	const html = await renderToString(createSSRApp(PlayerTable, { playerName: "One" }).use(pinia).use(i18n))
	const supply = game.playerState("One").buildings
	expect(supply.length).toBeGreaterThan(0)
	// The house button counts the supply and only opens the tray on click.
	const house = html.match(/class="objectiveStack houseStack"[^>]*aria-label="Available Buildings: (\d+)"/)
	expect(house?.[1]).toBe(String(supply.length))
	expect(html).not.toContain('class="tray"')
})
