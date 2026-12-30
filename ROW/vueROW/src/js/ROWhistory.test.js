import { afterEach, expect, it, vi } from "vitest"
import { createPinia, setActivePinia } from "pinia"
import i18n from "../i18n"
import { actionHistoryParams, addHistory, playerIndexByName, playerNameByIndex } from "./ROWmodel"
import { historyActionTokens, historyDeltaTokens, historyShowsIncome as viewHistoryShowsIncome, locationLabel, historyName, foresightArtId } from "./ROWview"
import { compactAction, compactHistoryActionParams, expandHistoryAction } from "./ROWfuncs"
import { actionTargets, groupTurns, undoneIndexes } from "./ROWhistory"
import { ActionType, JavaRandom, Unlockable, defaultOptions } from "./ROWcore"
import { Game } from "./ROWengine"
import * as rf from "./ROWreference"
import { useModelStore } from "../stores/ROWstore"
import { usePersonalStore } from "../stores/ROWpersonal"

function setup() {
	setActivePinia(createPinia())
	const store = useModelStore()
	const personal = usePersonalStore()
	personal.gameCreationTimestamp = 1000
	globalThis.window = { initData: { playerNames: ["One", "Two"] } }
	i18n.global.locale.value = "en"
	return store
}

afterEach(() => {
	vi.restoreAllMocks()
})

it("stores hidden action params outside the public history", () => {
	const store = setup()
	const params = actionHistoryParams({ type: ActionType.DISCARD_CARD, card: { type: "JERSEY", value: 1, points: 0 } })
	addHistory(rf.actionCode(ActionType.DISCARD_CARD), 0, 0, params, true)
	expect(store.history[0].slice(0, 2)).toEqual([rf.actionCode(ActionType.DISCARD_CARD), 0])
	expect(store.hiddenHistory.One).toEqual([[0, params]])
})

it("drops a server-appended history overflow down to the cap and keeps hidden indexes aligned", () => {
	const store = setup()
	const hiddenParams = actionHistoryParams({ type: ActionType.DISCARD_CARD, card: { type: "JERSEY", value: 1, points: 0 } })
	const hiddenRow = [rf.actionCode(ActionType.DISCARD_CARD), 0, 1]
	const hiddenIndex = rf.HISTORY_LIMIT - 1
	const rows = Array.from({ length: rf.HISTORY_LIMIT + 2 }, () => [rf.HIST_END_TURN, 0, 1])
	rows[hiddenIndex] = hiddenRow
	store.history.splice(0, store.history.length, ...rows)
	store.hiddenHistory.One = [[hiddenIndex, hiddenParams]]

	addHistory(rf.HIST_END_TURN, 0, 0)

	const dropped = rf.HISTORY_LIMIT + 3 - rf.HISTORY_LIMIT
	expect(store.history).toHaveLength(rf.HISTORY_LIMIT)
	expect(store.history[hiddenIndex - dropped]).toEqual(hiddenRow)
	expect(store.hiddenHistory.One).toEqual([[hiddenIndex - dropped, hiddenParams]])
})

it("merges hidden history back into the public rows at game end", async () => {
	const store = setup()
	const params = actionHistoryParams({ type: ActionType.DISCARD_CARD, card: { type: "JERSEY", value: 1, points: 0 } })
	addHistory(rf.actionCode(ActionType.DISCARD_CARD), 0, 0, params, true)
	const { mergeHiddenHistory } = await import("./ROWmodel")
	mergeHiddenHistory()
	expect(store.history[0][3]).toEqual(params)
	expect(store.hiddenHistory).toEqual({})
})

it("stores oldest-first rows with second deltas and no keys", () => {
	const store = setup()
	const now = vi.spyOn(Date, "now")
	now.mockReturnValue(1_010_000)
	const params = actionHistoryParams({ type: ActionType.MOVE, steps: ["A"] })
	addHistory(rf.actionCode(ActionType.MOVE), 0, 0, params)
	now.mockReturnValue(1_015_000)
	addHistory(rf.HIST_END_TURN, 1)

	expect(params).toEqual([[rf.ACTION_PARAM_BIT.steps, [rf.TRAIL_LOCATION_VALUES.indexOf("A")]]])
	expect(store.history).toEqual([
		[rf.actionCode(ActionType.MOVE), 0, 10, params],
		[rf.HIST_END_TURN, 1, 5],
	])
})

it("omits params for an action that has only a type", () => {
	const store = setup()
	vi.spyOn(Date, "now").mockReturnValue(1_001_000)
	addHistory(rf.actionCode(ActionType.GAIN_1_DOLLAR), 0, 0, actionHistoryParams({ type: ActionType.GAIN_1_DOLLAR }))
	expect(store.history).toEqual([[rf.actionCode(ActionType.GAIN_1_DOLLAR), 0, 1]])
})

it("keeps the first param slot empty when only a follow-up has parameters", () => {
	const followup = { type: ActionType.GAIN_2_DOLLARS }
	expect(actionHistoryParams({ type: ActionType.GAIN_1_DOLLAR }, [followup])).toEqual([null, compactAction(followup)])
})

it("maps compact player indexes both ways", () => {
	setup()
	expect(playerIndexByName("Two")).toBe(1)
	expect(playerNameByIndex(1)).toBe("Two")
})

it("records the movement origin so history can show from -> to", () => {
	setup()
	const payload = actionHistoryParams({ type: ActionType.MOVE, steps: ["B"] }, [], "START")
	const [mask, ...values] = payload[0]
	expect(mask).toBe(rf.ACTION_PARAM_BIT.steps | rf.ACTION_PARAM_BIT.from)
	expect(values).toEqual([[rf.TRAIL_LOCATION_VALUES.indexOf("B")], rf.TRAIL_LOCATION_VALUES.indexOf("START")])
	expect(expandHistoryAction(rf.actionCode(ActionType.MOVE), payload[0])).toEqual({ type: ActionType.MOVE, steps: ["B"], from: "START" })
})

it("turns history actions into picture tokens", () => {
	setup()
	expect(locationLabel("KANSAS_CITY")).toBe("Kansas City")
	expect(historyActionTokens({ type: ActionType.MOVE, steps: ["F"], from: "E" }).map((token) => token.img ?? token.text ?? (token.disc ? "disc" : ""))).toEqual([
		"/static/ROW/images/row/e.jpg",
		"disc",
		"→",
		"/static/ROW/images/row/f.jpg",
	])
	expect(historyActionTokens({ type: ActionType.GAIN_2_DOLLARS }).map((token) => token.img ?? token.text)).toEqual(["/static/ROW/images/row/icons/dollar.jpg", "2"])
	const buy = historyActionTokens({ type: ActionType.BUY_CATTLE, cattleCards: [{ type: "JERSEY", value: 1, points: 0 }], cowboys: 1, dollars: 3 })
	expect(buy.some((token) => token.img === "/static/ROW/images/row/cards/jersey.jpg")).toBe(true)
	for (const type of Object.values(ActionType)) expect(Array.isArray(historyActionTokens({ type }))).toBe(true)
})

it("shows the full move path and tolls paid to other players", () => {
	setup()
	const eArt = rf.TRAIL_ART_NEUTRAL_BASE + rf.TRAIL_ART_NEUTRAL_VALUES.indexOf("E")
	const floodArt = rf.TRAIL_ART_HAZARD_BASE
	const fArt = rf.TRAIL_ART_NEUTRAL_BASE + rf.TRAIL_ART_NEUTRAL_VALUES.indexOf("F")
	const action = { type: ActionType.MOVE, from: "E", steps: ["FLOOD-1", "F"], playerFees: { Two: 4 }, bankFees: 2 }
	const params = actionHistoryParams(action, [], "E", { fromArt: eArt, stepArts: [floodArt, fArt], toArt: fArt })
	const restored = expandHistoryAction(rf.actionCode(ActionType.MOVE), params[0])
	expect(restored).toEqual({ ...action, fromArt: eArt, stepArts: [floodArt, fArt], toArt: fArt })
	expect(historyActionTokens(restored).map((t) => t.chip ?? t.text ?? (t.disc ? "disc" : t.img))).toEqual([
		"/static/ROW/images/row/e.jpg",
		"disc",
		"→",
		"/static/ROW/images/row/flood_green.jpg",
		"→",
		"/static/ROW/images/row/f.jpg",
		"Two",
		"+4$",
		"Bank",
		"+2$",
	])
})

it("names a departed human with their own name and the loser mark", () => {
	const store = setup()
	store.missingPlayers = ["Two"]
	store.displayNames = { Two: "Deux" }
	expect(historyName("One")).toBe("One")
	expect(historyName("Two")).toBe("Deux (L)")
})

function entryFor(action) {
	return [rf.actionCode(action.type), 0, 0, [compactHistoryActionParams(action)]]
}

it("collects the trail spots a move history row points at", () => {
	const from = rf.TRAIL_LOCATION_VALUES[0]
	const step = rf.TRAIL_LOCATION_VALUES[1]
	const targets = actionTargets(entryFor({ type: ActionType.MOVE, from, steps: [step] }))
	expect(targets.locations).toContain(from)
	expect(targets.locations).toContain(step)
})

it("collects the city a delivery history row points at", () => {
	const city = rf.CITY_VALUES[0]
	const targets = actionTargets(entryFor({ type: ActionType.DELIVER_TO_CITY, city, certificates: 2 }))
	expect(targets.cities).toEqual([city])
})

it("shows the sold cards, summed value, transport cost and income of a Kansas City delivery", () => {
	setup()
	const cards = [
		{ type: "TEXAS_LONGHORN", value: 5, points: 0 },
		{ type: "HOLSTEIN", value: 3, points: 0 },
		{ type: "GUERNSEY", value: 2, points: 0 },
	]
	const action = { type: ActionType.DELIVER_TO_CITY, city: "ALBUQUERQUE", certificates: 0, cattleCards: cards, soldValue: 10, transport: 5 }
	const params = compactHistoryActionParams(action)
	const restored = expandHistoryAction(rf.actionCode(action.type), params)
	expect(restored.cattleCards).toEqual(cards)
	expect(restored.soldValue).toBe(10)
	expect(restored.transport).toBe(5)
	const tokens = historyActionTokens(restored)
	expect(tokens.filter((t) => t.saleCard).map((t) => [t.saleCard.type, t.value, t.counted])).toEqual([
		["TEXAS_LONGHORN", 5, true],
		["HOLSTEIN", 3, true],
		["GUERNSEY", 2, true],
	])
	const texts = tokens.map((t) => t.text).filter(Boolean)
	expect(texts).toContain("Sold")
	expect(texts).toContain("= 10$")
	expect(texts).toContain("Transport −5$")
	expect(texts).toContain("Income +5$")
	expect(historyDeltaTokens([5, 0], { dollars: false })).toEqual([])
})

it("counts each cattle type once and includes the KC crest bonus, certificates and net income", () => {
	setup()
	const action = {
		type: ActionType.DELIVER_TO_CITY,
		city: "KANSAS_CITY",
		certificates: 2,
		soldValue: 3,
		transport: 0,
		cattleCards: [
			{ type: "HOLSTEIN", value: 3, points: 0 },
			{ type: "HOLSTEIN", value: 3, points: 0 },
			{ id: "AUX_SF" },
		],
	}
	const tokens = historyActionTokens(action)
	expect(tokens.filter((t) => t.saleCard).map((t) => [t.value, t.counted])).toEqual([[3, true], [3, false], [null, true]])
	const texts = tokens.map((t) => t.text).filter(Boolean)
	expect(texts).toEqual(expect.arrayContaining(["Certs +2", "KC crest +6$", "Income +11$"]))
	expect(viewHistoryShowsIncome(action)).toBe(true)
})

it("groups history into turns and splits out system events", () => {
	const gain = rf.actionCode(ActionType.GAIN_2_DOLLARS)
	const groups = groupTurns([[gain, 0, 0], [gain, 0, 0], [rf.HIST_END_TURN, 0, 0], [rf.HIST_UNDO, 1, 0], [gain, 1, 0], [rf.HIST_SKIP, 1, 0], [gain, 1, 0], [rf.HIST_END_TURN, 1, 0], [gain, 0, 0]])
	expect(groups.map((g) => [!!g.system, g.indexes])).toEqual([[false, [0, 1, 2]], [true, [3]], [false, [4, 5, 6, 7]], [false, [8]]])
})

it("records the actor's dollar and certificate change only when non-zero", () => {
	const store = setup()
	const game = Game.start([{ name: "One", color: "RED", type: "HUMAN" }, { name: "Two", color: "BLUE", type: "HUMAN" }], defaultOptions(), new JavaRandom(0))
	store.setGame(game)
	const ps = game.playerState("One")
	const gain = rf.actionCode(ActionType.GAIN_2_DOLLARS)
	addHistory(gain, 0, 0, null, false, [ps.balance, ps.tempCertificates])
	ps.balance += 3
	addHistory(gain, 0, 0, null, false, [ps.balance - 3, ps.tempCertificates])
	expect(store.history[0]).toHaveLength(3)
	expect(store.history[1][3]).toBeNull()
	expect(store.history[1][4]).toEqual([3, 0])
	ps.gainTempCertificates(1)
	addHistory(gain, 0, 0, null, false, [ps.balance, 0])
	expect(store.history[2][4]).toEqual([0, 1, 1])
	expect(historyDeltaTokens([-2, 1, 3]).map((t) => t.text ?? "img")).toEqual(["−2$", "img", "+1 (3)"])
	expect(historyDeltaTokens([0, 1, 2]).map((t) => t.text ?? "img")).toEqual(["img", "+1 (2)"])
	expect(historyDeltaTokens(undefined)).toEqual([])
})

it("shows which disc was removed and stores the unlock param for replay", () => {
	setup()
	const action = { type: ActionType.UNLOCK_WHITE, unlock: Unlockable.EXTRA_CARD }
	const params = compactHistoryActionParams(action)
	expect(params).toEqual([rf.ACTION_PARAM_BIT.unlock, rf.UNLOCKABLE_VALUES.indexOf(Unlockable.EXTRA_CARD)])
	const restored = expandHistoryAction(rf.actionCode(action.type), params)
	expect(restored).toEqual(action)
	expect(historyActionTokens(restored).map((t) => t.text ?? t.img)).toContain("Hand limit +1 ($5 space)")
})

it("shows the chosen Kansas City tile, and survives the history round trip", () => {
	setup()
	const tokenSrc = (action) => historyActionTokens(action).map((token) => token.img ?? token.text)
	const worker = { type: ActionType.CHOOSE_FORESIGHT_1, choice: 1, worker: "ENGINEER" }
	const roundTrip = expandHistoryAction(rf.actionCode(worker.type), compactHistoryActionParams(worker))
	expect(roundTrip.worker).toBe("ENGINEER")
	expect(tokenSrc(roundTrip)[0]).toMatch(/engineer/i)
	const teepee = { type: ActionType.CHOOSE_FORESIGHT_2, choice: 0, locationArt: foresightArtId({ teepee: "GREEN" }) }
	expect(tokenSrc(teepee)[0]).toMatch(/teepee/i)
	// Rows saved before the tile was recorded keep the column-choice fallback.
	expect(tokenSrc({ type: ActionType.CHOOSE_FORESIGHT_3, choice: 1 })).toEqual(["/static/ROW/images/row/icons/auxiliary.png", "2"])
})

it("matches each undo to the newest step it cancels, like the replay", () => {
	const gain = rf.actionCode(ActionType.GAIN_1_DOLLAR)
	const history = [[gain, 0, 0], [gain, 0, 0], [rf.HIST_UNDO, 0, 0], [rf.HIST_UNDO, 0, 0], [gain, 0, 0], [rf.HIST_END_TURN, 0, 0]]
	expect([...undoneIndexes(history)].sort()).toEqual([0, 1, 2, 3])
	expect(groupTurns(history, undoneIndexes(history)).map((g) => g.indexes)).toEqual([[4, 5]])
})
