import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createPinia, setActivePinia } from "pinia"
import * as IO from "./DDL_IO.js"
import * as model from "../js/DDLmodel.js"
import * as controller from "../js/DDLcontroller.js"
import * as rf from "../js/DDLreference.js"
import { useModelStore } from "../stores/DDLstore.js"
import { usePersonalStore } from "../stores/DDLpersonal.js"

vi.mock("../js/DDLfuncs.js", () => ({ getCookie: () => "csrf" }))
vi.mock("../js/DDLmodel.js", () => ({
	importGameData: vi.fn(),
	exportGameData: vi.fn(() => "exported-position"),
	addHistory: vi.fn(),
}))
vi.mock("../js/DDLcontroller.js", () => ({ startPlayerTurn: vi.fn() }))
vi.mock("./DDLwebsocket.js", () => ({}))
vi.mock("../i18n.js", () => ({ default: { global: { t: (key) => key } } }))

function response(data) {
	return { ok: true, json: async () => data }
}

beforeEach(() => {
	setActivePinia(createPinia())
	vi.clearAllMocks()
	vi.stubGlobal("window", { initData: { latestUpdate: 100 } })
	vi.stubGlobal("fetch", vi.fn())
	vi.spyOn(console, "error").mockImplementation(() => {})
	const personal = usePersonalStore()
	personal.gameID = 12
	personal.latestUpdate = 100
	personal.pov = 0
	personal.liveWS = false
	const store = useModelStore()
	store.players = [{ name: "A" }, { name: "B" }]
	store.gameflow.turnOrder = [0, 1]
	store.viewSettings.performingRewind = true
})

afterEach(() => {
	vi.restoreAllMocks()
	vi.unstubAllGlobals()
})

describe("rewind persistence", () => {
	it("sends the version returned by the rewind and records it before exporting", async () => {
		fetch.mockResolvedValueOnce(response({ gameData: "rewound-position", latestUpdate: 101 }))
		fetch.mockResolvedValueOnce(response({ latestUpdate: 102, secondsToNextKickout: 50 }))
		await IO.loadRewind()
		const payload = JSON.parse(fetch.mock.calls[1][1].body)
		expect(payload.action).toBe("updateDataFromLoadRewind")
		expect(payload.latestUpdate).toBe(101)
		expect(model.importGameData).toHaveBeenCalledWith("rewound-position")
		expect(model.addHistory).toHaveBeenCalledWith(rf.HIST_REWIND, 0)
		expect(model.addHistory.mock.invocationCallOrder[0]).toBeLessThan(model.exportGameData.mock.invocationCallOrder[0])
		expect(usePersonalStore().latestUpdate).toBe(102)
		expect(useModelStore().gameMessages.successText).toBe("messages.rewindLoaded")
	})

	it("reports a stale completion without announcing success or losing the known version", async () => {
		fetch.mockResolvedValueOnce(response({ gameData: "rewound-position", latestUpdate: 101 }))
		fetch.mockResolvedValueOnce(response({ syncError: true }))
		await IO.loadRewind()
		expect(usePersonalStore().latestUpdate).toBe(101)
		expect(window.initData.latestUpdate).toBe(101)
		expect(useModelStore().gameMessages.errorText).toBe("errors.staleVersion")
		expect(useModelStore().gameMessages.successText).toBe("")
		expect(controller.startPlayerTurn).not.toHaveBeenCalled()
		expect(useModelStore().viewSettings.performingRewind).toBe(false)
	})

	it("surfaces a network failure during completion and releases the loader", async () => {
		fetch.mockResolvedValueOnce(response({ gameData: "rewound-position", latestUpdate: 101 }))
		fetch.mockRejectedValueOnce(new Error("offline"))
		await IO.loadRewind()
		expect(useModelStore().gameMessages.errorText).toBe("errors.rewind")
		expect(useModelStore().gameMessages.successText).toBe("")
		expect(useModelStore().viewSettings.showLoader).toBe(false)
		expect(controller.startPlayerTurn).not.toHaveBeenCalled()
	})
})

describe("submission results", () => {
	it("registers the tie-break roster against the known game version", async () => {
		fetch.mockResolvedValueOnce(response({ ok: true }))
		expect(await IO.openAuctionTiebreak(["A", "B"])).toEqual({ ok: true })
		expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ action: "openTiebreak", gameID: 12, latestUpdate: 100, tiedPlayers: ["A", "B"] })
	})

	it("reports an unsuccessful tie-break registration after a network failure", async () => {
		fetch.mockRejectedValueOnce(new Error("offline"))
		expect(await IO.openAuctionTiebreak(["A", "B"])).toEqual({ ok: false, error: "errors.couldNotSaveBid" })
	})

	it("returns true after a successful resignation", async () => {
		fetch.mockResolvedValueOnce(response({ missingPlayers: [] }))
		expect(await IO.resign()).toBe(true)
		expect(useModelStore().viewSettings.showLoader).toBe(false)
	})

	it("returns false and keeps an error after a failed resignation", async () => {
		fetch.mockRejectedValueOnce(new Error("offline"))
		expect(await IO.resign()).toBe(false)
		expect(useModelStore().gameMessages.errorText).toBe("errors.resigning")
		expect(useModelStore().viewSettings.showLoader).toBe(false)
	})

	it("preserves the known save version when the server returns an error message", async () => {
		fetch.mockResolvedValueOnce(response({ errorMessage: "Cannot save this position" }))
		await IO.saveGame()
		expect(usePersonalStore().latestUpdate).toBe(100)
		expect(usePersonalStore().haltPlay).toBe(false)
		expect(useModelStore().gameMessages.errorText).toBe("Cannot save this position")
		expect(useModelStore().viewSettings.showLoader).toBe(false)
		expect(controller.startPlayerTurn).not.toHaveBeenCalled()
	})
})
