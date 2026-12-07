import { afterEach, expect, it, vi } from "vitest"
import { createPinia, setActivePinia } from "pinia"
import i18n from "../i18n"
import { actionHistoryParams, addHistory, playerIndexByName, playerNameByIndex } from "./ROWmodel"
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
	addHistory("MOVE", 0, 0, actionHistoryParams({ type: "MOVE", steps: ["A"] }))
	now.mockReturnValue(1_015_000)
	addHistory("END_TURN", 1)

	expect(store.history).toEqual([
		["MOVE", 0, 10, [{ steps: ["A"] }]],
		["END_TURN", 1, 5],
	])
})

it("omits params for an action that has only a type", () => {
	const store = setup()
	vi.spyOn(Date, "now").mockReturnValue(1_001_000)
	addHistory("GAIN_1_DOLLAR", 0, 0, actionHistoryParams({ type: "GAIN_1_DOLLAR" }))
	expect(store.history).toEqual([["GAIN_1_DOLLAR", 0, 1]])
})

it("maps compact player indexes both ways", () => {
	setup()
	expect(playerIndexByName("Two")).toBe(1)
	expect(playerNameByIndex(1)).toBe("Two")
})
