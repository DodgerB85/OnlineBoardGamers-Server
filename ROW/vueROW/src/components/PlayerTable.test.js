import { expect, it } from "vitest"
import { createSSRApp } from "vue"
import { renderToString } from "vue/server-renderer"
import { createPinia, setActivePinia } from "pinia"
import PlayerTable from "./PlayerTable.vue"
import i18n from "../i18n"
import { useModelStore } from "../stores/ROWstore"
import { usePersonalStore } from "../stores/ROWpersonal"
import { ActionStack, ActionType, Game, JavaRandom, PossibleAction, Unlockable, defaultOptions } from "../js/ROWindex"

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
	// Unlock disc tooltips are readable English, not the raw enum names.
	expect(html).toContain("Auxiliary: gain $2 instead")
	expect(html).toContain("Auxiliary: pay $1, move engine forward 1")
	expect(html).toContain("Auxiliary: draw up to 2 cards, then discard the same number")
	expect(html).not.toMatch(/<title>AUX_/)
})

it("lets a player-board disc complete a station upgrade without clicking the station", async () => {
	const pinia = createPinia()
	setActivePinia(pinia)
	const store = useModelStore()
	const personal = usePersonalStore()
	personal.trainingGame = true
	const game = Game.start([{ name: "One", color: "RED", type: "HUMAN" }, { name: "Two", color: "BLUE", type: "HUMAN" }], defaultOptions(), new JavaRandom(0))
	const player = game.currentPlayer
	game.getRailroadTrack().players[player] = "4.5"
	game.currentPlayerState().balance = 10
	game.state.actionStack = new ActionStack([], [PossibleAction.optionalAction(ActionType.UPGRADE_STATION)])
	store.setGame(game)
	i18n.global.locale.value = "en"
	const html = await renderToString(createSSRApp(PlayerTable, { playerName: player }).use(pinia).use(i18n))
	// The white-only station accepts its next white disc straight from the board, not a black disc.
	expect(html).toMatch(/class="CERT_LIMIT_4_todo_1[^"]*selectable[^"]*"/)
	expect(html).toMatch(/class="CERT_LIMIT_6_todo_1[^"]*disabled[^"]*"/)
})

it("shows card backs for a hand that arrived as public placeholders", async () => {
	const pinia = createPinia()
	setActivePinia(pinia)
	const store = useModelStore()
	usePersonalStore().name = "One"
	const game = Game.start([{ name: "One", color: "RED", type: "HUMAN" }, { name: "Two", color: "BLUE", type: "HUMAN" }], defaultOptions("SECOND"), new JavaRandom(0))
	game.playerState("One").hand = [null, null, null]
	store.setGame(game)
	i18n.global.locale.value = "en"
	const html = await renderToString(createSSRApp(PlayerTable, { playerName: "One" }).use(pinia).use(i18n))
	expect((html.match(/class="handCard back"/g) ?? []).length).toBe(3)
})

it("shows the Rails to the North extension and its branchlet auxiliary action", async () => {
	const pinia = createPinia()
	setActivePinia(pinia)
	const store = useModelStore()
	const personal = usePersonalStore()
	personal.name = "One"
	personal.trainingGame = true
	const game = Game.start([{ name: "One", color: "RED", type: "HUMAN" }, { name: "Two", color: "BLUE", type: "HUMAN" }], defaultOptions("FIRST", { railsToTheNorth: true }), new JavaRandom(0))
	game.state.actionStack = ActionStack.initial([PossibleAction.optionalAction(ActionType.SINGLE_OR_DOUBLE_AUXILIARY_ACTION)])
	store.setGame(game)
	i18n.global.locale.value = "en"
	const html = await renderToString(createSSRApp(PlayerTable, { playerName: "One" }).use(pinia).use(i18n))
	expect(html).toContain("player_rttn_red.jpg")
	expect(html).toContain("Discard &#39;2&#39; cattle card to place branchlet")
	// All 15 branchlet tokens cover the five bells; the 2x action is under its disc.
	expect((html.match(/class="branchletToken"/g) ?? []).length).toBe(15)
	expect(html).toContain("rttnDisc")

	game.playerState("One").branchlets = 13
	game.playerState("One").unlocked[Unlockable.AUX_DISCARD_CATTLE_CARD_TO_PLACE_BRANCHLET] = 2
	const after = await renderToString(createSSRApp(PlayerTable, { playerName: "One" }).use(pinia).use(i18n))
	expect((after.match(/class="branchletToken"/g) ?? []).length).toBe(13)
	expect(after).not.toContain("rttnDisc")
})

it("shows the draw/discard summary as soon as the draw flow starts", async () => {
	const pinia = createPinia()
	setActivePinia(pinia)
	const store = useModelStore()
	const personal = usePersonalStore()
	personal.name = "One"
	personal.pov = 0
	const game = Game.start([{ name: "One", color: "RED", type: "HUMAN" }, { name: "Two", color: "BLUE", type: "HUMAN" }], defaultOptions("SECOND"), new JavaRandom(0))
	game.state.actionStack = ActionStack.initial([PossibleAction.mandatory(ActionType.DRAW_2_CARDS)])
	game.perform(game.currentPlayer, { type: ActionType.DRAW_2_CARDS, upTo: true }, new JavaRandom(1))
	store.setGame(game)
	i18n.global.locale.value = "en"
	const render = () => renderToString(createSSRApp(PlayerTable, { playerName: "One" }).use(pinia).use(i18n))

	let html = await render()
	expect(html).toContain("Remaining draws: 2 · Discards required: 0")

	game.perform(game.currentPlayer, { type: ActionType.DRAW_UP_TO_CARD }, new JavaRandom(2))
	html = await render()
	expect(html).toContain("Remaining draws: 1 · Discards required: 1")
})
