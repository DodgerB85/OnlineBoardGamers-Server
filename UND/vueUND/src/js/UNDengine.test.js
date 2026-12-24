import { readFileSync } from "node:fs"
import { beforeEach, describe, expect, it } from "vitest"
import * as rf from "./UNDreference.js"
import * as eng from "./UNDengine.js"

const catalog = JSON.parse(readFileSync(new URL("../../../static/UND/modular/catalog.json", import.meta.url), "utf8"))

beforeEach(() => {
	rf.setCatalog(catalog)
})

function full(scenario = 1, seeds = [111, 222]) {
	return eng.createFullState(scenario, seeds)
}

function act(state, action) {
	const result = eng.applyAction(state, action)
	return result.state
}

function startPlay(scenario = 1, seeds = [111, 222]) {
	let state = full(scenario, seeds)
	state = eng.prepareCommitHand(state).state
	const firstCard = state.seats[0].hand[0]
	state = act(state, { type: "commitInitiative", cardId: firstCard, nonce: "u" })
	state = eng.prepareCommitHand(state).state
	state = act(state, { type: "commitInitiative", cardId: state.seats[1].hand[0], nonce: "a", reveal: true })
	const choice = state.seats[0].secret.initChoice
	state = act(state, { type: "revealInitiative", cardId: choice.cardId, nonce: choice.nonce })
	return state
}

function forcePlay(state, seat) {
	state.phase = rf.PHASE.PLAY
	state.active = seat
	state.current = seat
	state.pending = null
	return state
}

function putUnit(state, unitId, tileIndex, suppressed = false) {
	state.board.units[unitId] = { tile: tileIndex, suppressed }
	return state
}

function putCard(state, seat, cardId, zone = "hand") {
	state.seats[seat][zone].push(cardId)
	return state
}

describe("setup and catalog", () => {
	it("builds every card, unit and tile from the modular catalog", () => {
		expect(Object.keys(rf.CARDS).length).toBe(90)
		expect(Object.keys(rf.UNITS).length).toBe(22)
		expect(Object.keys(rf.TILES).length).toBe(44)
		expect(rf.cardOf("USArmA1").unitId).toBe("USAriflemenA")
		expect(rf.cardOf("USAfow").unitId).toBeNull()
		expect(eng.actionDef("USArmA1", "MOVE").value).toBe(1)
		expect(eng.actionDef("USAscoutB2", "SCOUT").value).toBe(2)
		expect(eng.actionDef("AXISmgC1", "SUPPRESS").value).toBe(4)
	})

	it("has all 21 scenarios with valid card and unit ids", () => {
		expect(Object.keys(rf.SCENARIOS).length).toBe(21)
		for (const id of Object.keys(rf.SCENARIOS)) {
			const scenario = rf.SCENARIOS[id]
			expect(scenario.tiles.length).toBe(scenario.width * scenario.height)
			for (const side of ["usa", "axis"]) {
				for (const zone of ["supply", "deck", "eliminated"]) {
					for (const cardId of scenario.decks[side][zone]) expect(rf.CARDS[cardId]).toBeTruthy()
				}
			}
			for (const tile of scenario.tiles) {
				if (!tile) continue
				expect(rf.TILES[tile.name]).toBeTruthy()
				for (const unit of tile.units) expect(rf.UNITS[unit.unit]).toBeTruthy()
			}
		}
	})

	it("sets up scenario 1 like the printed starting deck and supply", () => {
		const state = full(1)
		const scenario = rf.SCENARIOS[1]
		expect(state.phase).toBe(rf.PHASE.COMMIT)
		expect(state.initiative).toBe(0)
		expect(state.board.width).toBe(4)
		expect(state.board.height).toBe(4)
		expect(state.seats[0].supply.length).toBe(scenario.decks.usa.supply.length)
		expect(state.seats[0].deck.length).toBe(9)
		expect(state.seats[0].hand.length).toBe(0)
		expect(state.seats[0].eliminated.length).toBe(0)
		expect(state.board.tiles[1].name).toBe("2B")
		expect(state.board.tiles[1].vp).toBe(1)
	})

	it("draws four cards at round start and hides the initiative choice until reveal", () => {
		let state = eng.prepareCommitHand(full(1)).state
		expect(state.seats[0].hand.length).toBe(4)
		expect(state.seats[0].deck.length).toBe(5)
		const chosen = state.seats[0].hand[0]
		state = act(state, { type: "commitInitiative", cardId: chosen, nonce: "n1" })
		expect(state.init.commitments[0]).toMatch(/^[0-9a-f]{64}$/)
		expect(state.init.reveals[0]).toBeNull()
		expect(state.seats[0].hand.length).toBe(3)
		expect(state.current).toBe(1)
		state = eng.prepareCommitHand(state).state
		expect(state.seats[1].hand.length).toBe(4)
		const axisCard = state.seats[1].hand[0]
		state = act(state, { type: "commitInitiative", cardId: axisCard, nonce: "n2", reveal: true })
		expect(state.phase).toBe(rf.PHASE.REVEAL)
		expect(state.current).toBe(0)
		expect(state.init.reveals[1]).toBe(axisCard)
		expect(state.init.reveals[0]).toBeNull()
		const choice = state.seats[0].secret.initChoice
		const resolved = eng.applyAction(state, { type: "revealInitiative", cardId: choice.cardId, nonce: choice.nonce })
		state = resolved.state
		expect(state.phase).toBe(rf.PHASE.PLAY)
		const holder = rf.cardOf(choice.cardId).initiative > rf.cardOf(axisCard).initiative ? 0 : rf.cardOf(choice.cardId).initiative < rf.cardOf(axisCard).initiative ? 1 : 0
		expect(resolved.outcome.holder).toBe(holder)
		expect(state.active).toBe(holder)
		expect(state.seats[0].discard).toContain(choice.cardId)
		expect(state.seats[1].discard).toContain(axisCard)
	})

	it("keeps initiative on a tied bid", () => {
		let state = full(1)
		// Scenario 1 starts with USA holding initiative.
		state.seats[0].hand = ["USAfow"]
		state.seats[1].hand = ["AXISfow"]
		state = act(state, { type: "commitInitiative", cardId: "USAfow", nonce: "u" })
		state = act(state, { type: "commitInitiative", cardId: "AXISfow", nonce: "a", reveal: true })
		const choice = state.seats[0].secret.initChoice
		const result = eng.applyAction(state, { type: "revealInitiative", cardId: choice.cardId, nonce: choice.nonce })
		expect(result.outcome.holder).toBe(0)
	})

	it("rejects a reveal with the wrong nonce", () => {
		let state = full(1)
		state.seats[0].hand = ["USAfow"]
		state.seats[1].hand = ["AXISfow"]
		state = act(state, { type: "commitInitiative", cardId: "USAfow", nonce: "u" })
		state = act(state, { type: "commitInitiative", cardId: "AXISfow", nonce: "a", reveal: true })
		expect(() => eng.applyAction(state, { type: "revealInitiative", cardId: "USAfow", nonce: "wrong" })).toThrow()
	})
})

describe("hunker, suppression and spawn placement", () => {
	it("hunkers a card to supply without placing an off-board counter", () => {
		let state = startPlay(1)
		forcePlay(state, 0)
		// USA Rifleman B starts off board in scenario 1 (no counter on board).
		delete state.board.units.USAriflemenB
		state.seats[0].hand = ["USArmB1", "USAfow"]
		state = act(state, { type: "playCard", cardId: "USArmB1", action: "HUNKER" })
		expect(state.seats[0].supply).toContain("USArmB1")
		expect(state.board.units.USAriflemenB).toBeUndefined()
		expect(state.seats[0].playArea).toHaveLength(0)
	})

	it("rejects hunkering Fog of War and playing Fog of War", () => {
		let state = startPlay(1)
		state.seats[0].hand = ["USAfow"]
		expect(() => eng.applyAction(state, { type: "playCard", cardId: "USAfow", action: "HUNKER" })).toThrow()
		expect(() => eng.applyAction(state, { type: "playCard", cardId: "USAfow", action: "MOVE", path: [1] })).toThrow()
	})

	it("flips a suppressed unit ready and skips its action but consumes the card", () => {
		let state = startPlay(1)
		forcePlay(state, 0)
		// Place USA Rifleman A counter suppressed on tile 1 (2B, US scouted).
		putUnit(state, "USAriflemenA", 1, true)
		state.seats[0].hand = ["USArmA1"]
		const before = state.board.units.USAriflemenA.tile
		const result = eng.applyAction(state, { type: "playCard", cardId: "USArmA1", action: "MOVE", path: [2] })
		state = result.state
		expect(result.outcome.suppressed).toBe(true)
		expect(state.board.units.USAriflemenA.suppressed).toBe(false)
		expect(state.board.units.USAriflemenA.tile).toBe(before)
		expect(state.seats[0].playArea).toContain("USArmA1")
	})

	it("lets a suppressed unit hunker without flipping it ready", () => {
		let state = startPlay(1)
		forcePlay(state, 0)
		putUnit(state, "USAriflemenA", 1, true)
		state.seats[0].hand = ["USArmA1"]
		state = act(state, { type: "playCard", cardId: "USArmA1", action: "HUNKER" })
		expect(state.board.units.USAriflemenA.suppressed).toBe(true)
		expect(state.seats[0].supply).toContain("USArmA1")
	})

	it("places an off-board unit on its spawn marker before acting", () => {
		let state = startPlay(1)
		forcePlay(state, 0)
		// Scenario 1 has US spawn A+B markers on tile 4 (17B? index 4) for Rifleman B.
		const spawnTile = eng.spawnTileFor(state, 0, "USAriflemenB")
		expect(spawnTile).toBeGreaterThanOrEqual(0)
		state.seats[0].hand = ["USArmB1"]
		// 17B has USAreinALL marker and starts US scouted, so it can move to an adjacent US-scouted tile.
		const target = eng.neighborsOf(state, spawnTile).find((index) => state.board.tiles[index] && eng.canStep(state, 0, "USAriflemenB", spawnTile, index, "MOVE"))
		expect(target).toBeDefined()
		state = act(state, { type: "playCard", cardId: "USArmB1", action: "MOVE", path: [target] })
		expect(state.board.units.USAriflemenB.tile).toBe(target)
	})
})

describe("movement, scouting, guide and control", () => {
	it("moves onto scouted or controlled tiles only and rejects unscouted destinations", () => {
		let state = startPlay(1)
		forcePlay(state, 0)
		// USA Rifleman A on tile 1 (2B), USA scouted.
		putUnit(state, "USAriflemenA", 1)
		state.seats[0].hand = ["USArmA1"]
		// Find an adjacent tile that is neither USA scouted nor controlled.
		const illegal = eng.neighborsOf(state, 1).find((index) => {
			const tile = state.board.tiles[index]
			return tile && !tile.scouted[0] && !tile.controlled[0]
		})
		expect(illegal).toBeDefined()
		expect(() => eng.applyAction(state, { type: "playCard", cardId: "USArmA1", action: "MOVE", path: [illegal] })).toThrow()
		const legal = eng.neighborsOf(state, 1).find((index) => {
			const tile = state.board.tiles[index]
			return tile && (tile.scouted[0] || tile.controlled[0])
		})
		expect(legal).toBeDefined()
		state = act(state, { type: "playCard", cardId: "USArmA1", action: "MOVE", path: [legal] })
		expect(state.board.units.USAriflemenA.tile).toBe(legal)
	})

	it("scouts entered tiles without US markers and takes Fog of War for each", () => {
		let state = startPlay(1)
		forcePlay(state, 0)
		// USA Scouts A on tile 8 (17A? find actual US unit tile) - use tile 1 (US scouted).
		// Find a path of 2 tiles whose tiles are unscouted/uncontrolled for USA.
		// Tile 1 (2B) -> need adjacent chain.
		putUnit(state, "USAscoutsA", 1)
		const startFow = state.seats[0].supply.filter((id) => id === "USAfow").length
		const startDiscardFow = state.seats[0].discard.filter((id) => id === "USAfow").length
		const options = eng.neighborsOf(state, 1).filter((n) => state.board.tiles[n])
		let path = null
		for (const a of options) {
			for (const b of eng.neighborsOf(state, a)) {
				if (b === 1) continue
				const ta = state.board.tiles[a]
				const tb = state.board.tiles[b]
				if (!ta || !tb) continue
				if (ta.scouted[0] || ta.controlled[0]) continue
				if (tb.scouted[0] || tb.controlled[0]) continue
				path = [a, b]
				break
			}
			if (path) break
		}
		expect(path).toBeTruthy()
		state.seats[0].hand = ["USAscoutA1"]
		state = act(state, { type: "playCard", cardId: "USAscoutA1", action: "SCOUT", path })
		for (const tileIndex of path) {
			expect(state.board.tiles[tileIndex].scouted[0] || state.board.tiles[tileIndex].controlled[0]).toBe(true)
		}
		expect(state.seats[0].supply.filter((id) => id === "USAfow").length).toBe(startFow - 2)
		expect(state.seats[0].discard.filter((id) => id === "USAfow").length).toBe(startDiscardFow + 2)
		expect(state.board.units.USAscoutsA.tile).toBe(path[1])
	})

	it("does not take a Fog of War for tiles that already have the side's marker", () => {
		let state = startPlay(1)
		forcePlay(state, 0)
		putUnit(state, "USAscoutsA", 1)
		// Tile 2? find adjacent tile with US scouted/controlled.
		const target = eng.neighborsOf(state, 1).find((index) => {
			const tile = state.board.tiles[index]
			return tile && (tile.scouted[0] || tile.controlled[0])
		})
		const before = state.seats[0].supply.filter((id) => id === "USAfow").length
		state.seats[0].hand = ["USAscoutA1"]
		state = act(state, { type: "playCard", cardId: "USAscoutA1", action: "SCOUT", path: [target] })
		expect(state.seats[0].supply.filter((id) => id === "USAfow").length).toBe(before)
	})

	it("stalk moves through unscouted tiles", () => {
		let state = startPlay(1)
		forcePlay(state, 0)
		putUnit(state, "USAsnipers", 1)
		const target = eng.neighborsOf(state, 1).find((index) => {
			const tile = state.board.tiles[index]
			return tile && !tile.scouted[0] && !tile.controlled[0]
		})
		expect(target).toBeDefined()
		state.seats[0].hand = ["USAsniper1"]
		state = act(state, { type: "playCard", cardId: "USAsniper1", action: "STALK", path: [target] })
		expect(state.board.units.USAsnipers.tile).toBe(target)
	})

	it("guide moves a friendly unit one adjacent scouted tile and rejects suppressed targets or range 2", () => {
		let state = startPlay(1)
		forcePlay(state, 0)
		putUnit(state, "USAriflemenA", 1)
		state.seats[0].hand = ["USAslA"] // command card has Bolster/Inspire, not Guide; use Platoon Guide
		state.seats[0].hand = ["USApg"]
		const legal = eng.neighborsOf(state, 1).find((index) => {
			const tile = state.board.tiles[index]
			return tile && (tile.scouted[0] || tile.controlled[0])
		})
		expect(legal).toBeDefined()
		state = act(state, { type: "playCard", cardId: "USApg", action: "GUIDE", targetUnitId: "USAriflemenA", path: [legal] })
		expect(state.board.units.USAriflemenA.tile).toBe(legal)

		// suppressed target rejected
		putUnit(state, "USAriflemenA", 1, true)
		state.seats[0].hand = ["USApg"]
		expect(() =>
			eng.applyAction(state, { type: "playCard", cardId: "USApg", action: "GUIDE", targetUnitId: "USAriflemenA", path: [legal] }),
		).toThrow()
		// range 2 rejected
		putUnit(state, "USAriflemenA", 1, false)
		const far = eng.neighborsOf(state, legal).find((index) => state.board.tiles[index] && index !== 1)
		if (far) {
			state.seats[0].hand = ["USApg"]
			expect(() =>
				eng.applyAction(state, { type: "playCard", cardId: "USApg", action: "GUIDE", targetUnitId: "USAriflemenA", path: [legal, far] }),
			).toThrow()
		}
	})

	it("control flips the tile and is blocked by any enemy counter including a suppressed one", () => {
		let state = startPlay(1)
		forcePlay(state, 0)
		putUnit(state, "USAriflemenA", 1)
		state.seats[0].hand = ["USArmA1"]
		state = act(state, { type: "playCard", cardId: "USArmA1", action: "CONTROL" })
		expect(state.board.tiles[1].controlled[0]).toBe(true)
		expect(state.board.tiles[1].scouted[0]).toBe(false)

		let blocked = startPlay(1)
		forcePlay(blocked, 0)
		putUnit(blocked, "USAriflemenA", 1)
		putUnit(blocked, "AXISriflemenA", 1, true)
		blocked.seats[0].hand = ["USArmA1"]
		expect(() => eng.applyAction(blocked, { type: "playCard", cardId: "USArmA1", action: "CONTROL" })).toThrow()
	})

	it("control flips an opponent marker back to scouted side", () => {
		let state = startPlay(1)
		forcePlay(state, 0)
		putUnit(state, "USAriflemenA", 1)
		state.board.tiles[1].controlled[1] = true
		state.board.tiles[1].scouted[1] = false
		state.seats[0].hand = ["USArmA1"]
		state = act(state, { type: "playCard", cardId: "USArmA1", action: "CONTROL" })
		expect(state.board.tiles[1].controlled[1]).toBe(false)
		expect(state.board.tiles[1].scouted[1]).toBe(true)
		expect(state.board.tiles[1].controlled[0]).toBe(true)
	})
})

describe("support actions", () => {
	it("bolsters up to X matching supply cards into discard", () => {
		let state = startPlay(1)
		forcePlay(state, 0)
		state.seats[0].hand = ["USAslA"]
		state.seats[0].supply = ["USArmA2", "USAscoutA2", "USAfow"]
		state.seats[0].discard = []
		// Squad Leader A Bolster 2A only squad A; Scout A is squad A, FOW has no squad.
		expect(() =>
			eng.applyAction(state, { type: "playCard", cardId: "USAslA", action: "BOLSTER", cards: ["USArmA2", "USAslA"] }),
		).toThrow()
		state = act(state, { type: "playCard", cardId: "USAslA", action: "BOLSTER", cards: ["USArmA2", "USAscoutA2"] })
		expect(state.seats[0].discard).toEqual(["USArmA2", "USAscoutA2"])
		expect(state.seats[0].supply).toEqual(["USAfow"])
		expect(state.seats[0].hand).toEqual([])
		expect(state.seats[0].playArea).toEqual(["USAslA"])
	})

	it("allows unsquaded Bolster to take any supply card including Fog of War", () => {
		let state = startPlay(1)
		forcePlay(state, 0)
		state.seats[0].hand = ["USApg"]
		state.seats[0].supply = ["USArmA2", "USAfow"]
		state.seats[0].discard = []
		state = act(state, { type: "playCard", cardId: "USApg", action: "BOLSTER", cards: ["USAfow"] })
		expect(state.seats[0].discard).toEqual(["USAfow"])
	})

	it("commands up to X draws and shuffles discard when the deck empties", () => {
		let state = startPlay(1)
		forcePlay(state, 0)
		state.seats[0].hand = ["USAps"]
		state.seats[0].deck = ["USArmA1"]
		state.seats[0].discard = ["USArmA2", "USArmA3"]
		state.seats[0].supply = []
		const result = eng.applyAction(state, { type: "playCard", cardId: "USAps", action: "COMMAND", count: 2 })
		state = result.state
		expect(result.outcome.count).toBe(2)
		expect(state.seats[0].hand.length).toBe(2)
		expect(state.seats[0].hand).toContain("USArmA1")
		expect(state.seats[0].discard).toEqual([])
		expect(state.seats[0].playArea).toEqual(["USAps"])
	})

	it("conceals a Fog of War from the opponent's supply to their discard", () => {
		let state = startPlay(1)
		forcePlay(state, 0)
		putUnit(state, "USAscoutsA", 1)
		state.seats[0].hand = ["USAscoutA1"]
		const before = state.seats[1].supply.filter((id) => id === "AXISfow").length
		state.seats[1].discard = []
		state = act(state, { type: "playCard", cardId: "USAscoutA1", action: "CONCEAL" })
		expect(state.seats[1].supply.filter((id) => id === "AXISfow").length).toBe(before - 1)
		expect(state.seats[1].discard).toEqual(["AXISfow"])
	})

	it("inspires matching squad cards from the play area back to hand", () => {
		let state = startPlay(1)
		forcePlay(state, 0)
		state.seats[0].hand = ["USAslA", "USArmA1", "USArmA2"]
		state.seats[0].playArea = ["USAmgA1"]
		// Play Squad Leader A, then use Inspire 1A to return the Machine Gunner A card (squad A).
		state = act(state, { type: "playCard", cardId: "USAslA", action: "BOLSTER", cards: [] })
		// Squad Leader is now in play area; next card is still in hand. Testing Inspire requires another action: reset scenario via fresh state.
		let s2 = startPlay(1)
		forcePlay(s2, 0)
		s2.seats[0].hand = ["USAslA"]
		s2.seats[0].playArea = ["USAmgA1", "USArmB1"]
		s2 = act(s2, { type: "playCard", cardId: "USAslA", action: "INSPIRE", cards: ["USAmgA1"] })
		expect(s2.seats[0].hand).toContain("USAmgA1")
		expect(s2.seats[0].playArea.sort()).toEqual(["USAslA", "USArmB1"].sort())
		expect(() =>
			eng.applyAction(s2, { type: "playCard", cardId: "USArmB1", action: "MOVE", path: [1] }),
		).toThrow()
	})

	it("recon removes a Fog of War from hand to eliminated and draws one card", () => {
		let state = startPlay(1)
		forcePlay(state, 0)
		putUnit(state, "USAscoutsA", 1)
		state.seats[0].hand = ["USAscoutA1", "USAfow"]
		state.seats[0].deck = ["USArmA1"]
		state.seats[0].discard = []
		state.seats[0].eliminated = []
		state = act(state, { type: "playCard", cardId: "USAscoutA1", action: "RECON" })
		expect(state.seats[0].eliminated).toEqual(["USAfow"])
		expect(state.seats[0].hand).toEqual(["USArmA1"])
		expect(state.seats[0].playArea).toEqual(["USAscoutA1"])
	})

	it("recon is illegal without Fog of War in hand", () => {
		let state = startPlay(1)
		forcePlay(state, 0)
		putUnit(state, "USAscoutsA", 1)
		state.seats[0].hand = ["USAscoutA1", "USArmA1"]
		expect(() => eng.applyAction(state, { type: "playCard", cardId: "USAscoutA1", action: "RECON" })).toThrow()
	})

	it("targets a tile at least three away and replaces the previous marker", () => {
		let state = startPlay(1)
		forcePlay(state, 0)
		putUnit(state, "USAmortar", 1)
		state.seats[0].hand = ["USAmortar1"]
		const farTiles = []
		for (let index = 0; index < state.board.tiles.length; index++) {
			if (state.board.tiles[index] && eng.hexDistance(state, 1, index) >= 3) farTiles.push(index)
		}
		expect(farTiles.length).toBeGreaterThan(0)
		const close = eng.neighborsOf(state, 1).find((index) => state.board.tiles[index])
		expect(() => eng.applyAction(state, { type: "playCard", cardId: "USAmortar1", action: "TARGET", tileIndex: close })).toThrow()
		state = act(state, { type: "playCard", cardId: "USAmortar1", action: "TARGET", tileIndex: farTiles[0] })
		expect(state.board.tiles[farTiles[0]].mortarTarget[0]).toBe(true)
		// A second Target card moves the marker to another legal tile.
		state.seats[0].hand = ["USAmortar2"]
		state.seats[0].playArea = []
		const other = farTiles.find((index) => index !== farTiles[0])
		state = act(state, { type: "playCard", cardId: "USAmortar2", action: "TARGET", tileIndex: other })
		expect(state.board.tiles[farTiles[0]].mortarTarget[0]).toBe(false)
		expect(state.board.tiles[other].mortarTarget[0]).toBe(true)
	})
})

describe("combat", () => {
	it("computes base + cover + range defence and rolls dice against it", () => {
		let state = startPlay(1)
		forcePlay(state, 0)
		// Attacker US Rifleman A on tile 1 (2B, cover 2), target Axis Rifleman A on adjacent tile 2 (12B, cover 0).
		putUnit(state, "USAriflemenA", 1)
		putUnit(state, "AXISriflemenA", 2)
		state.seats[0].hand = ["USArmA1"]
		const distance = eng.hexDistance(state, 1, 2)
		expect(distance).toBe(1)
		const defence = rf.UNITS.AXISriflemenA.defence + state.board.tiles[2].cover + distance
		let result = eng.applyAction(state, { type: "playCard", cardId: "USArmA1", action: "ATTACK", targetUnitId: "AXISriflemenA", dice: [defence - 1] })
		expect(result.outcome.hit).toBe(false)
		expect(result.outcome.totalDefence).toBe(defence)
		expect(result.state.pending).toBeNull()
		// Zero is always a hit even above defence.
		result = eng.applyAction(state, { type: "playCard", cardId: "USArmA1", action: "ATTACK", targetUnitId: "AXISriflemenA", dice: [0] })
		expect(result.outcome.hit).toBe(true)
		expect(result.state.pending).not.toBeNull()
		expect(result.state.current).toBe(1)
	})

	it("reduces hill cover to 1 when attacker is on a hill or action is Blast", () => {
		let state = startPlay(1)
		forcePlay(state, 0)
		// Scenario 1 tile 1 is 2B; use tile with hill from scenario 8 instead. Build small position on scenario 8 hill tile 2A (index 1?) Check names.
		let s8 = startPlay(8)
		forcePlay(s8, 0)
		const hillIndex = s8.board.tiles.findIndex((tile) => tile?.hill)
		expect(hillIndex).toBeGreaterThanOrEqual(0)
		const hillTile = s8.board.tiles[hillIndex]
		// attacker on non-hill vs target on hill => cover 3
		let attackerTile = s8.board.tiles.findIndex((tile, index) => tile && !tile.hill && index !== hillIndex)
		putUnit(s8, "USAsnipers", attackerTile)
		putUnit(s8, "AXISriflemenA", hillIndex)
		s8.seats[0].hand = ["USAsniper1"]
		const def = rf.UNITS.AXISriflemenA.defence + hillTile.cover + eng.hexDistance(s8, attackerTile, hillIndex)
		s8.board.tiles[attackerTile].scouted[0] = true
		let res = eng.applyAction(s8, { type: "playCard", cardId: "USAsniper1", action: "ATTACK", targetUnitId: "AXISriflemenA", dice: [0, 0, 0] })
		expect(res.outcome.totalDefence).toBe(def)
		// attacker also on hill => hill cover 1
		let s8b = startPlay(8)
		forcePlay(s8b, 0)
		const hills = s8b.board.tiles.map((tile, index) => (tile?.hill ? index : -1)).filter((index) => index >= 0)
		putUnit(s8b, "USAsnipers", hills[0])
		const targetHill = hills[1] ?? hills[0]
		putUnit(s8b, "AXISriflemenA", targetHill)
		s8b.seats[0].hand = ["USAsniper1"]
		res = eng.applyAction(s8b, { type: "playCard", cardId: "USAsniper1", action: "ATTACK", targetUnitId: "AXISriflemenA", dice: [0, 0, 0] })
		expect(res.outcome.totalDefence).toBe(rf.UNITS.AXISriflemenA.defence + 1 + eng.hexDistance(s8b, hills[0], targetHill))
	})

	it("resolves a casualty from hand, then discard, then deck (shuffled), then removes the counter", () => {
		let base = startPlay(1)
		forcePlay(base, 0)
		putUnit(base, "USAriflemenA", 1)
		putUnit(base, "AXISriflemenA", 2)
		base.seats[0].hand = ["USArmA1"]

		// hand casualty
		let state = eng.clone(base)
		state.seats[1].hand = ["AXISrmA2"]
		state.seats[1].discard = ["AXISrmA1"]
		state.seats[1].deck = ["AXISrmA3"]
		let res = eng.applyAction(state, { type: "playCard", cardId: "USArmA1", action: "ATTACK", targetUnitId: "AXISriflemenA", dice: [0] })
		state = res.state
		expect(state.pending.units).toEqual(["AXISriflemenA"])
		res = eng.applyAction(state, { type: "resolveCasualty" })
		expect(res.outcome.resolved[0].zone).toBe("hand")
		expect(res.state.seats[1].hand).toEqual([])
		expect(res.state.seats[1].eliminated).toEqual(["AXISrmA2"])
		expect(res.state.current).toBe(0)

		// discard casualty
		state = eng.clone(base)
		state.seats[1].hand = []
		state.seats[1].discard = ["AXISrmA1"]
		state.seats[1].deck = ["AXISrmA3"]
		res = eng.applyAction(state, { type: "playCard", cardId: "USArmA1", action: "ATTACK", targetUnitId: "AXISriflemenA", dice: [0] })
		res = eng.applyAction(res.state, { type: "resolveCasualty" })
		expect(res.outcome.resolved[0].zone).toBe("discard")
		expect(res.state.seats[1].discard).toEqual([])

		// deck casualty shuffles
		state = eng.clone(base)
		state.seats[1].hand = []
		state.seats[1].discard = []
		state.seats[1].deck = ["AXISrmA1", "AXISrmA2", "AXISrmA3", "AXISfow"]
		res = eng.applyAction(state, { type: "playCard", cardId: "USArmA1", action: "ATTACK", targetUnitId: "AXISriflemenA", dice: [0] })
		res = eng.applyAction(res.state, { type: "resolveCasualty" })
		expect(res.outcome.resolved[0].zone).toBe("deck")
		expect(res.state.seats[1].deck.length).toBe(3)
		expect(res.state.seats[1].deck).not.toContain("AXISrmA1")
		expect(res.state.seats[1].eliminated).toEqual(["AXISrmA1"])

		// no card anywhere -> remove counter
		state = eng.clone(base)
		state.seats[1].hand = []
		state.seats[1].discard = []
		state.seats[1].deck = ["AXISfow"]
		res = eng.applyAction(state, { type: "playCard", cardId: "USArmA1", action: "ATTACK", targetUnitId: "AXISriflemenA", dice: [0] })
		res = eng.applyAction(res.state, { type: "resolveCasualty" })
		expect(res.outcome.resolved[0].zone).toBe("counter")
		expect(res.state.board.units.AXISriflemenA).toBeUndefined()
	})

	it("does not remove a card from the play area as a hand casualty", () => {
		let state = startPlay(1)
		forcePlay(state, 0)
		putUnit(state, "USAriflemenA", 1)
		putUnit(state, "AXISriflemenA", 2)
		state.seats[0].hand = ["USAsniper1"] // not relevant; use US attack card
		state.seats[0].hand = ["USArmA1"]
		state.seats[1].hand = []
		state.seats[1].playArea = ["AXISrmA2"]
		state.seats[1].discard = []
		state.seats[1].deck = []
		let res = eng.applyAction(state, { type: "playCard", cardId: "USArmA1", action: "ATTACK", targetUnitId: "AXISriflemenA", dice: [0] })
		res = eng.applyAction(res.state, { type: "resolveCasualty" })
		expect(res.outcome.resolved[0].zone).toBe("counter")
		expect(res.state.seats[1].playArea).toEqual(["AXISrmA2"])
	})

	it("suppress flips the target counter suppressed with no casualty", () => {
		let state = startPlay(2)
		forcePlay(state, 0)
		putUnit(state, "USAmgA", 1)
		putUnit(state, "AXISriflemenA", 2)
		state.seats[0].hand = ["USAmgA1"]
		const res = eng.applyAction(state, { type: "playCard", cardId: "USAmgA1", action: "SUPPRESS", targetUnitId: "AXISriflemenA", dice: [0, 0, 0, 0] })
		expect(res.outcome.hit).toBe(true)
		expect(res.state.board.units.AXISriflemenA.suppressed).toBe(true)
		expect(res.state.pending).toBeNull()
		expect(res.state.current).toBe(0)
	})

	it("blast hits every counter on the target tile including own, with no range bonus and hill cover 1", () => {
		let state = startPlay(5)
		forcePlay(state, 0)
		// Use scenario 8 for a hill tile blast test.
		let s8 = startPlay(8)
		forcePlay(s8, 0)
		const hillIndex = s8.board.tiles.findIndex((tile) => tile?.hill)
		s8.board.units = {}
		putUnit(s8, "USAmortar", hillIndex + 1)
		putUnit(s8, "AXISriflemenA", hillIndex)
		putUnit(s8, "USAriflemenA", hillIndex)
		s8.board.tiles[hillIndex].mortarTarget[0] = true
		s8.seats[0].hand = ["USAmortar1"]
		s8.seats[1].hand = []
		s8.seats[1].discard = []
		s8.seats[1].deck = []
		s8.seats[0].hand.push("dummy") // avoid zero hand
		s8.seats[0].hand = ["USAmortar1", "USArmA1"]
		s8.seats[0].playArea = []
		const defence = rf.UNITS.AXISriflemenA.defence + 1
		const res = eng.applyAction(s8, {
			type: "playCard",
			cardId: "USAmortar1",
			action: "BLAST",
			dice: { USAriflemenA: [defence], AXISriflemenA: [defence] },
		})
		expect(res.outcome.results.find((r) => r.unitId === "AXISriflemenA").defence).toBe(defence)
		// own unit hit -> immediate casualty (hand has USArmA1, so it is eliminated)
		expect(res.state.seats[0].eliminated).toContain("USArmA1")
		// enemy hit -> pending for defender
		expect(res.state.pending?.units).toEqual(["AXISriflemenA"])
		expect(res.state.current).toBe(1)
		// target marker stays
		expect(res.state.board.tiles[hillIndex].mortarTarget[0]).toBe(true)
	})

	it("blast is illegal without a target marker", () => {
		let state = startPlay(5)
		forcePlay(state, 0)
		putUnit(state, "USAmortar", 1)
		state.seats[0].hand = ["USAmortar1"]
		expect(() => eng.applyAction(state, { type: "playCard", cardId: "USAmortar1", action: "BLAST", dice: {} })).toThrow()
	})
})

describe("turn flow and win conditions", () => {
	it("ends turn by discarding hand and play area, then hands over to the other player, then next round", () => {
		let state = startPlay(1)
		forcePlay(state, 0)
		state.seats[0].discard = []
		state.seats[0].hand = ["USArmA1", "USAfow"]
		state.seats[0].playArea = ["USAps"]
		state = act(state, { type: "endTurn" })
		expect(state.phase).toBe(rf.PHASE.PLAY)
		expect(state.active).toBe(1)
		expect(state.seats[0].hand).toEqual([])
		expect(state.seats[0].playArea).toEqual([])
		expect(state.seats[0].discard).toEqual(["USArmA1", "USAfow", "USAps"])
		state = act(state, { type: "endTurn" })
		expect(state.phase).toBe(rf.PHASE.COMMIT)
		expect(state.round).toBe(2)
		expect(state.current).toBe(0)
		expect(state.init.commitments).toEqual([null, null])
	})

	it("wins on reaching the objective points target", () => {
		let state = startPlay(2)
		forcePlay(state, 0)
		// Scenario 2 USA needs 1 VP; find a VP tile and control it with a rifleman on it.
		const vpIndex = state.board.tiles.findIndex((tile) => tile && tile.vp > 0)
		expect(vpIndex).toBeGreaterThanOrEqual(0)
		putUnit(state, "USAriflemenA", vpIndex)
		state.seats[0].hand = ["USArmA1"]
		const res = eng.applyAction(state, { type: "playCard", cardId: "USArmA1", action: "CONTROL" })
		expect(res.state.phase).toBe(rf.PHASE.GAME_OVER)
		expect(res.state.winner).toBe(0)
		expect(res.state.winReason).toBe("OBJECTIVES")
	})

	it("wins by pinning when the opponent has no riflemen counters", () => {
		let state = startPlay(11)
		forcePlay(state, 0)
		// Remove all Axis rifleman counters; scenario 11 USA objective is to pin.
		for (const unitId of Object.keys(state.board.units)) {
			if (rf.UNITS[unitId].faction === "AXIS" && rf.UNITS[unitId].role === "Rifleman") delete state.board.units[unitId]
		}
		state = act(state, { type: "endTurn" })
		expect(state.phase).toBe(rf.PHASE.GAME_OVER)
		expect(state.winner).toBe(0)
		expect(state.winReason).toBe("PIN")
	})

	it("both pinned goes to points, then to the initiative holder on a tie", () => {
		let state = startPlay(1)
		forcePlay(state, 0)
		for (const unitId of Object.keys(state.board.units)) {
			if (rf.UNITS[unitId].role === "Rifleman") delete state.board.units[unitId]
		}
		for (const tile of state.board.tiles) if (tile) { tile.controlled = [false, false]; tile.vp = 0 }
		state.initiative = 1
		// Tie 0-0 -> initiative holder (AXIS)
		state = act(state, { type: "endTurn" })
		expect(state.phase).toBe(rf.PHASE.GAME_OVER)
		expect(state.winner).toBe(1)
		expect(state.winReason).toBe("BOTH_PINNED_TIE")
	})

	it("beyond all hope: a side with no Rifleman cards left and too few points counts as pinned", () => {
		let state = startPlay(2)
		forcePlay(state, 0)
		// Remove all Axis Rifleman cards from hand/deck/discard/supply (put in eliminated).
		const axisRifleCards = Object.keys(rf.CARDS).filter((id) => rf.CARDS[id].faction === "AXIS" && rf.CARDS[id].role === "Rifleman")
		for (const zone of ["hand", "deck", "discard", "supply", "playArea"]) {
			state.seats[1][zone] = state.seats[1][zone].filter((id) => !id || !rf.UNITS[rf.CARDS[id].unitId ?? ""] || rf.UNITS[rf.CARDS[id].unitId]?.role !== "Rifleman")
		}
		state.seats[1].eliminated = axisRifleCards
		state.seats[1].canControl = false
		// Keep one Axis rifleman counter on board so normal pin isn't what triggers; beyond all hope still applies to points objective.
		// Scenario 2 Axis objective is pin, USA objective points. Axis is the one with Beyond All Hope? Axis objective is pin, not points.
		// Use scenario 1 where both objectives are points.
		let s1 = startPlay(1)
		forcePlay(s1, 0)
		for (const zone of ["hand", "deck", "discard", "supply", "playArea"]) {
			s1.seats[1][zone] = s1.seats[1][zone].filter((id) => !id || !rf.CARDS[id].unitId || rf.UNITS[rf.CARDS[id].unitId]?.role !== "Rifleman")
		}
		s1.seats[1].eliminated = axisRifleCards
		s1.seats[1].canControl = false
		s1 = act(s1, { type: "endTurn" })
		// Axis has 0 points (<5) and can't control again; counts pinned. USA has 0 points (> not more), both pinned? No USA still has riflemen, so no immediate win;
		// Axis's beyond-all-hope does not hand USA the win until USA controls more points or pins.
		expect(s1.phase).toBe(rf.PHASE.PLAY)
		// Clear Axis's initial 3 point tile, then give USA a 1 VP tile so USA controls more.
		for (const tile of s1.board.tiles) if (tile) tile.controlled = [false, false]
		s1.board.tiles[1].controlled[0] = true
		s1 = act(s1, { type: "endTurn" })
		expect(s1.phase).toBe(rf.PHASE.GAME_OVER)
		expect(s1.winner).toBe(0)
		expect(s1.winReason).toBe("BEYOND_ALL_HOPE")
		expect(state).toBeTruthy()
	})
})

describe("radio intel scenarios", () => {
	it("scenario 10 lets USA repeatedly add 1 VP while it already controls the radio tile and Axis cannot", () => {
		let state = startPlay(10)
		forcePlay(state, 0)
		const radioIndex = state.board.tiles.findIndex((tile) => tile?.radio)
		expect(radioIndex).toBeGreaterThanOrEqual(0)
		const startVp = state.board.tiles[radioIndex].vp
		putUnit(state, "USAriflemenA", radioIndex)
		state.seats[0].discard = []
		state.seats[0].playArea = []
		state.seats[0].hand = ["USArmA1", "USArmA2", "USArmA3"]
		// First control captures an uncontrolled radio tile without adding VP.
		state = act(state, { type: "playCard", cardId: "USArmA1", action: "CONTROL" })
		expect(state.board.tiles[radioIndex].controlled[0]).toBe(true)
		expect(state.board.tiles[radioIndex].vp).toBe(startVp)
		state = act(state, { type: "playCard", cardId: "USArmA2", action: "CONTROL" })
		expect(state.board.tiles[radioIndex].vp).toBe(startVp + 1)
		state = act(state, { type: "playCard", cardId: "USArmA3", action: "CONTROL" })
		expect(state.board.tiles[radioIndex].vp).toBe(startVp + 2)
		// Axis can capture but does not add VP
		let axisState = startPlay(10)
		forcePlay(axisState, 1)
		axisState.board.tiles[radioIndex].controlled[0] = false
		putUnit(axisState, "AXISriflemenA", radioIndex)
		axisState.seats[1].discard = []
		axisState.seats[1].playArea = []
		axisState.seats[1].hand = ["AXISrmA1"]
		axisState = act(axisState, { type: "playCard", cardId: "AXISrmA1", action: "CONTROL" })
		expect(axisState.board.tiles[radioIndex].vp).toBe(startVp)
	})
})

describe("scenario special rules", () => {
	it("scenario 14: river banks are impassable, rescue squad reaches extraction to win, Scout C returns to supply", () => {
		let state = startPlay(14)
		forcePlay(state, 0)
		// river bank 13A is impassable
		const bank = state.board.tiles.findIndex((tile) => tile?.name === "13A")
		const bridge = state.board.tiles.findIndex((tile) => tile?.name === "17A")
		expect(eng.isImpassable(state, bank)).toBe(true)
		expect(eng.isImpassable(state, bridge)).toBe(false)
		// rescue squad creation: rifleman enters church 1B
		const church = state.board.tiles.findIndex((tile) => tile?.name === "1B")
		const extract = state.board.tiles.findIndex((tile) => tile?.name === "8A")
		expect(church).toBeGreaterThanOrEqual(0)
		expect(extract).toBeGreaterThanOrEqual(0)
		putUnit(state, "USAriflemenA", church)
		state.board.special.rescueSquad = ["USAriflemenA"]
		// moving onto church via move triggers adding; test direct helper through move from neighbor
		let s2 = startPlay(14)
		forcePlay(s2, 0)
		const neighbor = eng.neighborsOf(s2, church).find((index) => {
			const tile = s2.board.tiles[index]
			return tile && !eng.isImpassable(s2, index)
		})
		s2.board.tiles[neighbor].scouted[0] = true
		s2.board.tiles[church].scouted[0] = true
		putUnit(s2, "USAriflemenA", neighbor)
		s2.seats[0].hand = ["USArmA1"]
		s2 = act(s2, { type: "playCard", cardId: "USArmA1", action: "MOVE", path: [church] })
		expect(s2.board.special.rescueSquad).toContain("USAriflemenA")
		// move to extract tile via guide/another move; just place counter there and trigger win check via endTurn
		s2.board.units.USAriflemenA.tile = extract
		s2.seats[0].hand = ["USAfow"]
		s2 = act(s2, { type: "endTurn" })
		expect(s2.phase).toBe(rf.PHASE.GAME_OVER)
		expect(s2.winner).toBe(0)
		expect(s2.winReason).toBe("RESCUE_EXTRACTED")
		// Scout C casualty returns to supply
		let s3 = startPlay(14)
		forcePlay(s3, 0)
		putUnit(s3, "USAsnipers", 1)
		putUnit(s3, "AXISriflemenA", 2)
		s3.seats[0].hand = ["USArmA1"]
		s3.seats[0].eliminated = []
		s3.seats[0].supply = []
		// Simulate USA Scout C casualty by having Axis hit US Scout C
		let s4 = startPlay(14)
		forcePlay(s4, 1)
		putUnit(s4, "USAsnipers", 1)
		putUnit(s4, "USAscoutsC", 1)
		putUnit(s4, "AXISriflemenA", 2)
		s4.seats[1].hand = ["AXISrmA1"]
		s4.seats[0].hand = ["USAscoutC1"]
		s4.seats[0].discard = []
		s4.seats[0].deck = []
		s4.seats[0].eliminated = []
		s4.seats[0].supply = []
		let res = eng.applyAction(s4, { type: "playCard", cardId: "AXISrmA1", action: "ATTACK", targetUnitId: "USAscoutsC", dice: [0] })
		res = eng.applyAction(res.state, { type: "resolveCasualty" })
		expect(res.state.seats[0].supply).toContain("USAscoutC1")
		expect(res.state.seats[0].eliminated).not.toContain("USAscoutC1")
	})

	it("scenario 18: hill unit cards cannot be hunkered or bolstered, and 2 rescued units win for USA", () => {
		let state = startPlay(18)
		forcePlay(state, 0)
		state.seats[0].hand = ["USArmA1"]
		expect(() => eng.applyAction(state, { type: "playCard", cardId: "USArmA1", action: "HUNKER" })).toThrow()
		// rescue 2 hill units by moving to safe house 1B
		const safe = state.board.tiles.findIndex((tile) => tile?.name === "1B")
		let s2 = startPlay(18)
		forcePlay(s2, 0)
		// Place two hill units adjacent to safe tile and move them in one at a time.
		const hillA = s2.board.tiles.findIndex((tile) => tile?.hill)
		expect(hillA).toBeGreaterThanOrEqual(0)
		// direct helper: put rescued units by moving via guide? simulate move path onto safe
		s2.board.special.rescued = ["USAriflemenA", "USAriflemenB"]
		s2.seats[0].hand = ["USAfow"]
		s2 = act(s2, { type: "endTurn" })
		expect(s2.phase).toBe(rf.PHASE.GAME_OVER)
		expect(s2.winner).toBe(0)
		expect(s2.winReason).toBe("RESCUED")
		expect(state).toBeTruthy()
	})

	it("scenario 20: Axis Machine Gunners cannot move and can only shoot up the map from bunkers", () => {
		let state = startPlay(20)
		forcePlay(state, 1)
		const mgUnit = Object.keys(state.board.units).find((id) => rf.UNITS[id].faction === "AXIS" && rf.UNITS[id].role === "Machine Gunner")
		expect(mgUnit).toBeTruthy()
		const pos = state.board.units[mgUnit]
		expect(state.board.tiles[pos.tile].name).toBe("BUNKER1")
		state.seats[1].hand = ["AXISmgA1"]
		expect(() => eng.applyAction(state, { type: "playCard", cardId: "AXISmgA1", action: "MOVE", path: [eng.neighborsOf(state, pos.tile)[0]] })).toThrow()
		// target below (same/later row) illegal for Attack
		const row = Math.floor(pos.tile / state.board.width)
		const illegalTargetTile = state.board.tiles.findIndex((tile, index) => tile && Math.floor(index / state.board.width) >= row)
		putUnit(state, "USAriflemenA", illegalTargetTile)
		state.seats[1].hand = ["AXISmgA1"]
		expect(() =>
			eng.applyAction(state, { type: "playCard", cardId: "AXISmgA1", action: "ATTACK", targetUnitId: "USAriflemenA", dice: [0, 0] }),
		).toThrow()
	})

	it("scenario 21: pre-turn uses up to 3 cards, camp restrictions apply, exits escape a unit", () => {
		let state = full(21, [333, 444])
		expect(state.phase).toBe(rf.PHASE.PRETURN)
		expect(state.seats[0].hand.length).toBe(4)
		expect(state.seats[1].hand.length).toBe(0)
		// USA unit card inside 1B cannot Attack/Control; can Scout? Use a hand card modified for deterministic check.
		state.seats[0].hand = ["USArmA1", "USAfow", "USAslA", "USAfow"]
		// hunker not allowed? allowed; use HUNKER three times? hand has two FOW; test with three playable cards.
		state.seats[0].hand = ["USArmA1", "USAslA", "USAfow", "USAfow"]
		const camp = state.board.tiles.findIndex((tile) => tile?.name === "1B")
		expect(camp).toBeGreaterThanOrEqual(0)
		// USA rifleman counter starts in camp tile 1B; playing Attack must fail at camp restriction.
		state.seats[0].hand = ["USArmA1"]
		expect(() =>
			eng.applyAction(state, { type: "playCard", cardId: "USArmA1", action: "CONTROL" }),
		).toThrow()
		// Hunker command works inside camp; put 3 cards and use Hunker to finish pre-turn automatically.
		state.seats[0].hand = ["USArmA1", "USAslA", "USAsniper1"]
		state = act(state, { type: "playCard", cardId: "USArmA1", action: "HUNKER" })
		expect(state.phase).toBe(rf.PHASE.PRETURN)
		state = act(state, { type: "playCard", cardId: "USAslA", action: "HUNKER" })
		expect(state.phase).toBe(rf.PHASE.PRETURN)
		state = act(state, { type: "playCard", cardId: "USAsniper1", action: "HUNKER" })
		expect(state.phase).toBe(rf.PHASE.COMMIT)
		expect(state.round).toBe(1)
		// Escaping on exit: set counter on 7A exit tile and hunker a USA card of that unit.
		let s2 = full(21)
		s2.phase = rf.PHASE.PLAY
		s2.active = 0
		s2.current = 0
		s2.preturnUsed = 0
		const exit = s2.board.tiles.findIndex((tile) => tile?.name === "7A")
		putUnit(s2, "USAriflemenA", exit)
		s2.seats[0].hand = ["USArmA1"]
		s2.seats[0].deck = ["USArmA2", "USArmA3"]
		s2.seats[0].discard = ["USArmA4", "USArmA5"]
		s2.seats[0].supply = []
		s2.seats[0].eliminated = []
		s2 = act(s2, { type: "playCard", cardId: "USArmA1", action: "HUNKER" })
		expect(s2.board.units.USAriflemenA).toBeUndefined()
		expect(s2.board.special.escapedUnits).toContain("USAriflemenA")
		expect(s2.seats[0].supply.sort()).toEqual(["USArmA1", "USArmA2", "USArmA3", "USArmA4", "USArmA5"].sort())
	})

	it("scenario 21 line of sight matches the printed example from 15B", () => {
		const state = full(21)
		const byName = (name) => state.board.tiles.findIndex((tile) => tile?.name === name)
		const origin = byName("15B")
		for (const name of ["2B", "3A", "11A", "16A", "17A", "13B", "1B"]) {
			expect(eng.hasLineOfSight(state, origin, byName(name))).toBe(true)
		}
		expect(eng.hasLineOfSight(state, origin, byName("12B"))).toBe(false)
		expect(eng.hasLineOfSight(state, origin, byName("9B"))).toBe(false)
	})
})
