import { readFileSync } from "node:fs"
import { beforeEach, describe, expect, it } from "vitest"
import { createPinia, setActivePinia } from "pinia"
import * as rf from "./UNDreference.js"
import * as eng from "./UNDengine.js"
import { compressJSON } from "./UNDcompress.js"
import { applyServerFinish, hiddenSeatForSave } from "./UNDserialize.js"
import * as model from "./UNDmodel.js"
import { useModelStore } from "../stores/UNDstore.js"
import { usePersonalStore } from "../stores/UNDpersonal.js"

const catalog = JSON.parse(readFileSync(new URL("../../../static/UND/modular/catalog.json", import.meta.url), "utf8"))

beforeEach(() => rf.setCatalog(catalog))

function setup() {
	const pinia = createPinia()
	setActivePinia(pinia)
	globalThis.window = {
		initData: {
			gameID: 42,
			playerNames: ["Alice", "Bob"],
			gameCreationTimestamp: 1700000000,
			latestUpdate: 1700000000,
			startingOptions: [1001],
			gameData: "{}",
			hiddenData: "{}",
			chatData: "",
		},
	}
	const store = useModelStore()
	const personal = usePersonalStore()
	personal.gameID = 42
	personal.name = "Alice"
	personal.pov = 0
	personal.gameCreationTimestamp = 1700000000
	personal.latestUpdate = 1700000000
	return { store, personal }
}

describe("server-ended games and final reveal", () => {
	it("derives the winner and reason from resign and kickout history", () => {
		const base = () => {
			const state = eng.createFullState(1, [11, 22])
			state.phase = rf.PHASE.PLAY
			state.current = 1
			return state
		}
		const resign = applyServerFinish(base(), [[rf.HIST_RESIGN, 1, 5]])
		expect(resign.phase).toBe(rf.PHASE.GAME_OVER)
		expect(resign.winner).toBe(0)
		expect(resign.winReason).toBe("RESIGN")
		const kicked = applyServerFinish(base(), [[rf.HIST_END_TURN, 0, 5], [rf.HIST_KICKOUT, 0, 5, [1]]])
		expect(kicked.winner).toBe(1)
		expect(kicked.winReason).toBe("KICKOUT")
	})

	it("final reveal keeps the acting seat's live hidden state and fills the opponent", () => {
		const { store } = setup()
		let state = eng.createFullState(1, [11, 22])
		state.phase = rf.PHASE.PLAY
		state.active = 0
		state.current = 0
		// Acting seat's live hand has already been updated by the ending action.
		state.seats[0].hand = ["USArmA1"]
		const staleActingBlob = hiddenSeatForSave(state, 0)
		staleActingBlob.hand = ["USAfow", "USArmA1"]
		state.seats[1].hand = ["AXISrmA1", "AXISps"]
		const opponentBlob = hiddenSeatForSave(state, 1)
		store.setGame(state)
		model.applyFinalReveal(
			{ players: { Alice: compressJSON(staleActingBlob), Bob: compressJSON(opponentBlob) } },
			{ keepSeat: 0 },
		)
		expect(store.game.seats[0].hand).toEqual(["USArmA1"])
		expect(store.game.seats[1].hand).toEqual(["AXISrmA1", "AXISps"])
	})

	it("decodes compressed chat history from the server", () => {
		const { store } = setup()
		const raw = compressJSON([["Bob", 5, "Hello"]])
		model.updateChatFromRaw(raw)
		expect(store.chatData.some((entry) => entry[0] === "Bob" && entry[2] === "Hello")).toBe(true)
		expect(store.chatData.at(-1)[0]).toBe("WelcomeBot")
	})
})
