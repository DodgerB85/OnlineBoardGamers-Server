import { expect, it } from "vitest"
import { createSSRApp } from "vue"
import { renderToString } from "vue/server-renderer"
import { createPinia, setActivePinia } from "pinia"
import MapArea from "./MapArea.vue"
import i18n from "../i18n"
import { useModelStore } from "../stores/ROWstore"
import { usePersonalStore } from "../stores/ROWpersonal"
import { ActionStack, Game, JavaRandom, defaultOptions } from "../js/ROWindex"
import { TRAIL_SPOTS } from "../js/ROWmap"

it("keeps building actions aligned with their artwork in both graphics modes", async () => {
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
	const coordinates = []
	for (const usability of [true, false]) {
		store.viewSettings.usabilityGraphics = usability
		const html = await renderToString(createSSRApp(MapArea).use(pinia).use(i18n))
		const points = [...html.matchAll(/<polygon[^>]*class="hotspot originalHotspot[^>]*points="([^"]+)"/g)].map((match) => match[1])
		expect(points).toHaveLength(2)
		coordinates.push(points.map((polygon) => polygon.split(" ").map((point) => point.split(",").map(Number))))
	}
	const source = TRAIL_SPOTS[location.name]
	// The original mode's hotspots stay on the lower action strip of the full tile.
	expect(coordinates[1][0][0][1]).toBeCloseTo(source.y + source.h * 176 / 376)
	// Compact mode moves the same clickable actions with the centered action-only panel.
	expect(coordinates[0][0][0][1]).not.toBeCloseTo(coordinates[1][0][0][1])
})
