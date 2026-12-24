import { describe, expect, it } from "vitest"
import * as rf from "./DDLreference.js"
import * as rules from "./DDLrules.js"
import * as map from "./DDLmap.js"

function game(players = 3) {
	const names = Array.from({ length: players }, (_, i) => "P" + (i + 1))
	const state = rules.createInitialState({ playerNames: names, colours: names.map((_, i) => i), seed: 42, auction: false })
	state.gameflow.phase = rf.PHASE_MAIN
	state.gameflow.setup.stage = "DONE"
	state.gameflow.turn = 1
	state.gameflow.turnType = rf.TURN_CHOOSE
	state.players.forEach((player, i) => {
		player.ship.node = "P" + (8 + i)
	})
	return state
}

describe("setup", () => {
	it("is deterministic for a seed", () => {
		const a = rules.createInitialState({ playerNames: ["A", "B", "C"], seed: 7 })
		const b = rules.createInitialState({ playerNames: ["A", "B", "C"], seed: 7 })
		expect(a.board.consumerSlots).toEqual(b.board.consumerSlots)
		expect(a.board.planets.map((p) => p.mine)).toEqual(b.board.planets.map((p) => p.mine))
		expect(a.board.planets.map((p) => p.site)).toEqual(b.board.planets.map((p) => p.site))
	})

	it("places one of each mine and five spaceyards", () => {
		const state = game()
		expect(state.board.planets.filter((p) => p.start)).toHaveLength(5)
		expect(state.board.planets.filter((p) => p.site && p.site.kind === "spaceyard")).toHaveLength(5)
		expect(state.board.planets.every((p) => p.mine !== null)).toBe(true)
		expect(state.board.consumerSlots.flat().filter((t) => t !== null)).toHaveLength(12)
	})

	it("finishes setup without a player kicked during it", () => {
		const state = rules.createInitialState({ playerNames: ["A", "B", "C"], seed: 7 })
		state.gameflow.fullTurnOrder = [0, 2]
		expect(rules.submitGear(state, 0, ["cargo", "cargo", "cargo"]).ok).toBe(true)
		expect(rules.submitGear(state, 2, ["cargo", "cargo", "cargo"]).ok).toBe(true)
		expect(rules.submitStartingPlanet(state, 0, 8).ok).toBe(true)
		expect(rules.submitStartingPlanet(state, 2, 9).ok).toBe(true)
		expect(state.gameflow.phase).toBe(rf.PHASE_MAIN)
		expect(state.gameflow.turnOrder).toEqual([0, 2])
	})
})

describe("energy", () => {
	it("collects the chosen marker plus matching crew quarters", () => {
		const state = game()
		state.players[0].gear[0] = "navigator"
		state.players[0].gear[1] = "navigator"
		state.players[0].gear[2] = "builder"
		const result = rules.collectEnergy(state, 0, rf.RED_ENERGY)
		expect(result.ok).toBe(true)
		expect(result.produced).toBe(4)
		expect(state.players[0].energy[rf.RED_ENERGY]).toBe(3)
		expect(state.players[0].energy[rf.YELLOW_ENERGY]).toBe(1)
		expect(state.gameflow.turnOrder[0]).toBe(1)
	})

	it("gives virtual energy and an immediate free action turn when stock is empty", () => {
		const state = game()
		state.board.energyStock[rf.RED_ENERGY] = 0
		state.players[0].gear[0] = "navigator"
		const result = rules.collectEnergy(state, 0, rf.RED_ENERGY)
		expect(result.virtual).toBe(true)
		expect(state.players[0].virtual[rf.RED_ENERGY]).toBe(2)
		expect(state.gameflow.turnType).toBe(rf.TURN_ACTION)
		expect(state.gameflow.turnOrder[0]).toBe(0)
		expect(state.board.turnCubes).toHaveLength(1)
	})
})

describe("movement", () => {
	it("uses 8/5/2 speed by filled gear", () => {
		const state = game()
		const player = state.players[0]
		player.gear = [null, null, null, null, null, null, null, null]
		expect(rules.shipSpeed(player)).toBe(8)
		player.gear[0] = "cargo"
		player.gear[1] = "cargo"
		player.gear[2] = "cargo"
		expect(rules.shipSpeed(player)).toBe(8)
		player.gear[3] = "cargo"
		expect(rules.shipSpeed(player)).toBe(5)
		player.gear[4] = "cargo"
		player.gear[6] = "cargo"
		player.gear[5] = "cargo"
		expect(rules.shipSpeed(player)).toBe(2)
	})

	it("skips dots with the player's own highway", () => {
		const state = game()
		const noHighway = map.findPath(state, 0, "P0", "P1")
		expect(noHighway.cost).toBe(4)
		const segment = map.segmentNodeId(0, 2)
		state.board.highways[segment] = 0
		const withHighway = map.findPath(state, 0, "P0", "P1")
		expect(withHighway.cost).toBe(3)
	})

	it("stops movement on a planet and explores a normal planet", () => {
		const state = game()
		state.players[0].ship.node = "P1"
		state.players[0].gear[0] = "cargo"
		state.players[0].gear[1] = "cargo"
		state.players[0].gear[2] = "cargo"
		state.gameflow.turnType = rf.TURN_ACTION
		state.players[0].energy[rf.RED_ENERGY] = 1
		const start = rules.startMovement(state, 0)
		expect(start.ok).toBe(true)
		expect(state.gameflow.movement.remaining).toBe(8)
		const result = rules.moveToNode(state, 0, "P0")
		expect(result.ok).toBe(true)
		expect(state.gameflow.movement.remaining).toBe(0)
		expect(state.gameflow.pendingExplore.planetId).toBe(0)
	})
})

describe("turn flow", () => {
	it("gives 1/2/3 free highways on turns 1-8/9-16/17-24", () => {
		for (const [turn, expected] of [
			[1, 1],
			[8, 1],
			[9, 2],
			[16, 2],
			[17, 3],
			[24, 3],
		]) {
			const state = game()
			state.gameflow.turn = turn
			state.gameflow.turnType = rf.TURN_CHOOSE
			rules.beginActionTurn(state, 0)
			expect(state.gameflow.freeHighwaysLeft).toBe(expected)
		}
	})

	it("skips a started action turn: the turn counts and its leftovers lapse", () => {
		const state = game()
		rules.chooseAction(state, 0)
		state.players[0].virtual[rf.RED_ENERGY] = 2
		state.gameflow.pendingExplore = { player: 0, planetId: 0 }
		expect(rules.skipTurn(state).ok).toBe(true)
		expect(state.gameflow.turn).toBe(2)
		expect(state.players[0].virtual).toEqual([0, 0, 0])
		expect(state.gameflow.turnType).toBe(rf.TURN_CHOOSE)
		expect(state.gameflow.pendingExplore).toBe(null)
		expect(rules.currentPlayerIndex(state)).toBe(1)
	})
})

describe("building and trading", () => {
	it("uses the printed factory and spaceyard recipes", () => {
		expect(rf.FACTORY_TYPES.find((f) => f.key === "pills").input).toEqual([1, 2])
		expect(rf.FACTORY_TYPES.find((f) => f.key === "art").input).toEqual([9, 5])
		expect(rf.FACTORY_TYPES.find((f) => f.key === "politics").input).toEqual([9, 2])
		expect(rf.SPACEYARD_TYPES.find((s) => s.key === "cargo-phone").cost).toEqual([3, "R"])
	})

	it("builds a factory on a non-starting planet and scores its points", () => {
		const state = game()
		const player = state.players[0]
		const factory = rf.FACTORY_TYPES[0]
		player.ship.node = "P0"
		player.goods.push(...factory.input)
		player.energy[rf.YELLOW_ENERGY] = 1
		state.gameflow.turnType = rf.TURN_ACTION
		const before = player.score
		const result = rules.buildFactory(state, 0, factory.id)
		expect(result.ok).toBe(true)
		expect(player.score).toBe(before + factory.points)
		expect(rules.planetState(state, 0).factory.typeId).toBe(factory.id)
	})

	it("does not allow a factory on a starting planet", () => {
		const state = game()
		const player = state.players[0]
		const factory = rf.FACTORY_TYPES[0]
		player.ship.node = "P8"
		player.goods.push(...factory.input)
		player.energy[rf.YELLOW_ENERGY] = 1
		state.gameflow.turnType = rf.TURN_ACTION
		const result = rules.buildFactory(state, 0, factory.id)
		expect(result.ok).toBe(false)
		expect(rules.planetState(state, 8).factory).toBeNull()
	})

	it("builds a starting spaceyard for 10 points and gives the gear part", () => {
		const state = game()
		const player = state.players[0]
		const planet = rules.planetState(state, 8)
		const yard = rf.SPACEYARD_TYPES[planet.site.tileId]
		const other = rf.PRIMARY_GOODS.find((g) => g !== yard.cost[0])
		player.goods.push(yard.cost[0], other)
		player.energy[rf.YELLOW_ENERGY] = 1
		state.gameflow.turnType = rf.TURN_ACTION
		const result = rules.buildSite(state, 0, other)
		expect(result.ok).toBe(true)
		expect(planet.site.built).toBe(true)
		expect(player.score).toBe(yard.points)
		expect(player.gear[0]).toBe(yard.gear)
	})

	it("builds a consumer site with one good and scores its build value", () => {
		const state = game()
		const player = state.players[0]
		player.ship.node = "P0"
		const planet = rules.planetState(state, 0)
		planet.site = { kind: "consumer", tileId: 10, built: false }
		player.goods.push(10)
		player.energy[rf.YELLOW_ENERGY] = 1
		state.gameflow.turnType = rf.TURN_ACTION
		const result = rules.buildSite(state, 0, -1)
		expect(result.ok).toBe(true)
		expect(result.points).toBe(25)
		expect(player.score).toBe(25)
		expect(planet.site.built).toBe(true)
		expect(player.goods).toHaveLength(0)
	})

	it("requires a slot choice for the spaceyard part when the ship is full", () => {
		const state = game()
		const player = state.players[0]
		player.ship.node = "P8"
		player.gear = ["cargo", "cargo", "cargo", "cargo", "cargo", "cargo", "cargo", "cargo"]
		const planet = rules.planetState(state, 8)
		const yard = rf.SPACEYARD_TYPES[planet.site.tileId]
		const other = rf.PRIMARY_GOODS.find((g) => g !== yard.cost[0])
		player.goods.push(yard.cost[0], other)
		player.energy[rf.YELLOW_ENERGY] = 1
		state.gameflow.turnType = rf.TURN_ACTION
		const failed = rules.buildSite(state, 0, other)
		expect(failed.ok).toBe(false)
		expect(planet.site.built).toBe(false)
		const result = rules.buildSite(state, 0, other, 3)
		expect(result.ok).toBe(true)
		expect(player.gear[3]).toBe(yard.gear)
	})

	it("fills the first empty gear slot before lower slots", () => {
		const state = game()
		const player = state.players[0]
		player.ship.node = "P8"
		const planet = rules.planetState(state, 8)
		const yard = rf.SPACEYARD_TYPES[planet.site.tileId]
		const other = rf.PRIMARY_GOODS.find((g) => g !== yard.cost[0])
		planet.site.built = true
		player.goods.push(yard.cost[0], other)
		player.energy[rf.BLUE_ENERGY] = 1
		state.gameflow.turnType = rf.TURN_ACTION
		const failed = rules.buyGear(state, 0, 3, other)
		expect(failed.ok).toBe(false)
		const result = rules.buyGear(state, 0, 0, other)
		expect(result.ok).toBe(true)
		expect(player.gear[0]).toBe(yard.gear)
	})

	it("charges one trade energy per privileged tile, then uses it free", () => {
		const state = game()
		const player = state.players[0]
		player.ship.node = "P8"
		const planet = rules.planetState(state, 8)
		const yard = rf.SPACEYARD_TYPES[planet.site.tileId]
		const other = rf.PRIMARY_GOODS.find((g) => g !== yard.cost[0])
		planet.site.built = true
		planet.privileges.site = 0
		player.goods.push(yard.cost[0], other, yard.cost[0], other)
		player.energy[rf.BLUE_ENERGY] = 1
		state.gameflow.turnType = rf.TURN_ACTION
		expect(rules.buyGear(state, 0, 0, other).ok).toBe(true)
		expect(player.energy[rf.BLUE_ENERGY]).toBe(0)
		expect(player.freeTradeTiles).toContain("8:site")
		expect(rules.buyGear(state, 0, 1, other).ok).toBe(true)
		expect(player.gear[1]).toBe(yard.gear)
	})

	it("sells to a consumer for its points", () => {
		const state = game()
		const player = state.players[0]
		player.ship.node = "P0"
		const planet = rules.planetState(state, 0)
		planet.site = { kind: "consumer", tileId: 10, built: true }
		player.goods.push(10)
		player.energy[rf.BLUE_ENERGY] = 1
		state.gameflow.turnType = rf.TURN_ACTION
		const result = rules.tradeConsumer(state, 0)
		expect(result.ok).toBe(true)
		expect(player.score).toBe(10)
	})

	it("transfers goods in a player trade", () => {
		const state = game()
		state.players[0].ship.node = "P8"
		state.players[1].ship.node = "P8"
		state.players[0].goods.push(0)
		state.players[1].goods.push(1)
		const proposed = rules.proposeTrade(state, 0, 1, [0], [1])
		expect(proposed.ok).toBe(true)
		const accepted = rules.respondTrade(state, proposed.trade.id, 1, true)
		expect(accepted.ok).toBe(true)
		expect(state.players[0].goods).toContain(1)
		expect(state.players[1].goods).toContain(0)
	})

	it("spends virtual energy before real energy", () => {
		const state = game()
		const player = state.players[0]
		player.energy[rf.RED_ENERGY] = 1
		player.virtual[rf.RED_ENERGY] = 1
		expect(rules.spendEnergy(state, 0, rf.RED_ENERGY)).toBe(true)
		expect(player.virtual[rf.RED_ENERGY]).toBe(0)
		expect(player.energy[rf.RED_ENERGY]).toBe(1)
	})

	it("builds with virtual build energy", () => {
		const state = game()
		const player = state.players[0]
		player.ship.node = "P0"
		player.goods.push(...rf.FACTORY_TYPES[0].input)
		player.virtual[rf.YELLOW_ENERGY] = 1
		state.gameflow.turnType = rf.TURN_ACTION
		expect(rules.buildFactory(state, 0, 0).ok).toBe(true)
		expect(player.virtual[rf.YELLOW_ENERGY]).toBe(0)
	})

	it("ends movement when a privilege is claimed", () => {
		const state = game()
		const player = state.players[0]
		player.ship.node = "P0"
		player.energy[rf.YELLOW_ENERGY] = 3
		state.gameflow.turnType = rf.TURN_ACTION
		state.gameflow.movement = { remaining: 4, active: true }
		expect(rules.claimPrivilege(state, 0, "mine").ok).toBe(true)
		expect(state.gameflow.movement.remaining).toBe(0)
	})
})

describe("action guards", () => {
	it("refuses everything until the obligatory exploration is taken", () => {
		const state = game()
		const player = state.players[0]
		player.ship.node = "P0"
		player.goods.push(3, 0)
		player.energy[rf.YELLOW_ENERGY] = 1
		state.gameflow.turnType = rf.TURN_ACTION
		state.gameflow.pendingExplore = { player: 0, planetId: 0 }
		expect(rules.buildFactory(state, 0, 0).ok).toBe(false)
		expect(rules.startMovement(state, 0).ok).toBe(false)
		expect(rules.finishActionTurn(state).needsExplore).toBe(true)
		expect(rules.explorePlanet(state, 0, 0).ok).toBe(true)
		expect(rules.buildFactory(state, 0, 0).ok).toBe(true)
	})

	it("refuses planet actions from a player who is not current", () => {
		const state = game()
		state.players[1].ship.node = "P0"
		state.players[1].energy[rf.BLUE_ENERGY] = 1
		state.gameflow.turnType = rf.TURN_ACTION
		expect(rules.tradeMine(state, 1).ok).toBe(false)
		expect(rules.placePathways(state, 1, 0, 1).ok).toBe(false)
	})

	it("re-uses a highway part once the cube supply is out", () => {
		const state = game()
		const player = state.players[0]
		state.gameflow.turnType = rf.TURN_ACTION
		state.gameflow.freeHighwaysLeft = 2
		const [first, second] = map.ROAD_NODES.filter((node) => map.shipsOnNode(state, node).length === 0)
		player.cubes = 1
		expect(rules.placeHighway(state, 0, first, true).ok).toBe(true)
		expect(player.cubes).toBe(0)
		expect(rules.placeHighway(state, 0, second, true, first).ok).toBe(true)
		expect(state.board.highways[first]).toBeUndefined()
		expect(state.board.highways[second]).toBe(0)
	})
})

describe("auction and game end", () => {
	it("orders bids high to low with seat tie-break", () => {
		expect(rules.auctionOrder({ 0: 4, 1: 9, 2: 4 }, [0, 1, 2])).toEqual([1, 0, 2])
	})

	it("tie-break only reorders the tied group", () => {
		const firstOrder = [0, 1, 2]
		const firstBids = { 0: 10, 1: 5, 2: 5 }
		const order = rules.orderWithTiebreak(firstOrder, firstBids, { 1: 20, 2: 15 })
		expect(order).toEqual([0, 1, 2])
		expect(rules.orderWithTiebreak(firstOrder, firstBids, { 1: 15, 2: 20 })).toEqual([0, 2, 1])
	})

	it("settles a second tie inside the tied group", () => {
		const order = rules.orderWithTiebreak([0, 1, 2], { 0: 10, 1: 5, 2: 5 }, { 1: 7, 2: 7 })
		expect(order[0]).toBe(0)
		expect(order.slice(1).sort()).toEqual([1, 2])
	})

	it("ends after action turn 24 and groups ties", () => {
		const state = game()
		state.gameflow.turn = 24
		state.gameflow.turnType = rf.TURN_ACTION
		state.players[0].ship.node = "P8"
		state.players[0].gear = ["cargo", "cargo", "cargo", null, null, null, null, null]
		state.players[0].score = 30
		state.players[1].score = 25
		state.players[2].score = 10
		state.players[0].auctionBid = 5
		const result = rules.finishActionTurn(state)
		expect(result.gameOver).toBe(true)
		expect(state.gameflow.phase).toBe(rf.PHASE_GAME_OVER)
		expect(state.gameflow.finalPositions[0].sort()).toEqual([0, 1])
	})
})

describe("pathways", () => {
	it("reads entrances from the board and travels to their paired exit", () => {
		const state = game()
		state.gameflow.turnType = rf.TURN_ACTION
		expect(rules.canUsePathway(state, 0)).toBe(false)
		expect(rules.usePathway(state, 0).ok).toBe(false)
		expect(rules.placePathways(state, 0, 8, 0).ok).toBe(true)
		expect(rules.canUsePathway(state, 0)).toBe(true)
		state.players[0].energy[rf.RED_ENERGY] = 1
		const result = rules.usePathway(state, 0)
		expect(result.ok).toBe(true)
		expect(state.players[0].ship.node).toBe("P0")
		expect(state.players[0].energy[rf.RED_ENERGY]).toBe(0)
		expect(state.gameflow.pendingExplore).toEqual({ player: 0, planetId: 0 })
		expect(rules.canUsePathway(state, 0)).toBe(false)
	})

	it("asks for a cargo discard before jumping", () => {
		const state = game()
		state.gameflow.turnType = rf.TURN_ACTION
		rules.placePathways(state, 0, 8, 0)
		state.players[0].energy[rf.RED_ENERGY] = 1
		state.players[0].goods.push(0, 0)
		expect(rules.usePathway(state, 0).needsCargoDiscard).toBe(true)
		expect(state.players[0].ship.node).toBe("P8")
	})
})

describe("collect-energy pre-orders", () => {
	it("queues colours in order and refuses unknown colours", () => {
		const state = game()
		expect(rules.collectQueue(state.players[0])).toEqual([])
		expect(rules.queueCollect(state, 0, rf.BLUE_ENERGY).ok).toBe(true)
		expect(rules.queueCollect(state, 0, rf.RED_ENERGY).ok).toBe(true)
		expect(rules.queueCollect(state, 0, rf.RED_ENERGY).ok).toBe(true)
		expect(rules.queueCollect(state, 0, 7).ok).toBe(false)
		expect(rules.collectQueue(state.players[0])).toEqual([rf.BLUE_ENERGY, rf.RED_ENERGY, rf.RED_ENERGY])
		expect(rules.removeQueuedCollect(state, 0, 1).ok).toBe(true)
		expect(rules.collectQueue(state.players[0])).toEqual([rf.BLUE_ENERGY, rf.RED_ENERGY])
		expect(rules.clearCollectQueue(state, 0).ok).toBe(true)
		expect(rules.collectQueue(state.players[0])).toEqual([])
	})

	it("caps the queue at the number of action turns left in the game", () => {
		const state = game()
		for (let i = 0; i < rules.MAX_COLLECT_QUEUE; i++) rules.queueCollect(state, 0, rf.RED_ENERGY)
		expect(rules.queueCollect(state, 0, rf.RED_ENERGY).ok).toBe(false)
		expect(rules.collectQueue(state.players[0])).toHaveLength(rules.MAX_COLLECT_QUEUE)
	})

	it("takes the head only when it is the colour that was collected", () => {
		const state = game()
		rules.queueCollect(state, 0, rf.BLUE_ENERGY)
		rules.queueCollect(state, 0, rf.RED_ENERGY)
		expect(rules.consumeQueuedCollect(state, 0, rf.RED_ENERGY).ok).toBe(false)
		expect(rules.consumeQueuedCollect(state, 0, rf.BLUE_ENERGY).ok).toBe(true)
		expect(rules.collectQueue(state.players[0])).toEqual([rf.RED_ENERGY])
	})

	it("collects the queued colour exactly like a hand collect", () => {
		const state = game()
		state.players[0].gear[0] = "navigator"
		rules.queueCollect(state, 0, rf.RED_ENERGY)
		const colour = rules.collectQueue(state.players[0])[0]
		const result = rules.collectEnergy(state, 0, colour)
		expect(result.ok).toBe(true)
		expect(state.players[0].energy[rf.RED_ENERGY]).toBe(2)
		expect(state.board.energyStock[rf.RED_ENERGY]).toBe(rf.ENERGY_STOCK_PER_COLOUR - 2)
		expect(state.gameflow.turnOrder[0]).toBe(1)
	})

	it("keeps the queue when the collect is rejected", () => {
		const state = game()
		rules.queueCollect(state, 0, rf.RED_ENERGY)
		state.gameflow.turnType = rf.TURN_ACTION
		const result = rules.collectEnergy(state, 0, rf.RED_ENERGY)
		expect(result.ok).toBe(false)
		expect(rules.collectQueue(state.players[0])).toEqual([rf.RED_ENERGY])
	})
})


describe("rulebook review regressions", () => {
	function yardGame(gear = "navigator") {
		const state = game()
		state.gameflow.turnType = rf.TURN_ACTION
		const player = state.players[0]
		const planet = rules.planetState(state, 8)
		const yard = rf.SPACEYARD_TYPES.find((type) => type.gear === gear)
		planet.site.tileId = yard.id
		planet.site.built = true
		player.gear = ["cargo", "cargo", "cargo", null, null, null, null, null]
		player.goods = [yard.cost[0], rf.PRIMARY_GOODS.find((good) => good !== yard.cost[0])]
		player.energy = [0, 1, 1]
		return state
	}

	it("replaces occupied gear before the ship is full, without skipping an empty slot", () => {
		const state = yardGame()
		const player = state.players[0]
		const other = player.goods[1]
		const before = rules.clone(state)
		expect(rules.buyGear(state, 0, 4, other).ok).toBe(false)
		expect(state).toEqual(before)
		expect(rules.buyGear(state, 0, 0, other).ok).toBe(true)
		expect(player.gear[0]).toBe("navigator")
		expect(rules.shipSpeed(player)).toBe(8)
		expect(state.board.energyStock[rf.RED_ENERGY]).toBe(39)
	})

	it("lets a spaceyard reward replace existing gear and returns its crew disk", () => {
		const state = yardGame("builder")
		const player = state.players[0]
		rules.planetState(state, 8).site.built = false
		player.gear[0] = "navigator"
		state.board.energyStock[rf.RED_ENERGY]--
		const yellowBefore = state.board.energyStock[rf.YELLOW_ENERGY]
		expect(rules.buildSite(state, 0, player.goods[1], 0).ok).toBe(true)
		expect(player.gear[0]).toBe("builder")
		expect(player.gear[3]).toBeNull()
		expect(state.board.energyStock[rf.RED_ENERGY]).toBe(40)
		expect(state.board.energyStock[rf.YELLOW_ENERGY]).toBe(yellowBefore)
	})

	it("counts starting crew disks against the stock that triggers forced action turns", () => {
		const state = rules.createInitialState({ playerNames: ["A", "B", "C"] })
		expect(rules.submitGear(state, 0, ["navigator", "navigator", "navigator"]).ok).toBe(true)
		expect(state.board.energyStock).toEqual([37, 40, 40])
		state.gameflow.phase = rf.PHASE_MAIN
		state.gameflow.setup.stage = "DONE"
		state.players[0].energy[rf.RED_ENERGY] = 37
		state.board.energyStock[rf.RED_ENERGY] = 0
		expect(rules.collectEnergy(state, 0, rf.RED_ENERGY).virtual).toBe(true)
		expect(state.players[0].virtual).toEqual([4, 0, 0])
		expect(state.gameflow.freeActionTurn).toBe(true)
	})

	it("rejects unavailable crew before paying, but a real matching payment can supply the disk", () => {
		const state = yardGame()
		state.board.energyStock[rf.RED_ENERGY] = 0
		const before = rules.clone(state)
		expect(rules.buyGear(state, 0, 0, state.players[0].goods[1]).ok).toBe(false)
		expect(state).toEqual(before)
		const merchant = yardGame("merchant")
		merchant.board.energyStock[rf.BLUE_ENERGY] = 0
		expect(rules.buyGear(merchant, 0, 0, merchant.players[0].goods[1]).ok).toBe(true)
		expect(merchant.board.energyStock[rf.BLUE_ENERGY]).toBe(0)
		const virtual = yardGame("merchant")
		virtual.board.energyStock[rf.BLUE_ENERGY] = 0
		virtual.players[0].virtual[rf.BLUE_ENERGY] = 1
		const virtualBefore = rules.clone(virtual)
		expect(rules.buyGear(virtual, 0, 0, virtual.players[0].goods[1]).ok).toBe(false)
		expect(virtual).toEqual(virtualBefore)
	})

	it("validates the spaceyard reward supply before building", () => {
		const state = yardGame()
		rules.planetState(state, 8).site.built = false
		state.board.energyStock[rf.RED_ENERGY] = 0
		const before = rules.clone(state)
		expect(rules.buildSite(state, 0, state.players[0].goods[1], 0).ok).toBe(false)
		expect(state).toEqual(before)
		state.players[0].gear[0] = "navigator"
		expect(rules.buildSite(state, 0, state.players[0].goods[1], 0).ok).toBe(true)
		expect(state.board.energyStock[rf.RED_ENERGY]).toBe(0)
	})

	it("relocates the selected owned privilege after all ten markers have been used", () => {
		const state = game()
		state.gameflow.turnType = rf.TURN_ACTION
		state.players[0].privileges = 0
		state.players[0].energy[rf.YELLOW_ENERGY] = 3
		for (const planet of state.board.planets.slice(0, 8)) planet.privileges.mine = 0
		rules.planetState(state, 9).privileges.mine = 0
		rules.planetState(state, 10).privileges.mine = 0
		state.players[0].freeTradeTiles = ["0:mine"]
		const before = rules.clone(state)
		expect(rules.claimPrivilege(state, 0, "mine").needsPrivilegeReuse).toBe(true)
		expect(rules.claimPrivilege(state, 0, "mine", { planetId: 11, kind: "mine" }).ok).toBe(false)
		expect(state).toEqual(before)
		expect(rules.claimPrivilege(state, 0, "mine", { planetId: 0, kind: "mine" }).ok).toBe(true)
		expect(rules.planetState(state, 0).privileges.mine).toBe(-1)
		expect(rules.planetState(state, 8).privileges.mine).toBe(0)
		expect(state.players[0].privileges).toBe(0)
		expect(state.players[0].freeTradeTiles).toEqual([])
	})

	it("requires a chosen owned highway for the turn cube without partially collecting", () => {
		const state = game()
		state.players[0].cubes = 0
		const [first, second] = map.ROAD_NODES
		state.board.highways[first] = 0
		state.board.highways[second] = 1
		state.board.energyStock[rf.RED_ENERGY] = 0
		const before = rules.clone(state)
		expect(rules.chooseAction(state, 0).needsHighwayReuse).toBe(true)
		expect(rules.collectEnergy(state, 0, rf.RED_ENERGY, second).needsHighwayReuse).toBe(true)
		expect(state).toEqual(before)
		const voluntary = rules.clone(state)
		expect(rules.chooseAction(voluntary, 0, first).ok).toBe(true)
		expect(voluntary.board.highways[first]).toBeUndefined()
		expect(voluntary.board.turnCubes).toEqual([{ player: 0, turn: 1 }])
		expect(rules.collectEnergy(state, 0, rf.RED_ENERGY, first).ok).toBe(true)
		expect(state.board.highways[first]).toBeUndefined()
		expect(state.board.highways[second]).toBe(1)
		expect(state.board.turnCubes).toEqual([{ player: 0, turn: 1 }])
	})

	it("lets each bidder choose an unoccupied position in auction priority order", () => {
		const state = rules.createInitialState({ playerNames: ["A", "B", "C"], auction: true })
		rules.resolveAuction(state, { 0: 9, 1: 6, 2: 3 }, [0, 1, 2])
		expect(state.gameflow.setup.stage).toBe("SETUP_POSITION")
		expect(rules.chooseAuctionPosition(state, 1, 0).ok).toBe(false)
		expect(rules.chooseAuctionPosition(state, 0, 2).ok).toBe(true)
		expect(rules.currentSetupPlayer(state)).toBe(1)
		expect(rules.chooseAuctionPosition(state, 1, 2).ok).toBe(false)
		expect(rules.chooseAuctionPosition(state, 1, 0).ok).toBe(true)
		expect(rules.chooseAuctionPosition(state, 2, 1).ok).toBe(true)
		expect(state.gameflow.turnOrder).toEqual([1, 2, 0])
		expect(state.gameflow.fullTurnOrder).toEqual([1, 2, 0])
		expect(state.gameflow.setup.stage).toBe(rf.TURN_SETUP_GEAR)
		expect(rules.currentSetupPlayer(state)).toBe(1)
		expect(state.players.map((player) => player.auctionBid)).toEqual([9, 6, 3])
	})
})


describe("setup departures", () => {
	function leave(state, playerIndex) {
		state.gameflow.turnOrder = state.gameflow.turnOrder.filter((idx) => idx !== playerIndex)
		state.gameflow.fullTurnOrder = state.gameflow.fullTurnOrder.filter((idx) => idx !== playerIndex)
		rules.advanceSetupAfterDeparture(state)
	}

	it("advances when the last player without gear leaves", () => {
		const state = rules.createInitialState({ playerNames: ["A", "B", "C"] })
		rules.submitGear(state, 0, ["cargo", "cargo", "cargo"])
		rules.submitGear(state, 1, ["cargo", "cargo", "cargo"])
		leave(state, 2)
		expect(state.gameflow.setup.stage).toBe(rf.TURN_SETUP_PLANET)
		expect(rules.currentSetupPlayer(state)).toBe(0)
		expect(rules.submitStartingPlanet(state, 0, 8).ok).toBe(true)
		expect(rules.submitStartingPlanet(state, 1, 9).ok).toBe(true)
		expect(state.gameflow.phase).toBe(rf.PHASE_MAIN)
	})

	it("starts play when the last player without a starting planet leaves", () => {
		const state = rules.createInitialState({ playerNames: ["A", "B", "C"] })
		for (const index of [0, 1, 2]) rules.submitGear(state, index, ["cargo", "cargo", "cargo"])
		rules.submitStartingPlanet(state, 0, 8)
		rules.submitStartingPlanet(state, 1, 9)
		leave(state, 2)
		expect(state.gameflow.phase).toBe(rf.PHASE_MAIN)
		expect(state.gameflow.setup.stage).toBe("DONE")
		expect(state.gameflow.turnType).toBe(rf.TURN_CHOOSE)
		expect(state.gameflow.turnOrder).toEqual([0, 1])
	})

	it("keeps relative positions and starts gear selection when the last bidder leaves", () => {
		const state = rules.createInitialState({ playerNames: ["A", "B", "C"], auction: true })
		rules.resolveAuction(state, { 0: 3, 1: 2, 2: 1 }, [0, 1, 2])
		rules.chooseAuctionPosition(state, 0, 2)
		rules.chooseAuctionPosition(state, 1, 0)
		leave(state, 2)
		expect(state.gameflow.setup.auctionPositions).toEqual([1, 0])
		expect(state.gameflow.setup.stage).toBe(rf.TURN_SETUP_GEAR)
		expect(state.gameflow.turnOrder).toEqual([1, 0])
		expect(rules.currentSetupPlayer(state)).toBe(1)
	})

	it("removes departed positions and trims empty slots while choices remain", () => {
		const state = rules.createInitialState({ playerNames: ["A", "B", "C", "D"], auction: true })
		rules.resolveAuction(state, { 0: 4, 1: 3, 2: 2, 3: 1 }, [0, 1, 2, 3])
		rules.chooseAuctionPosition(state, 0, 3)
		rules.chooseAuctionPosition(state, 1, 0)
		leave(state, 1)
		expect(state.gameflow.setup.auctionPositions).toEqual([null, null, 0])
		leave(state, 3)
		expect(state.gameflow.setup.auctionPositions).toEqual([null, 0])
		expect(rules.currentSetupPlayer(state)).toBe(2)
		expect(rules.chooseAuctionPosition(state, 2, 0).ok).toBe(true)
		expect(state.gameflow.turnOrder).toEqual([2, 0])
		expect(state.gameflow.setup.stage).toBe(rf.TURN_SETUP_GEAR)
	})
})

describe("missed seats and game-end reasons", () => {
	it("ends at action turn 24 with the action-track reason", () => {
		const state = game()
		state.gameflow.turn = 24
		state.gameflow.turnType = rf.TURN_ACTION
		state.players[0].ship.node = "P8"
		state.players[0].gear = ["cargo", "cargo", "cargo", null, null, null, null, null]
		const result = rules.finishActionTurn(state)
		expect(result.ok).toBe(true)
		expect(result.gameOver).toBe(true)
		expect(state.gameflow.endReason).toBe("actionTrack")
		expect(result.endReason).toBe("actionTrack")
	})

	it("keeps missing seats last with their real index and excludes them from winners", () => {
		const state = game(4)
		state.players[0].score = 40
		state.players[1].score = 10
		state.players[2].score = 50
		state.players[3].score = 20
		state.players[2].missing = true
		state.players[2].displayName = rf.BOT_NAME
		const positions = rules.computeFinalPositions(state)
		expect(positions[0]).toEqual([0])
		expect(positions[positions.length - 1]).toEqual([2])
		expect(positions.flat().slice(0, 3).sort()).toEqual([0, 1, 3])
		const ended = rules.endGame(state, "admin")
		expect(state.gameflow.endReason).toBe("admin")
		expect(ended.winnerNames).toEqual(["P1"])
		expect(state.gameflow.winnerNames).toEqual(["P1"])
	})

	it("marks removal, drops from turn order, keeps full turn order and ends under two players", () => {
		const state = game(3)
		state.gameflow.turnType = rf.TURN_CHOOSE
		const result = rules.removeMissingPlayers(state, [0], "resign", 1)
		expect(result.ok).toBe(true)
		expect(state.players[0].missing).toBe(true)
		expect(state.players[0].displayName).toBe(rf.BOT_NAME)
		expect(state.gameflow.turnOrder).toEqual([1, 2])
		expect(state.gameflow.fullTurnOrder).toEqual([0, 1, 2])
		expect(state.gameflow.phase).toBe(rf.PHASE_MAIN)

		const stoppage = rules.removeMissingPlayers(state, [1], "kickout", 2)
		expect(stoppage.gameOver).toBe(true)
		expect(stoppage.endReason).toBe("notEnoughPlayers")
		expect(state.gameflow.phase).toBe(rf.PHASE_GAME_OVER)
		expect(state.gameflow.endReason).toBe("notEnoughPlayers")
		expect(state.gameflow.finalPositions).toEqual([[2], [0], [1]])
		expect(state.gameflow.winnerNames).toEqual(["P3"])
		expect(state.gameflow.turnOrder).toEqual([2])
		expect(state.gameflow.fullTurnOrder).toEqual([0, 1, 2])
	})

	it("skips a missing current player's started action turn before removing the seat", () => {
		const state = game(3)
		state.gameflow.turnType = rf.TURN_ACTION
		state.players[0].ship.node = "P8"
		state.gameflow.movement = { remaining: 3, active: true }
		const result = rules.removeMissingPlayers(state, [0], "kickout", 1)
		expect(result.gameOver).toBe(false)
		expect(state.gameflow.turn).toBe(2)
		expect(state.gameflow.turnType).toBe(rf.TURN_CHOOSE)
		expect(state.gameflow.turnOrder).toEqual([1, 2])
		expect(state.gameflow.fullTurnOrder).toEqual([0, 1, 2])
	})

	it("advances setup when a player leaves and keeps them in full turn order", () => {
		const state = rules.createInitialState({ playerNames: ["A", "B", "C"], seed: 7 })
		rules.submitGear(state, 0, ["cargo", "cargo", "cargo"])
		rules.submitGear(state, 1, ["cargo", "cargo", "cargo"])
		const result = rules.removeMissingPlayers(state, [2], "resign", 0)
		expect(result.gameOver).toBe(false)
		expect(state.gameflow.setup.stage).toBe(rf.TURN_SETUP_PLANET)
		expect(state.gameflow.fullTurnOrder).toEqual([0, 1, 2])
		expect(state.gameflow.turnOrder).toEqual([0, 1])
		expect(rules.currentSetupPlayer(state)).toBe(0)
	})
})
