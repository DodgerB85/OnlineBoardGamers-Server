import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createPinia, setActivePinia } from "pinia"
import * as IO from "./DDL_IO.js"
import * as model from "../js/DDLmodel.js"
import * as controller from "../js/DDLcontroller.js"
import * as rf from "../js/DDLreference.js"
import { useModelStore } from "../stores/DDLstore.js"
import { usePersonalStore } from "../stores/DDLpersonal.js"

vi.mock("../js/DDLfuncs.js", () => ({
	getCookie: () => "csrf",
	decompressChatData: vi.fn((data) => (data ? [{ 0: "decompressed", 1: 0, 2: String(data) }] : [])),
}))
vi.mock("../js/DDLmodel.js", () => ({
	importGameData: vi.fn(),
	exportGameData: vi.fn(() => "exported-position"),
	addHistory: vi.fn(),
	rebuildTurnOrder: vi.fn(),
	dropMissingPlayers: vi.fn(),
}))
vi.mock("../js/DDLcontroller.js", () => ({
	startPlayerTurn: vi.fn(),
	currentPlayerIndex: vi.fn(() => 0),
	currentPlayerObj: vi.fn(() => ({ name: "A" })),
}))
vi.mock("./DDLwebsocket.js", () => ({
	StartWebSocket: vi.fn(() => Promise.resolve(null)),
	broadcastGameUpdate: vi.fn(),
	broadcastChatUpdate: vi.fn(),
	refreshPendingGameUpdate: vi.fn(),
}))
vi.mock("../i18n.js", () => ({ default: { global: { t: (key) => key } } }))

function response(data, options = {}) {
	return {
		ok: options.ok !== undefined ? options.ok : true,
		status: options.status,
		json: async () => data,
	}
}

beforeEach(() => {
	setActivePinia(createPinia())
	vi.clearAllMocks()
	controller.currentPlayerIndex.mockReturnValue(0)
	controller.currentPlayerObj.mockReturnValue({ name: "A" })
	vi.stubGlobal("window", { initData: { latestUpdate: 100 }, location: { reload: vi.fn() } })
	vi.stubGlobal("fetch", vi.fn())
	vi.spyOn(console, "error").mockImplementation(() => {})
	const personal = usePersonalStore()
	personal.gameID = 12
	personal.latestUpdate = 100
	personal.pov = 0
	personal.liveWS = false
	personal.kickoutRequired = 0
	personal.kickoutFlexiData = []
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
		expect(model.addHistory).toHaveBeenCalledWith(rf.HIST_REWIND, 0, 0)
		expect(model.addHistory.mock.invocationCallOrder[0]).toBeLessThan(model.exportGameData.mock.invocationCallOrder[0])
		expect(usePersonalStore().latestUpdate).toBe(102)
		expect(useModelStore().gameMessages.successText).toBe("messages.rewindLoaded")
	})

	it("records admin rewind rows with seat -1", async () => {
		const personal = usePersonalStore()
		personal.pov = -9
		fetch.mockResolvedValueOnce(response({ gameData: "rewound-position", latestUpdate: 101 }))
		fetch.mockResolvedValueOnce(response({ latestUpdate: 102 }))
		await IO.loadRewind()
		expect(model.addHistory).toHaveBeenCalledWith(rf.HIST_REWIND, -1, 0)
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

	it("applies kickout and flexi payload fields returned by rewind calls", async () => {
		fetch.mockResolvedValueOnce(
			response({
				gameData: "rewound-position",
				latestUpdate: 101,
				kickoutRequired: 1,
				secondsToNextKickout: 70,
				KickoutFlexiDataArray: [["B", 12]],
				kickoutVotesData: { A: ["B", 99] },
				kickoutVoteThreshold: 2,
			}),
		)
		fetch.mockResolvedValueOnce(
			response({
				latestUpdate: 102,
				kickoutRequired: 2,
				secondsToNextKickout: 60,
				KickoutFlexiDataArray: [["A", 5]],
				kickoutVotesData: { B: ["A", 100] },
				kickoutVoteThreshold: 3,
			}),
		)
		await IO.loadRewind()
		const personal = usePersonalStore()
		const store = useModelStore()
		expect(personal.latestUpdate).toBe(102)
		expect(personal.kickoutRequired).toBe(2)
		expect(personal.secondsToNextKickout).toBe(60)
		expect(personal.kickoutFlexiData).toEqual([["A", 5]])
		expect(store.kickoutVotesData).toEqual({ B: ["A", 100] })
		expect(store.kickoutVoteThreshold).toBe(3)
		expect(store.history).toEqual([])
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

	it("sends latestUpdate and seat when resigning, applies kickout payload and drops missing seats before saving", async () => {
		fetch.mockResolvedValueOnce(
			response({
				latestUpdate: 106,
				missingPlayers: ["A"],
				kickoutRequired: 1,
				secondsToNextKickout: 40,
				KickoutFlexiDataArray: [["A", 4]],
				kickoutVotesData: {},
				kickoutVoteThreshold: 2,
			}),
		)
		fetch.mockResolvedValueOnce(response({ latestUpdate: 107 }))
		expect(await IO.resign()).toBe(true)
		const resignBody = JSON.parse(fetch.mock.calls[0][1].body)
		expect(resignBody).toMatchObject({ action: "resign", gameID: 12, latestUpdate: 100, seat: 0 })
		expect(model.dropMissingPlayers).toHaveBeenCalledWith([0], "resign", 0)
		const saveBody = JSON.parse(fetch.mock.calls[1][1].body)
		expect(saveBody.action).toBe("saveGame")
		expect(saveBody.latestUpdate).toBe(106)
		expect(usePersonalStore().latestUpdate).toBe(107)
		expect(usePersonalStore().kickoutFlexiData).toEqual([["A", 4]])
	})

	it("applies kickout fields to save responses and resets kickoutRequired when absent", async () => {
		fetch.mockResolvedValueOnce(
			response({
				latestUpdate: 101,
				secondsToNextKickout: 42,
				kickoutRequired: 2,
				KickoutFlexiDataArray: [["B", 12]],
				kickoutVotesData: { A: ["B", 123] },
				kickoutVoteThreshold: 3,
			}),
		)
		await IO.saveGame()
		const personal = usePersonalStore()
		const store = useModelStore()
		expect(personal.latestUpdate).toBe(101)
		expect(window.initData.latestUpdate).toBe(101)
		expect(personal.secondsToNextKickout).toBe(42)
		expect(personal.kickoutRequired).toBe(2)
		expect(personal.kickoutFlexiData).toEqual([["B", 12]])
		expect(store.kickoutVotesData).toEqual({ A: ["B", 123] })
		expect(store.kickoutVoteThreshold).toBe(3)
		expect(personal.haltPlay).toBe(false)
		expect(store.viewSettings.showLoader).toBe(false)
		expect(controller.startPlayerTurn).toHaveBeenCalled()

		personal.kickoutRequired = 2
		fetch.mockResolvedValueOnce(response({ latestUpdate: 102 }))
		await IO.saveGame()
		expect(personal.kickoutRequired).toBe(0)
		expect(personal.secondsToNextKickout).toBe(42)
	})

	it("exports the trimmed game-over payload and reports FINISHED on the final save", async () => {
		const store = useModelStore()
		const personal = usePersonalStore()
		store.gameflow.phase = rf.PHASE_GAME_OVER
		store.gameflow.finalPositions = [[0], [1]]
		store.gameflow.winnerNames = ["A"]
		store.players[0].score = 12
		store.players[1].score = 4
		fetch.mockResolvedValueOnce(response({ latestUpdate: 103, kickoutRequired: 0 }))
		await IO.saveGame(false)
		expect(model.exportGameData).toHaveBeenCalledWith(true)
		const body = JSON.parse(fetch.mock.calls[0][1].body)
		expect(body.status).toBe("FINISHED")
		expect(body.saveRewind).toBe(false)
		expect(body.winnerUsername).toEqual(["A"])
		expect(body.winnerSeats).toEqual([0])
		expect(body.finalPositions).toEqual([[0], [1]])
		expect(body.finalPositionsSeats).toEqual([[0], [1]])
		expect(body.saveRewind).toBe(false)
		expect(personal.finishedGame).toBe(true)
		expect(personal.kickoutRequired).toBe(0)
	})

	it("copies the game from the replayed frame with truncated history and restores the live history", async () => {
		const store = useModelStore()
		store.history.splice(0, store.history.length, [0, -1, 1], [1, 0, 2], [2, 0, 3])
		store.replayStep = 1
		let seen = null
		model.exportGameData.mockImplementationOnce(() => {
			seen = store.history.map((entry) => [...entry])
			return "truncated-export"
		})
		fetch.mockResolvedValueOnce(response({ newID: 55 }))
		const result = await IO.copyGameToNewPracticeGame()
		expect(result).toEqual({ newID: 55 })
		expect(seen).toEqual([[0, -1, 1], [1, 0, 2]])
		expect(store.history).toHaveLength(3)
		const body = JSON.parse(fetch.mock.calls[0][1].body)
		expect(body).toMatchObject({ action: "copyGame", gameID: 12, data: "truncated-export", turn: store.gameflow.turn, phase: store.gameflow.phase })
	})
})

describe("live data and kickout actions", () => {
	it("applies kickout fields even when a poll reports the known version", async () => {
		fetch.mockResolvedValueOnce(
			response({
				latest: true,
				kickoutRequired: 2,
				secondsToNextKickout: 33,
				KickoutFlexiDataArray: [["B", 5]],
				kickoutVotesData: { A: ["B", 99] },
				kickoutVoteThreshold: 3,
			}),
		)
		await IO.checkForLatestData()
		const personal = usePersonalStore()
		const store = useModelStore()
		expect(model.importGameData).not.toHaveBeenCalled()
		expect(personal.kickoutRequired).toBe(2)
		expect(personal.secondsToNextKickout).toBe(33)
		expect(personal.kickoutFlexiData).toEqual([["B", 5]])
		expect(store.kickoutVotesData).toEqual({ A: ["B", 99] })
		expect(store.kickoutVoteThreshold).toBe(3)
		expect(controller.startPlayerTurn).not.toHaveBeenCalled()
	})

	it("imports a newer polled position, rebuilds turn order and starts the turn", async () => {
		fetch.mockResolvedValueOnce(
			response({
				latest: false,
				gameData: "exported-position",
				latestUpdate: 105,
				secondsToNextKickout: 20,
				kickoutRequired: 1,
				KickoutFlexiDataArray: [],
				kickoutVotesData: {},
				kickoutVoteThreshold: 2,
			}),
		)
		await IO.checkForLatestData()
		expect(model.importGameData).toHaveBeenCalledWith("exported-position", { finished: false })
		expect(model.rebuildTurnOrder).toHaveBeenCalled()
		expect(usePersonalStore().latestUpdate).toBe(105)
		expect(usePersonalStore().kickoutRequired).toBe(1)
		expect(usePersonalStore().secondsToNextKickout).toBe(20)
		expect(usePersonalStore().kickoutFlexiData).toEqual([])
		expect(controller.startPlayerTurn).toHaveBeenCalled()
	})

	it("reloads centrally on a 409 or reload:true response", async () => {
		fetch.mockResolvedValueOnce(response({ error: "Rules changed" }, { ok: false, status: 409 }))
		await IO.checkForLatestData()
		expect(useModelStore().gameMessages.errorText).toBe("Rules changed")
		expect(window.location.reload).toHaveBeenCalledTimes(1)

		fetch.mockResolvedValueOnce(response({ reload: true, errorMessage: "Old client" }))
		await IO.loadRewind()
		expect(useModelStore().gameMessages.errorText).toBe("Old client")
		expect(window.location.reload).toHaveBeenCalledTimes(2)
	})

	it("records a kickout vote payload and reports server kickout errors without alerts", async () => {
		fetch.mockResolvedValueOnce(
			response({
				voteCast: true,
				threshold: 2,
				votesData: JSON.stringify({ A: ["B", 123] }),
				latestUpdate: 100,
				kickoutRequired: 2,
				kickoutVotesData: { A: ["B", 123] },
				kickoutVoteThreshold: 2,
			}),
		)
		const data = await IO.kickout()
		expect(data.voteCast).toBe(true)
		const body = JSON.parse(fetch.mock.calls[0][1].body)
		expect(body).toMatchObject({ action: "kickout", gameID: 12, kickedName: "A", kickedSeat: 0, seat: 0, latestUpdate: 100 })
		expect(useModelStore().kickoutVotesData).toEqual({ A: ["B", 123] })
		expect(useModelStore().kickoutVoteThreshold).toBe(2)
		expect(useModelStore().gameMessages.successText).toBe("messages.kickoutVote")

		fetch.mockResolvedValueOnce(response({ error: "This player is not eligible for kickout." }, { ok: false, status: 400 }))
		expect(await IO.kickout()).toBe(false)
		expect(useModelStore().gameMessages.errorText).toBe("This player is not eligible for kickout.")
		expect(useModelStore().viewSettings.showLoader).toBe(false)
	})

	it("drops kicked players with the kickout reason and kicker seat before saving", async () => {
		controller.currentPlayerIndex.mockReturnValue(1)
		controller.currentPlayerObj.mockReturnValue({ name: "B" })
		fetch.mockResolvedValueOnce(
			response({
				voteCast: false,
				latestUpdate: 108,
				missingPlayers: ["B"],
				kickoutRequired: 0,
				KickoutFlexiDataArray: [],
			}),
		)
		fetch.mockResolvedValueOnce(response({ latestUpdate: 109 }))
		await IO.kickout()
		expect(model.dropMissingPlayers).toHaveBeenCalledWith([1], "kickout", 0)
		const savePayload = JSON.parse(fetch.mock.calls[1][1].body)
		expect(savePayload.latestUpdate).toBe(108)
		expect(usePersonalStore().latestUpdate).toBe(109)
	})

})

describe("chat and notes persistence", () => {
	it("reloads chat messages without opening the chat panel", async () => {
		const store = useModelStore()
		store.viewSettings.showChat = false
		fetch.mockResolvedValueOnce(response({ chatData: "compressed-chat" }))
		await IO.reloadChatData()
		expect(store.chatData).toHaveLength(1)
		expect(store.viewSettings.showChat).toBe(false)

		store.viewSettings.showChat = true
		fetch.mockResolvedValueOnce(response({ chatData: "compressed-chat-2" }))
		await IO.reloadChatData()
		expect(store.viewSettings.showChat).toBe(true)
	})

	it("saves notes as plain text", async () => {
		usePersonalStore().notes = `<b>note & "quotes"</b>`
		fetch.mockResolvedValueOnce(response({ notePosted: true }))
		await IO.saveNotes()
		const body = JSON.parse(fetch.mock.calls[0][1].body)
		expect(body.notes).toBe(`<b>note & "quotes"</b>`)
		expect(body.action).toBe("saveNotes")
		expect(useModelStore().viewSettings.showLoader).toBe(false)
	})
})
