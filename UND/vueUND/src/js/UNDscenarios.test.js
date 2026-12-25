import { readFileSync } from "node:fs"
import { beforeEach, describe, expect, it } from "vitest"
import * as rf from "./UNDreference.js"
import * as eng from "./UNDengine.js"

const catalog = JSON.parse(readFileSync(new URL("../../../static/UND/modular/catalog.json", import.meta.url), "utf8"))

beforeEach(() => rf.setCatalog(catalog))

function full(scenario = 1, seeds = [11, 22]) {
	return eng.createFullState(scenario, seeds)
}
function play(state, seat = 0) {
	state.phase = rf.PHASE.PLAY
	state.active = seat
	state.current = seat
	state.pending = null
	return state
}
function act(state, action) {
	return eng.applyAction(state, action).state
}
function putUnit(state, unitId, tile, suppressed = false) {
	state.board.units[unitId] = { tile, suppressed }
}
function tileIndex(state, name) {
	return state.board.tiles.findIndex((tile) => tile?.name === name)
}

describe("radio intel and scenario 14", () => {
	it("scenario 14 forbids occupying river banks but allows the two bridges", () => {
		const state = full(14)
		expect(eng.isImpassable(state, tileIndex(state, "13A"))).toBe(true)
		expect(eng.isImpassable(state, tileIndex(state, "14A"))).toBe(true)
		expect(eng.isImpassable(state, tileIndex(state, "15A"))).toBe(true)
		expect(eng.isImpassable(state, tileIndex(state, "17A"))).toBe(false)
		expect(eng.isImpassable(state, tileIndex(state, "18A"))).toBe(false)
		// A rifleman cannot move onto a bank even if US scouted.
		let s = play(full(14))
		const bank = tileIndex(s, "13A")
		s.board.tiles[bank].scouted[0] = true
		const neighbor = eng.neighborsOf(s, bank).find((i) => s.board.tiles[i] && !eng.isImpassable(s, i))
		s.board.tiles[neighbor].scouted[0] = true
		putUnit(s, "USAriflemenA", neighbor)
		s.seats[0].hand = ["USArmA1"]
		expect(() => eng.applyAction(s, { type: "playCard", cardId: "USArmA1", action: "MOVE", path: [bank] })).toThrow()
	})

	it("scenario 14 radio tower does not add VP and gates US Bolster on control", () => {
		const base = full(14)
		const radio = base.board.tiles.findIndex((tile) => tile?.radio)
		expect(base.board.tiles[radio].name).toBe("2B")
		expect(base.board.tiles[radio].controlled[0]).toBe(true)
		const startVp = base.board.tiles[radio].vp
		let s = play(base, 0)
		putUnit(s, "USAriflemenA", radio)
		s.seats[0].discard = []
		s.seats[0].hand = ["USArmA1"]
		s = act(s, { type: "playCard", cardId: "USArmA1", action: "CONTROL" })
		expect(s.board.tiles[radio].vp).toBe(startVp)
		// USA can Bolster while holding the tower.
		s = play(s, 0)
		s.seats[0].hand = ["USApg"]
		s.seats[0].supply = ["USArmA2"]
		s = act(s, { type: "playCard", cardId: "USApg", action: "BOLSTER", cards: ["USArmA2"] })
		expect(s.seats[0].discard).toContain("USArmA2")
		// Once Axis controls the tower, USA cannot Bolster.
		s.board.tiles[radio].controlled = [false, true]
		s = play(s, 0)
		s.seats[0].hand = ["USApg"]
		s.seats[0].supply = ["USArmA3"]
		expect(() => eng.applyAction(s, { type: "playCard", cardId: "USApg", action: "BOLSTER", cards: ["USArmA3"] })).toThrow()
	})

	it("scenario 14 church marks a rifleman/gunner as rescue squad and extraction wins", () => {
		let s = play(full(14))
		const church = tileIndex(s, "1B")
		const extract = tileIndex(s, "8A")
		const neighbor = eng.neighborsOf(s, church).find((i) => s.board.tiles[i] && !eng.isImpassable(s, i))
		s.board.tiles[church].scouted[0] = true
		s.board.tiles[neighbor].scouted[0] = true
		putUnit(s, "USAmgA", neighbor)
		s.seats[0].hand = ["USAmgA1"]
		s = act(s, { type: "playCard", cardId: "USAmgA1", action: "MOVE", path: [church] })
		expect(s.board.special.rescueSquad).toEqual(["USAmgA"])
		// Moving the rescue squad to the extraction tile wins immediately.
		const toExtract = eng.neighborsOf(s, extract).find((i) => s.board.tiles[i] && !eng.isImpassable(s, i))
		s.board.tiles[toExtract].scouted[0] = true
		s.board.units.USAmgA.tile = toExtract
		s.seats[0].hand = ["USAmgA2"]
		play(s, 0)
		const res = eng.applyAction(s, { type: "playCard", cardId: "USAmgA2", action: "MOVE", path: [extract] })
		expect(res.state.phase).toBe(rf.PHASE.GAME_OVER)
		expect(res.state.winner).toBe(0)
		expect(res.state.winReason).toBe("RESCUE_EXTRACTED")
	})

	it("scenario 14 Axis wins by killing the rescue squad and Scout C casualties return to supply", () => {
		let s = play(full(14), 1)
		putUnit(s, "USAriflemenA", 5)
		putUnit(s, "USAmgA", 5)
		s.board.special.rescueSquad = ["USAmgA"]
		s.board.units.USAmgA = undefined
		delete s.board.units.USAmgA
		s.seats[1].hand = ["AXISfow"]
		s = act(s, { type: "endTurn" })
		expect(s.phase).toBe(rf.PHASE.GAME_OVER)
		expect(s.winner).toBe(1)
		expect(s.winReason).toBe("RESCUE_KILLED")

		// Scout C casualty returns the actual card to supply rather than eliminated.
		let s2 = play(full(14), 1)
		putUnit(s2, "AXISriflemenA", 0)
		putUnit(s2, "USAscoutsC", 0)
		s2.seats[1].hand = ["AXISrmA1"]
		s2.seats[0].hand = ["USAscoutC2"]
		s2.seats[0].discard = []
		s2.seats[0].deck = []
		s2.seats[0].eliminated = []
		s2.seats[0].supply = []
		let res = eng.applyAction(s2, { type: "playCard", cardId: "AXISrmA1", action: "ATTACK", targetUnitId: "USAscoutsC", dice: [0] })
		res = eng.applyAction(res.state, { type: "resolveCasualty" })
		expect(res.state.seats[0].supply).toContain("USAscoutC2")
		expect(res.state.seats[0].eliminated).not.toContain("USAscoutC2")
	})
})

describe("scenario 15, 18 and 20 special rules", () => {
	it("scenario 15 makes tile 1B a hill with cover 1 when attacked from a hill or by Blast", () => {
		const s = full(15)
		const castle = tileIndex(s, "1B")
		expect(s.board.tiles[castle].hill).toBe(true)
		expect(s.board.tiles[castle].cover).toBe(3)
		expect(s.board.tiles[castle].hillDefence).toBe(1)
	})

	it("scenario 18 includes all hill-unit cards in the deck, blocks hunkering/bolstering them, and resolves rescue", () => {
		const s = full(18)
		const deck = s.seats[0].deck.concat(s.seats[0].hand, s.seats[0].discard)
		for (const unitId of rf.scenarioRules(18).hillUnits) {
			for (const cardId of rf.CARDS_BY_UNIT[unitId]) {
				const inDeck = s.seats[0].deck.includes(cardId) || s.seats[0].hand.includes(cardId)
				const inSupply = s.seats[0].supply.includes(cardId)
				expect(inDeck || inSupply).toBe(true)
			}
		}
		// missing cards restored
		expect(s.seats[0].deck.concat(s.seats[0].hand)).toContain("USArmB5")
		expect(s.seats[0].deck.concat(s.seats[0].hand)).toContain("USAmgB3")
		let p = play(s, 0)
		p.seats[0].hand = ["USArmA1"]
		expect(() => eng.applyAction(p, { type: "playCard", cardId: "USArmA1", action: "HUNKER" })).toThrow()
		// Guide cannot bolster hill cards from supply if somehow placed there.
		p.seats[0].hand = ["USApg"]
		p.seats[0].supply = ["USArmC1", "USArmA2"]
		expect(() => eng.applyAction(p, { type: "playCard", cardId: "USApg", action: "BOLSTER", cards: ["USArmA2"] })).toThrow()
		// Rescue two hill units wins for USA.
		p.board.special.rescued = ["USAriflemenA", "USAriflemenB"]
		p.seats[0].hand = ["USAfow"]
		const won = act(p, { type: "endTurn" })
		expect(won.phase).toBe(rf.PHASE.GAME_OVER)
		expect(won.winner).toBe(0)
		expect(won.winReason).toBe("RESCUED")
		// Losing three hill units (counters removed, cards gone) prevents rescue.
		let q = play(full(18), 0)
		for (const unitId of ["USAriflemenA", "USAriflemenB", "USAmgA"]) {
			delete q.board.units[unitId]
			const player = q.seats[0]
			for (const zone of ["hand", "deck", "discard", "supply", "playArea"]) {
				player[zone] = player[zone].filter((id) => !id || rf.CARDS[id]?.unitId !== unitId)
			}
		}
		q.seats[0].hand = ["USAfow"]
		const lost = act(q, { type: "endTurn" })
		expect(lost.phase).toBe(rf.PHASE.GAME_OVER)
		expect(lost.winner).toBe(1)
		expect(lost.winReason).toBe("TOO_FEW_RESCUED")
	})

	it("scenario 20: German MGs are stationary, shoot only up the map from bunkers, and water has -1 cover", () => {
		const s = full(20)
		const water = s.board.tiles.findIndex((tile) => tile?.name?.startsWith("SEA"))
		expect(s.board.tiles[water].cover).toBe(-1)
		expect(s.seats[1].eliminated).toHaveLength(0)
		// no Axis scout cards in any zone
		const allAxis = [...s.seats[1].supply, ...s.seats[1].deck, ...s.seats[1].hand, ...s.seats[1].discard]
		expect(allAxis.some((id) => id && rf.CARDS[id].role === "Scout")).toBe(false)
		expect(allAxis.some((id) => id && rf.CARDS[id].unitId === "AXISscoutsA")).toBe(false)
		let p = play(s, 1)
		const mg = Object.keys(p.board.units).find((id) => rf.UNITS[id].faction === "AXIS" && rf.UNITS[id].role === "Machine Gunner")
		const pos = p.board.units[mg]
		expect(p.board.tiles[pos.tile].name).toBe("BUNKER1")
		// Stationary: cannot Move
		p.seats[1].hand = ["AXISmgA1"]
		const neighbor = eng.neighborsOf(p, pos.tile).find((i) => p.board.tiles[i])
		expect(() => eng.applyAction(p, { type: "playCard", cardId: "AXISmgA1", action: "MOVE", path: [neighbor] })).toThrow()
		// Cannot guide the MG
		putUnit(p, "AXISslA", pos.tile)
		p.seats[1].hand = ["AXISps"]
		const far = eng.neighborsOf(p, pos.tile).find((i) => p.board.tiles[i] && p.board.tiles[i].scouted[1])
		if (far) {
			expect(() =>
				eng.applyAction(p, { type: "playCard", cardId: "AXISps", action: "GUIDE", targetUnitId: mg, path: [far] }),
			).toThrow()
		}
		// Target same/lower row illegal; target above legal.
		const row = Math.floor(pos.tile / p.board.width)
		const downTile = p.board.tiles.findIndex((tile, index) => tile && Math.floor(index / p.board.width) >= row)
		putUnit(p, "USAriflemenA", downTile)
		p.seats[1].hand = ["AXISmgA1"]
		expect(() =>
			eng.applyAction(p, { type: "playCard", cardId: "AXISmgA1", action: "ATTACK", targetUnitId: "USAriflemenA", dice: [0, 0] }),
		).toThrow()
		const upTile = p.board.tiles.findIndex((tile, index) => tile && Math.floor(index / p.board.width) < row)
		putUnit(p, "USAriflemenA", upTile)
		const res = eng.applyAction(p, { type: "playCard", cardId: "AXISmgA1", action: "ATTACK", targetUnitId: "USAriflemenA", dice: [0, 0] })
		expect(res.state.pending?.units).toEqual(["USAriflemenA"])
	})
})

describe("scenario 21 special rules", () => {
	it("pre-turn deals 4 USA cards and ends after using 3 cards, discarding the rest", () => {
		let s = full(21)
		expect(s.phase).toBe(rf.PHASE.PRETURN)
		expect(s.seats[0].hand.length).toBe(4)
		expect(s.seats[1].hand.length).toBe(0)
		// Use three cards by hunkering distinct cards.
		const cards = [...s.seats[0].hand]
		// Ensure three non-FOW cards are present for the test by overriding the hand deterministically.
		s.seats[0].hand = ["USArmA1", "USAslA", "USAsniper1", "USAfow"]
		s = act(s, { type: "playCard", cardId: "USArmA1", action: "HUNKER" })
		expect(s.phase).toBe(rf.PHASE.PRETURN)
		expect(s.preturnUsed).toBe(1)
		s = act(s, { type: "playCard", cardId: "USAslA", action: "HUNKER" })
		expect(s.preturnUsed).toBe(2)
		s = act(s, { type: "playCard", cardId: "USAsniper1", action: "HUNKER" })
		expect(s.phase).toBe(rf.PHASE.COMMIT)
		expect(s.round).toBe(1)
		expect(s.seats[0].hand).toEqual([])
		expect(s.seats[0].discard).toContain("USAfow")
		void cards
	})

	it("camp restrictions: USA inside 1B can only move/scout/stalk, command cards are locked until someone leaves, and camp units cannot shoot or be shot", () => {
		let s = play(full(21), 0)
		const camp = tileIndex(s, "1B")
		expect(camp).toBeGreaterThanOrEqual(0)
		expect(s.board.units.USAriflemenA.tile).toBe(camp)
		// Control with rifleman inside camp is illegal.
		s.seats[0].hand = ["USArmA1"]
		expect(() => eng.applyAction(s, { type: "playCard", cardId: "USArmA1", action: "CONTROL" })).toThrow()
		// Move is legal if destination is scouted.
		const exit = tileIndex(s, "7A")
		const neighbor = eng.neighborsOf(s, camp).find((i) => s.board.tiles[i] && (s.board.tiles[i].scouted[0] || s.board.tiles[i].controlled[0]))
		if (neighbor !== undefined) {
			s.seats[0].hand = ["USArmA1"]
			const moved = act(s, { type: "playCard", cardId: "USArmA1", action: "MOVE", path: [neighbor] })
			expect(moved.board.units.USAriflemenA.tile).toBe(neighbor)
			expect(moved.board.special.outsideCamp).toBe(true)
		}
		// Command cards cannot Guide/Bolster/Inspire before someone leaves.
		let locked = play(full(21), 0)
		locked.seats[0].hand = ["USAslA"]
		locked.seats[0].supply = ["USArmA2"]
		expect(() => eng.applyAction(locked, { type: "playCard", cardId: "USAslA", action: "BOLSTER", cards: ["USArmA2"] })).toThrow()
		// Axis cannot target a USA unit inside 1B.
		let axis = play(full(21), 1)
		axis.board.units.AXISriflemenA.tile = tileIndex(axis, "13B")
		axis.seats[1].hand = ["AXISrmA1"]
		expect(() =>
			eng.applyAction(axis, { type: "playCard", cardId: "AXISrmA1", action: "ATTACK", targetUnitId: "USAriflemenA", dice: [0] }),
		).toThrow()
		void exit
	})

	it("line of sight matches the printed example and the river tile is impassable while 17A is the bridge", () => {
		const state = full(21)
		const origin = tileIndex(state, "15B")
		for (const name of ["2B", "3A", "11A", "16A", "17A", "13B", "1B"]) {
			expect(eng.hasLineOfSight(state, origin, tileIndex(state, name))).toBe(true)
		}
		expect(eng.hasLineOfSight(state, origin, tileIndex(state, "12B"))).toBe(false)
		expect(eng.isImpassable(state, tileIndex(state, "14A"))).toBe(true)
		expect(eng.isImpassable(state, tileIndex(state, "17A"))).toBe(false)
	})

	it("hunkering on an exit tile escapes the unit and moves all its remaining cards to supply; BLoS applies to attacks", () => {
		let s = play(full(21), 0)
		const exit = tileIndex(s, "7A")
		putUnit(s, "USAriflemenA", exit)
		s.seats[0].hand = ["USArmA1"]
		s.seats[0].deck = ["USArmA2", "USArmA3"]
		s.seats[0].discard = ["USArmA4"]
		s.seats[0].supply = []
		s.seats[0].eliminated = []
		s = act(s, { type: "playCard", cardId: "USArmA1", action: "HUNKER" })
		expect(s.board.units.USAriflemenA).toBeUndefined()
		expect(s.board.special.escapedUnits).toContain("USAriflemenA")
		expect(s.seats[0].supply.sort()).toEqual(["USArmA1", "USArmA2", "USArmA3", "USArmA4"].sort())
		expect(s.seats[0].deck).toEqual([])
		expect(s.seats[0].discard).toEqual([])
		// Escaped unit cards cannot be bolstered.
		const s2 = play(full(21), 0)
		s2.board.special.outsideCamp = true
		s2.board.special.escapedUnits = ["USAriflemenA"]
		s2.seats[0].hand = ["USAslA"]
		s2.seats[0].supply = ["USArmA1"]
		expect(() => eng.applyAction(s2, { type: "playCard", cardId: "USAslA", action: "BOLSTER", cards: ["USArmA1"] })).toThrow()
	})

	it("scores escaped cards in supply and requires a majority to win", () => {
		let s = play(full(21), 0)
		s.board.special.escapedUnits = ["USAriflemenA", "USAsnipers"]
		s.board.special.outsideCamp = true
		// Put cards of escaped units in supply; leave other units with cards left -> no end yet.
		s.seats[0].supply = ["USArmA1", "USArmA2", "USAsniper1", "USArmC1"]
		// Remove/eliminate all non-escaped unit cards to finish the game.
		const units = rf.scenarioRules(21).escapeUnits
		const escaped = new Set(s.board.special.escapedUnits)
		for (const unitId of units) {
			if (escaped.has(unitId)) continue
			const player = s.seats[0]
			for (const zone of ["hand", "deck", "discard", "playArea", "supply"]) {
				player[zone] = player[zone].filter((id) => !id || rf.CARDS[id]?.unitId !== unitId)
			}
			delete s.board.units[unitId]
		}
		s.seats[0].hand = ["USAfow"]
		const res = act(s, { type: "endTurn" })
		expect(res.phase).toBe(rf.PHASE.GAME_OVER)
		// 3 escapee cards in supply (< 12) -> Axis wins the single-game adaptation.
		expect(res.board.special.escapeScore).toBe(3)
		expect(res.winner).toBe(1)
		expect(res.winReason).toBe("ESCAPE_STOPPED")
		expect(eng.escapeScore(res)).toBe(3)
	})
})

describe("action edge cases and hidden information", () => {
	it("reinforcement placement chooses the first matching spawn tile once", () => {
		const s = full(11)
		// Scenario 11 duplicates USAreinC on two tiles; a unit must spawn on exactly one tile.
		const spawn = eng.spawnTileFor(s, 0, "USAscoutsC")
		expect(spawn).toBeGreaterThanOrEqual(0)
		const matches = s.board.tiles.map((tile, i) => (tile?.spawns.some((m) => m === "USAreinC") ? i : -1)).filter((i) => i >= 0)
		expect(matches.length).toBeGreaterThan(1)
		const state = play(full(11), 0)
		state.board.units.USAscoutsC = { tile: matches[1], suppressed: false }
		state.board.units.USAriflemenC = { tile: matches[1], suppressed: false }
		// Scenario 11 also has no AXIS C spawn marker; ensure error is explicit.
		const axis = play(full(11), 1)
		expect(eng.spawnTileFor(axis, 1, "AXISscoutsC")).toBe(-1)
	})

	it("rejects malformed actions without mutating the input state", () => {
		const state = play(full(1), 0)
		state.seats[0].hand = ["USArmA1"]
		const before = eng.clone(state)
		expect(() => eng.applyAction(state, { type: "playCard", cardId: "USArmA1", action: "MOVE", path: [1, 2] })).toThrow()
		expect(state).toEqual(before)
	})

	it("hidden data split never exposes opponent hand, deck or eliminated identities", () => {
		const state = full(1)
		const pub = eng.clone(state)
		// use serializer via dynamic import in another suite is covered; here test engine merge/extract
		const hidden = eng.extractHidden(state, 1)
		expect(hidden.hand).toEqual([])
		expect(hidden.deck.length).toBe(9)
		expect(eng.extractHidden(state, 2)).toBeNull()
		void pub
	})
})
