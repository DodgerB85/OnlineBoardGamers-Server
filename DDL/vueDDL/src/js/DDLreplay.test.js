import { describe, expect, it } from "vitest"
import { diffHighlights } from "./DDLreplay.js"

describe("DDL replay highlight diff", () => {
	it("finds moved ships, changed planets, highways and consumer slots", () => {
		const before = {
			players: [{ ship: { node: "P0", cargo: [] } }, { ship: { node: "P1", cargo: [] } }],
			board: {
				planets: [{ id: 0, mine: 0 }, { id: 1, mine: 1 }],
				highways: { "0-1": 0 },
				consumerSlots: [[0, null], [1, 2]],
				turnCubes: [{ turn: 1, player: 0 }],
			},
		}
		const after = {
			players: [{ ship: { node: "P2", cargo: [] } }, { ship: { node: "P1", cargo: [] } }],
			board: {
				planets: [{ id: 0, mine: 1, pathways: [{ dir: "in", owner: 0 }] }, { id: 1, mine: 1 }],
				highways: { "0-1": 1, "1-2": 1 },
				consumerSlots: [[null, 3], [1, 2]],
				turnCubes: [{ turn: 1, player: 0 }, { turn: 2, player: 1 }],
			},
		}
		const diff = diffHighlights(before, after)
		expect(diff.ships).toEqual([0])
		expect(diff.planets).toEqual([0])
		expect(diff.pathways).toEqual(["0:in:0"])
		expect(diff.highways).toEqual(["0-1", "1-2"])
		expect(diff.cards).toEqual(["0-0", "0-1"])
		expect(diff.turns).toEqual([2])
	})
})
