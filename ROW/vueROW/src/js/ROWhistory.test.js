import { afterEach, expect, it, vi } from "vitest"
import { createPinia, setActivePinia } from "pinia"
import i18n from "../i18n"
import { actionHistoryParams, addHistory, playerIndexByName, playerNameByIndex } from "./ROWmodel"
import { historyActionTokens, locationLabel, historyName } from "./ROWview"
import { compactAction, compactHistoryActionParams, expandHistoryAction } from "./ROWfuncs"
import { actionTargets } from "./ROWhistory"
import { ActionType } from "./ROWcore"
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
