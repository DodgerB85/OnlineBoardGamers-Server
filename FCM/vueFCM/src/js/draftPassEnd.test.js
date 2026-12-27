import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { createPinia, setActivePinia } from "pinia"
import fs from "node:fs"

const GAME_DATA =
	"H4sIAAAAAAAAA6VQQQoCMQz8y55H6CRpuz0LvmBvZQ/KLqwnQf0/pkVQPHhQCMkkM5PD1Dqj1jpM2zpdluVwvG/rdZgR4URo7aN2bIZhv51PN9fZF90MBqdqgHuo6OBNon0yF8uaVUfUHfuvuUmNqCINs2Om172U8iKey++MhP+eiX6zdIpFAhHNMsQ7lFmgDlgiykiI+E4wjR6axaLmJ4s5Iaowx3ZNkJDogzHZ+JG4R9cifwD2fWgW0AEAAA=="
const STARTING_MAP = [13, 2, 7, 1, 9, 2, 10, 3, 16, 3, 5, 2, 14, 3, 11, 2, 18, 2]
const STUCK_OPTIONS = [21, 18, 300, 22, 16, 999, 999, 999, 999, 999, 999, 20, 999, 999, 999, 999, 23, 999, 999]

let funcs, model, IO, useModelStore, usePersonalStore, posts

beforeAll(async () => {
	if (!globalThis.pako) (0, eval)(fs.readFileSync(new URL("../../../../Lobby/static/Lobby/common/pakoLib.js", import.meta.url), "utf8"))
	globalThis.alert = () => {}
	globalThis.document = { cookie: "" }
	globalThis.window = { performance, initData: {} }
	funcs = await import("./FCMfuncs.js")
	model = await import("./FCMmodel.js")
	IO = await import("../backend/FCM_IO.js")
	;({ useModelStore } = await import("../stores/FCMstore.js"))
	;({ usePersonalStore } = await import("../stores/FCMpersonal.js"))
})

beforeEach(() => {
	setActivePinia(createPinia())
	posts = []
	vi.stubGlobal("fetch", vi.fn(async (url, options) => {
		posts.push(JSON.parse(options.body))
		return { ok: true, json: async () => ({ latestUpdate: 1796795167018, secondsToNextKickout: 999 }) }
	}))
})

function loadReportedGame(options = STUCK_OPTIONS) {
	const store = useModelStore()
	const personal = usePersonalStore()
	store.externalStartingOptions.splice(0)
	for (const opt of options) store.externalStartingOptions.push(parseInt(opt, 10))
	model.setInternalStartingOptions(options)
	window.initData = {
		startingOptions: options,
		startingMap: STARTING_MAP,
		playerNames: ["TheToddFather", "Chibs"],
		seatPlayerNames: ["TheToddFather", "Chibs"],
		gameData: GAME_DATA,
		gameID: 38493,
		pov: 0,
		name: "TheToddFather",
	}
	funcs.importFCMmodel(GAME_DATA, false, false)
	personal.pov = 0
	personal.latestUpdate = "1796795167017"
	return store
}

describe("module draft passes", () => {
	it("ends the reported stuck draft on the next skip (both players already passed)", async () => {
		const store = loadReportedGame()
		expect(store.gameflow.phase).toBe(13)

		await IO.saveModuleSelection(999)
		expect(store.gameflow.phase).toBe(0)
		expect(posts[0].phase).toBe(0)
		expect(posts[0].SM).toBe(999)
	})

	it("does not end after a single pass, ends after every player passes in a row", async () => {
		const store = loadReportedGame([21, 18, 300, 22, 16])

		await IO.saveModuleSelection(999)
		expect(store.gameflow.phase).toBe(13)
		expect(posts[0].phase).toBe(13)

		await IO.saveModuleSelection(999)
		expect(store.gameflow.phase).toBe(0)
		expect(posts[1].phase).toBe(0)
	})

	it("adding a module breaks the run of passes", async () => {
		const store = loadReportedGame([21, 18, 300, 22, 16, 999])

		await IO.saveModuleSelection(0)
		expect(posts[0].SM).not.toBe(999)
		expect(store.gameflow.phase).toBe(13)
	})
})
