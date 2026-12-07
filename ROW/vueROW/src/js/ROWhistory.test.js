import { afterEach, expect, it, vi } from "vitest"
import { createPinia, setActivePinia } from "pinia"
import i18n from "../i18n"
import { actionHistoryParams, addHistory, playerIndexByName, playerNameByIndex, restoreHistoryFrom } from "./ROWmodel"
import { compactAction } from "./ROWfuncs"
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

it("migrates legacy string history rows on load", () => {
	const store = setup()
	restoreHistoryFrom({
		history: [
			["MOVE", 0, 2, [{ type: ActionType.MOVE, steps: ["A"] }]],
			["END_TURN", 1, 1],
		],
	})
	expect(store.history).toEqual([
		[rf.actionCode(ActionType.MOVE), 0, 2, [[rf.ACTION_PARAM_BIT.steps, [rf.TRAIL_LOCATION_VALUES.indexOf("A")]]]],
		[rf.HIST_END_TURN, 1, 1],
	])
})

it("maps compact player indexes both ways", () => {
	setup()
	expect(playerIndexByName("Two")).toBe(1)
	expect(playerNameByIndex(1)).toBe("Two")
})
