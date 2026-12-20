import { expect, it } from "vitest"
import { createPinia, setActivePinia } from "pinia"
import { actionPanelTitle, displayColour, trailArtId, trailArtImage } from "./ROWview"
import { Status } from "./ROWcore"
import { Game, JavaRandom, defaultOptions } from "./ROWindex"
import { useModelStore } from "../stores/ROWstore"
import { usePersonalStore } from "../stores/ROWpersonal"

it("does not say waiting for others when the viewer has only to end their turn", () => {
	setActivePinia(createPinia())
	const store = useModelStore()
	store.game = {
		isEnded: () => false,
		possibleActions: () => new Set(),
		state: { status: Status.STARTED },
	}
	expect(actionPanelTitle(store)).toBe("")
})

it("swaps the viewer's own seat colour with the preferred colour and leaves spectators unchanged", () => {
	setActivePinia(createPinia())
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
	store.setGame(game)
	personal.name = "One"
	personal.pov = 0
	personal.preferredColour = 1
	expect(displayColour(game.state.players[0])).toBe("blue")
	expect(displayColour(game.state.players[1])).toBe("red")

	personal.pov = -1
	expect(displayColour(game.state.players[0])).toBe("red")
	expect(displayColour(game.state.players[1])).toBe("blue")
})

it("stores trail art by id and keeps the captured art after the tile changes", () => {
	setActivePinia(createPinia())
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
	store.setGame(game)
	personal.name = "One"
	personal.pov = 0
	const art = trailArtId("E")
	const before = trailArtImage(art)
	expect(art).toBeGreaterThan(0)
	expect(before).toContain("/static/ROW/images/")
	game.getTrail().getLocation("E").building = { name: "1a", player: game.currentPlayer }
	expect(trailArtId("E")).not.toBe(art)
	expect(trailArtImage(art)).toBe(before)
})
