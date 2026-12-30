import { beforeEach, describe, expect, it, vi } from "vitest"
import { createPinia, setActivePinia } from "pinia"
import { useModelStore } from "../stores/ROWstore"
import { alignToCurrentPlayers, turnQueue } from "./ROWmodel"
import { Game, JavaRandom, defaultOptions } from "./ROWindex"

vi.mock("./ROWcontroller", () => ({}))
vi.mock("../backend/ROWwebsocket", () => ({ startWebSocket: vi.fn(), setOnMessage: vi.fn(), setOnOpen: vi.fn() }))

beforeEach(() => setActivePinia(createPinia()))

describe("turn order", () => {
	it("rotates the player order without reordering the waiting players", () => {
		expect(turnQueue(["A", "B", "C", "D"], "B")).toEqual(["B", "C", "D", "A"])
		expect(turnQueue(["A", "B", "C", "D"], "A")).toEqual(["A", "B", "C", "D"])
	})

	// Every live client realigns to the persisted queue after each turn, so a queue
	// that is not a rotation made the first two players swap turns forever.
	it("keeps the clockwise cycle when every client realigns to the persisted queue", () => {
		const rng = new JavaRandom(5)
		const game = Game.start(
			["P1", "P2", "P3", "P4"].map((name) => ({ name, color: "RED", type: "HUMAN" })),
			{ ...defaultOptions("SECOND", {}), playerOrder: "FIXED" },
			rng,
		)
		const store = useModelStore()
		store.game = game
		let queue = game.state.playerOrder.slice()
		const played = []
		for (let turn = 0; turn < 8; turn++) {
			alignToCurrentPlayers(queue)
			const current = game.currentPlayer
			played.push(current)
			game.forceEndTurn(current, rng)
			queue = turnQueue(game.state.playerOrder, game.currentPlayer)
		}
		expect(played).toEqual(["P1", "P2", "P3", "P4", "P1", "P2", "P3", "P4"])
	})

	it("keeps the other seats when the server reports only the current player", () => {
		const rng = new JavaRandom(5)
		const game = Game.start(
			["Alice", "Bob"].map((name) => ({ name, color: "RED", type: "HUMAN" })),
			{ ...defaultOptions("SECOND", {}), playerOrder: "FIXED" },
			rng,
		)
		const store = useModelStore()
		store.game = game
		alignToCurrentPlayers(["Alice"])
		expect(game.state.playerOrder).toEqual(["Alice", "Bob"])
		game.forceEndTurn("Alice", rng)
		expect(game.currentPlayer).toBe("Bob")
	})

	it("repairs a saved player order that lost a seat", () => {
		const rng = new JavaRandom(5)
		const game = Game.start(
			["Alice", "Bob"].map((name) => ({ name, color: "RED", type: "HUMAN" })),
			{ ...defaultOptions("SECOND", {}), playerOrder: "FIXED" },
			rng,
		)
		const store = useModelStore()
		store.game = game
		game.state.playerOrder = ["Alice"]
		alignToCurrentPlayers(["Alice"])
		expect(game.state.playerOrder).toEqual(["Alice", "Bob"])
		game.forceEndTurn("Alice", rng)
		expect(game.currentPlayer).toBe("Bob")
	})

	it("does not re-add a player whose last turn is over after the job market closes", () => {
		const rng = new JavaRandom(5)
		const game = Game.start(
			["Alice", "Bob"].map((name) => ({ name, color: "RED", type: "HUMAN" })),
			{ ...defaultOptions("SECOND", {}), playerOrder: "FIXED" },
			rng,
		)
		const store = useModelStore()
		store.game = game
		game.state.jobMarket.currentRowIndex = game.state.jobMarket.rows.length
		game.state.playerOrder = ["Alice"]
		game.state.currentPlayer = "Alice"
		alignToCurrentPlayers(["Alice"])
		expect(game.state.playerOrder).toEqual(["Alice"])
		expect(alignToCurrentPlayers(["Alice", "Bob"])).toBe(false)
		expect(game.state.playerOrder).toEqual(["Alice"])
		game.forceEndTurn("Alice", rng)
		expect(game.isEnded()).toBe(true)
	})
})
