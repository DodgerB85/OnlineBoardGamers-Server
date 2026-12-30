import { describe, expect, it, vi } from "vitest"
import { findLastOwnEntryIndex, historyActorIndex, sinceLastTurn } from "../../../../Lobby/static/Lobby/common/replaySince.js"
import { retryDelay } from "../../../../Lobby/static/Lobby/common/liveRecovery.js"
import { resetTurnSignals, shouldNotifyTurnChange } from "../../../../Lobby/static/Lobby/common/turnSignals.js"

describe("replaySince", () => {
	it("finds the last own history entry and counts later moves", () => {
		const history = [
			[1, 0, 10, []],
			[2, 1, 10, []],
			[3, 0, 10, []],
			[4, 1, 10, []],
			[5, 1, 10, []],
		]
		expect(findLastOwnEntryIndex(history, 0)).toBe(2)
		const result = sinceLastTurn(history, 0, ["me", "opponent"])
		expect(result).toMatchObject({ show: true, count: 2, lastOwnIndex: 2 })
		expect(result.actors).toEqual([{ name: "opponent", count: 2 }])
	})

	it("ignores synthetic entries whose actor is not a seat number", () => {
		const history = [
			[1, 0, 10, []],
			[48, [0, 1], -1, 0],
			[2, 1, 10, []],
		]
		expect(historyActorIndex(history[1])).toBe(-1)
		expect(sinceLastTurn(history, 0, ["me", "opponent"])).toMatchObject({ show: true, count: 1 })
		expect(sinceLastTurn([history[0], history[1]], 0, ["me", "opponent"]).show).toBe(false)
	})

	it("hides when there are no own entries or no moves since the last one", () => {
		expect(sinceLastTurn([[1, 1, 0, []]], 0, ["me", "opponent"]).show).toBe(false)
		expect(sinceLastTurn([[1, 0, 0, []], [2, 0, 1, []]], 0, ["me"]).show).toBe(false)
	})
})

describe("liveRecovery retryDelay", () => {
	it("backs off exponentially and caps at 30s", () => {
		expect([0, 1, 2, 3, 4, 10].map(retryDelay)).toEqual([2000, 4000, 8000, 16000, 30000, 30000])
	})
})

describe("turnSignals", () => {
	it("seeds the current turn instead of initData.myMove", () => {
		const play = vi.fn(async () => {})
		vi.stubGlobal("window", { initData: { myMove: true } })
		vi.stubGlobal("Audio", class { play = play })
		try {
			resetTurnSignals()
			shouldNotifyTurnChange(false)
			shouldNotifyTurnChange(true, { audioType: 1 })
			expect(play).toHaveBeenCalledOnce()
		} finally {
			vi.unstubAllGlobals()
			resetTurnSignals()
		}
	})

	it("plays sound on transitions, shows notifications only while hidden, and never asks permission", () => {
		const play = vi.fn(async () => {})
		const notification = vi.fn()
		const requestPermission = vi.fn()
		class BrowserNotification {
			static permission = "granted"
			static requestPermission = requestPermission
			constructor(...args) { notification(...args) }
		}
		const document = { hidden: false, documentElement: { lang: "en" } }
		vi.stubGlobal("window", { initData: { myMove: false } })
		vi.stubGlobal("document", document)
		vi.stubGlobal("Audio", class { play = play })
		vi.stubGlobal("Notification", BrowserNotification)
		try {
			resetTurnSignals()
			shouldNotifyTurnChange(false)
			shouldNotifyTurnChange(true, { audioType: 1 })
			shouldNotifyTurnChange(true, { audioType: 1 })
			expect(play).toHaveBeenCalledOnce()
			expect(notification).not.toHaveBeenCalled()
			document.hidden = true
			shouldNotifyTurnChange(false)
			shouldNotifyTurnChange(true, { audioType: 1 })
			expect(play).toHaveBeenCalledTimes(2)
			expect(notification).toHaveBeenCalledOnce()
			BrowserNotification.permission = "default"
			shouldNotifyTurnChange(false)
			shouldNotifyTurnChange(true, { audioType: 1 })
			expect(notification).toHaveBeenCalledOnce()
			expect(requestPermission).not.toHaveBeenCalled()
		} finally {
			vi.unstubAllGlobals()
			resetTurnSignals()
		}
	})

	it("seeds from initial myMove and only alerts on a later false to true change", () => {
		const previousWindow = globalThis.window
		globalThis.window = { initData: { myMove: false } }
		try {
			resetTurnSignals()
			expect(shouldNotifyTurnChange(false)).toBe(false)
			expect(shouldNotifyTurnChange(true)).toBe(true)
			expect(shouldNotifyTurnChange(true)).toBe(false)
			resetTurnSignals()
			globalThis.window = { initData: { myMove: true } }
			expect(shouldNotifyTurnChange(true)).toBe(false)
			expect(shouldNotifyTurnChange(false)).toBe(false)
			expect(shouldNotifyTurnChange(true)).toBe(true)
		} finally {
			globalThis.window = previousWindow
			resetTurnSignals()
		}
	})
})
