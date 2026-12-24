import { beforeEach, describe, expect, it } from "vitest"
import { createSSRApp } from "vue"
import { renderToString } from "vue/server-renderer"
import { createPinia, setActivePinia } from "pinia"
import MapArea from "./MapArea.vue"
import TradeModal from "./TradeModal.vue"
import i18n from "../i18n.js"
import * as rf from "../js/DDLreference.js"
import * as rules from "../js/DDLrules.js"
import * as model from "../js/DDLmodel.js"
import { useModelStore } from "../stores/DDLstore.js"
import { usePersonalStore } from "../stores/DDLpersonal.js"

let pinia
beforeEach(() => {
	pinia = createPinia()
	setActivePinia(pinia)
	model.applyState(rules.createInitialState({ playerNames: ["A", "B", "C"], seed: 42 }))
	const personal = usePersonalStore()
	personal.pov = 0
	personal.trainingGame = true
})

function renderMap() {
	return renderToString(createSSRApp(MapArea).use(pinia).use(i18n))
}

describe("map decisions", () => {
	it("shows road targets when movement cannot reach another planet", async () => {
		const store = useModelStore()
		store.players[0].ship.node = "P8"
		store.gameflow.phase = rf.PHASE_MAIN
		store.gameflow.turnType = rf.TURN_ACTION
		store.gameflow.movement.remaining = 1
		store.context.action = rf.ACT_MOVE
		const html = await renderMap()
		expect(html).toContain('data-node="')
		expect(html).toContain('role="button" tabindex="0"')
		expect(html).not.toContain("planet highlighted")
		usePersonalStore().pov = -99
		usePersonalStore().trainingGame = false
		expect(await renderMap()).not.toContain('data-node="')
	})

	it("offers only the top consumer tile in each column during exploration", async () => {
		const store = useModelStore()
		store.gameflow.phase = rf.PHASE_MAIN
		store.gameflow.turnType = rf.TURN_ACTION
		store.gameflow.pendingExplore = { player: 0, planetId: 0 }
		store.players[0].ship.node = "P0"
		let html = await renderMap()
		expect(html.match(/class="cardTarget/g)).toHaveLength(2)
		expect(html).toContain('data-column="0"')
		expect(html).toContain('data-column="1"')
		usePersonalStore().pov = -99
		usePersonalStore().trainingGame = false
		html = await renderMap()
		expect(html).not.toContain('class="cardTarget')
	})

	it("highlights unoccupied starting planets without showing a picker", async () => {
		const store = useModelStore()
		store.gameflow.setup.stage = rf.TURN_SETUP_PLANET
		store.players[1].ship.node = "P8"
		const html = await renderMap()
		expect(html.match(/startPlanet highlighted/g)).toHaveLength(4)
		expect(html).not.toContain("modalOverlay")
	})
	it("opens trade goods for the partner already selected in the action panel", async () => {
		const store = useModelStore()
		store.players[0].ship.node = "P8"
		store.players[1].ship.node = "P8"
		store.players[0].goods = [0]
		store.players[1].goods = [1]
		store.context.selectedTradePlayer = 1
		store.viewSettings.showTrade = true
		const html = await renderToString(createSSRApp(TradeModal).use(pinia).use(i18n))
		expect(html).toContain('class="tradeColumns"')
		expect(html).toContain("Plastic Beads")
	})

	it("offers pathway travel on the entrance arrow at the acting ship", async () => {
		const store = useModelStore()
		store.gameflow.phase = rf.PHASE_MAIN
		store.gameflow.turnType = rf.TURN_ACTION
		store.players[0].ship.node = "P8"
		store.players[0].pathways = { placed: true, in: 8, out: 0 }
		rules.planetState(store, 8).pathways = [{ owner: 0, dir: "in" }]
		rules.planetState(store, 0).pathways = [{ owner: 0, dir: "out" }]
		const html = await renderMap()
		const entrance = html.match(/<button[^>]*aria-label="Use pathway"[^>]*>/)[0]
		const exit = html.match(/<button[^>]*aria-label="Exit planet"[^>]*>/)[0]
		expect(entrance).toContain("pathwayMarker")
		expect(entrance).not.toContain("disabled")
		expect(exit).toContain("disabled")
	})

	it("names the spaceyard on its planet chip and reads the planet in words", async () => {
		const store = useModelStore()
		const planet = rules.planetState(store, 8)
		const type = rf.SPACEYARD_TYPES[planet.site.tileId]
		const html = await renderMap()
		expect(html).toContain(`alt="${rf.goodName(type.cost[0])}"`)
		expect(html).toContain(">BLD<")
		expect(html).toContain(`Spaceyard: build with ${rf.goodName(type.cost[0])}`)
		expect(html).toContain(`Mine: ${rf.goodName(planet.mine)}`)
	})

	it("shows tiles and their privileges in the order of the printed planet slots", async () => {
		const store = useModelStore()
		const planet = rules.planetState(store, 0)
		planet.factory = { typeId: 0 }
		planet.site = { kind: "consumer", tileId: 9, built: false }
		planet.privileges.factory = 1
		const html = await renderMap()
		const block = html.match(/<div class="planetStatus" data-planet="0"[^>]*>[\s\S]*?<\/div>/)[0]
		expect(block).toMatch(/mineTile[\s\S]*siteChip[\s\S]*factoryChip[\s\S]*privDot/)
	})

	it("makes only legal planet targets focusable and clickable", async () => {
		const store = useModelStore()
		store.gameflow.phase = rf.PHASE_MAIN
		store.gameflow.turnType = rf.TURN_ACTION
		store.players[0].ship.node = "P8"
		let html = await renderMap()
		expect(html).not.toContain("planetDisc legal")
		expect(html).toContain("planetDisc passive")

		store.gameflow.movement.remaining = 8
		store.context.action = rf.ACT_MOVE
		html = await renderMap()
		expect(html).toContain("planetDisc legal")
		expect(html).toContain("moveTarget")
		expect(html).toContain('role="button" tabindex="0"')
	})

	it("auto-highlights free highway dots and places paid highways only outside free mode", async () => {
		const store = useModelStore()
		store.gameflow.phase = rf.PHASE_MAIN
		store.gameflow.turnType = rf.TURN_ACTION
		store.gameflow.freeHighwaysLeft = 1
		store.context.action = rf.ACT_PLACE_HIGHWAYS
		store.players[0].ship.node = "P8"
		let html = await renderMap()
		expect(html).toContain("highwayTarget")
		expect(html).not.toContain("moveTarget")
		expect(html).not.toContain("planetDisc legal")

		store.gameflow.freeHighwaysLeft = 0
		store.context.highwayCostsEnergy = true
		store.players[0].energy[rf.YELLOW_ENERGY] = 1
		html = await renderMap()
		expect(html).toContain("highwayTarget")
	})

	it("makes the active planet's mine, site and empty factory slot clickable and shows consumer VP", async () => {
		const store = useModelStore()
		store.gameflow.phase = rf.PHASE_MAIN
		store.gameflow.turnType = rf.TURN_ACTION
		store.players[0].ship.node = "P0"
		const planet = rules.planetState(store, 0)
		planet.site = { kind: "consumer", tileId: 10, built: false }
		const html = await renderMap()
		const block = html.match(/<div class="planetStatus" data-planet="0"[^>]*>[\s\S]*?<div class="planetStatus" data-planet="1"/)[0]
		expect(block).toContain('class="tileTarget mapTile mineTile"')
		expect(block).toContain('class="unbuilt tileTarget mapTile siteChip"')
		expect(block).toContain("25 vp")
		expect(block).toContain("tileTarget mapTile factoryChip emptyFactoryTile")
		const startBlock = html.match(/<div class="planetStatus" data-planet="8"[^>]*>[\s\S]*?<\/div>/)[0]
		expect(startBlock).not.toContain("emptyFactoryTile")
	})

	it("offers player trade on another ship sharing the active planet", async () => {
		const store = useModelStore()
		store.gameflow.phase = rf.PHASE_MAIN
		store.gameflow.turnType = rf.TURN_ACTION
		store.players[0].ship.node = "P8"
		store.players[1].ship.node = "P8"
		store.players[2].ship.node = "P9"
		let html = await renderMap()
		expect(html.match(/class="shipTarget legal"/g)).toHaveLength(1)
		expect(html).toContain(i18n.global.t("action.tradeWithPlayers"))
		usePersonalStore().pov = -99
		usePersonalStore().trainingGame = false
		html = await renderMap()
		expect(html).not.toContain('class="shipTarget legal"')
	})

	it("marks the selected pathway planet separately from legal pathway targets", async () => {
		const store = useModelStore()
		store.gameflow.phase = rf.PHASE_MAIN
		store.gameflow.turnType = rf.TURN_ACTION
		store.context.action = rf.ACT_PATHWAY
		store.players[0].ship.node = "P8"
		store.context.selectedPathwayIn = 8
		const html = await renderMap()
		expect(html).toContain("pathwaySelected")
		expect(html).toContain("planetDisc legal")
		expect(html).not.toContain("moveTarget")
	})

	it("uses extracted gear art on spaceyard chips", async () => {
		const store = useModelStore()
		const planet = rules.planetState(store, 8)
		const type = rf.SPACEYARD_TYPES[planet.site.tileId]
		const html = await renderMap()
		expect(html).toContain(`/static/DDL/images/gear-${type.gear}.webp`)
		expect(html).toContain(">BLD<")
	})
})
