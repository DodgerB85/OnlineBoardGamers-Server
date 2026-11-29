import { beforeEach, describe, expect, it, vi } from "vitest"
import { createPinia, setActivePinia } from "pinia"
import { useModelStore } from "../stores/ROWstore"
import { alignToCurrentPlayers } from "./ROWmodel"
import { Game, JavaRandom, defaultOptions } from "./ROWindex"

vi.mock("./ROWcontroller", () => ({}))
vi.mock("../backend/ROWwebsocket", () => ({ startWebSocket: vi.fn(), setOnMessage: vi.fn() }))

beforeEach(() => setActivePinia(createPinia()))

describe("finished game roster", () => {
	it("keeps both players and scores when the server reports only the last active seat", () => {
		const rng = new JavaRandom(11)
		const game = Game.start([
			{ name: "Alice", color: "RED", type: "COMPUTER" },
			{ name: "Bob", color: "BLUE", type: "COMPUTER" },
		], defaultOptions("FIRST", { buildings: "BEGINNER", difficulty: "EASY" }), rng)
		let steps = 0
		while (!game.isEnded() && steps++ < 5000) game.executeAutoma(game.currentPlayer, rng)
		expect(game.isEnded()).toBe(true)
		const ranking = game.ranking()
		const scores = ranking.map(name => game.getScore(name))
		const store = useModelStore()
		store.game = game
		expect(alignToCurrentPlayers(["Alice"])).toBe(false)
		expect(store.game.state.players).toHaveLength(2)
		expect(store.game.ranking()).toEqual(ranking)
		expect(ranking.map(name => store.game.getScore(name))).toEqual(scores)
	})
})
