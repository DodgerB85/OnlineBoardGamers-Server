/**
 * A resignation during the production turn order must persist the cleaned model
 * (resign history, bot display name, removed pieces, queue without the resigner)
 * via saveGame, not as a saved-for-later saveStackMove premove.
 *
 * Run with:
 *     node --test tests/resign-action.test.js
 */
import test from "node:test"
import assert from "node:assert/strict"
import { register } from "node:module"

const loaderSource = `
import { existsSync } from "node:fs"
import { fileURLToPath, pathToFileURL } from "node:url"
import path from "node:path"
export async function resolve(specifier, context, nextResolve) {
	if ((specifier.startsWith(".") || specifier.startsWith("/")) && !path.extname(specifier)) {
		const parent = context.parentURL ? fileURLToPath(context.parentURL) : process.cwd()
		const base = specifier.startsWith("/") ? specifier : path.resolve(path.dirname(parent), specifier)
		if (existsSync(base + ".js")) return { url: pathToFileURL(base + ".js").href, shortCircuit: true }
	}
	return nextResolve(specifier, context)
}
`
register("data:text/javascript," + encodeURIComponent(loaderSource), import.meta.url)

globalThis.window = globalThis.window || {}
globalThis.window.atob = globalThis.window.atob || globalThis.atob
globalThis.window.btoa = globalThis.window.btoa || globalThis.btoa
globalThis.window.initData = {
	pov: 0,
	playerNames: [],
	gameID: 1,
	gameName: "resign-action-test",
	gameCreationTimestamp: 0,
	finishedGame: false,
	startingMap: [],
	startingOptions: [],
	preferredRNBoptions: {},
	currentMoveData: {},
	allMyMoveData: [],
	allStackData: [],
	currentPlayers: [],
	transactionID: "",
	kickoutRequired: 0,
	secondsToNextKickout: 99999,
	notes: "",
	yourTurnAudioType: 0,
	myStatsExcludeConsent: 0,
	statsExcludedGame: false,
}
function makeElementStub() {
	return {
		style: {},
		classList: { add: () => {}, remove: () => {}, contains: () => false },
		setAttribute: () => {},
		appendChild: () => {},
		removeChild: () => {},
		innerHTML: "",
		textContent: "",
		content: { firstChild: null },
		firstChild: null,
		children: [],
		parentNode: null,
	}
}
globalThis.document = globalThis.document || {
	cookie: "",
	getElementById: () => null,
	querySelector: () => null,
	querySelectorAll: () => [],
	documentElement: { clientWidth: 800, clientHeight: 600 },
	createElement: () => makeElementStub(),
	createElementNS: () => makeElementStub(),
	createTextNode: () => ({}),
	createComment: () => ({}),
	body: makeElementStub(),
	head: makeElementStub(),
}
globalThis.window.document = globalThis.window.document || globalThis.document
globalThis.alert = globalThis.alert || (() => {})
globalThis.msgpack = globalThis.msgpack || {
	encode: (value) => new TextEncoder().encode(JSON.stringify(value)),
	decode: (buffer) => JSON.parse(new TextDecoder().decode(buffer)),
}

let rf, Bot, IO, funcs, useModelStore, usePersonalStore, createPinia, setActivePinia, setupError
try {
	await import("../src/pakoLib.js")
	;({ createPinia, setActivePinia } = await import("pinia"))
	rf = await import("../src/js/RNBreference.js")
	funcs = await import("../src/js/RNBfuncs.js")
	Bot = await import("../src/js/RNBbot.js")
	IO = await import("../src/backend/RNB_IO.js")
	;({ useModelStore } = await import("../src/stores/RNBstore.js"))
	;({ usePersonalStore } = await import("../src/stores/RNBpersonal.js"))
} catch (error) {
	setupError = error
}
const skip = setupError ? `Run 'npm install' in RNB/vueRNB first (${setupError.message})` : false

function setupResignState() {
	setActivePinia(createPinia())
	const store = useModelStore()
	const personal = usePersonalStore()

	store.players.splice(0)
	for (const name of ["A", "B", "C"]) store.players.push({ name, displayName: name, colour: 0, RnD: [0, 0, 0, 0, 0, 0, 0, 0] })
	store.ALL_TRANSPORTERS.splice(0)
	store.ALL_TRANSPORTERS.push(
		{ id: 0, type: rf.WAGON, ownerIndex: 2, location: [rf.LOCATION_LAND_VERTEX, 0, 0] },
		{ id: 1, type: rf.WAGON, ownerIndex: 1, location: [rf.LOCATION_LAND_VERTEX, 0, 0] },
	)
	store.ALL_RESOURCES.splice(0)

	store.gameflow.turn = 27
	store.gameflow.phase = rf.PHASE_PRODUCTION_TO
	store.gameflow.turnOrder = [2, 1, 0]
	store.gameflow.fullTurnOrder = [2, 1, 0]
	store.gameflow.wonderPrayingOrder = [0, 1, 2]
	store.gameflow.newWonderPrayingOrder = [-1, -1, -1]
	store.history.splice(0)
	store.actionStack.splice(0)
	store.undoPoints.splice(0)
	store.stackControl.loadedPreMove = false
	store.stackControl.preMoveResetData = ""

	personal.pov = 2
	personal.name = "C"
	personal.gameID = 1
	personal.latestUpdate = 100
	personal.liveWS = false
	personal.soloGame = false
	personal.trainingGame = false
	personal.haltPlay = false
	window.initData.pov = 2
	window.initData.latestUpdate = 100
	window.initData.gameID = 1
	return { store, personal }
}

test("actionResign saves the cleaned model and hands the turn to the next player", { skip: skip }, async () => {
	const { store, personal } = setupResignState()
	const requests = []
	const originalFetch = globalThis.fetch
	globalThis.fetch = async (url, options) => {
		const body = JSON.parse(options.body)
		requests.push({ url, ...body })
		const reply =
			body.action === "resign"
				? { latestUpdate: 200, secondsToNextKickout: 99999 }
				: { latestUpdate: 300, secondsToNextKickout: 99999 }
		return { ok: true, json: async () => reply }
	}
	try {
		await Bot.actionResign()
	} finally {
		globalThis.fetch = originalFetch
	}

	assert.deepEqual(
		requests.map((request) => request.action),
		["resign", "saveGame"],
	)
	assert.equal(requests[1].latestUpdate, 200, "saveGame must use the latestUpdate returned by resign")
	assert.deepEqual(requests[1].allIsCurrentPlayers, ["B"])
	assert.deepEqual(requests[1].allRemainingPlayersInTurnOrder, ["B", "A"])
	assert.deepEqual(requests[1].allIsCurrentPlayerSeats, [1])
	assert.deepEqual(requests[1].allRemainingPlayerSeats, [1, 0])
	assert.deepEqual(requests[1].pendingPlayersArr, ["A"])

	assert.equal(store.players[2].displayName, rf.BOT_NAME)
	assert.equal(store.gameflow.turnOrder.length, 2)
	assert.equal(store.players[2].displayName, rf.BOT_NAME)
	assert.equal(store.ALL_TRANSPORTERS[0].location[0], rf.LOCATION_OOB)
	assert.deepEqual(store.ALL_TRANSPORTERS[1].location, [rf.LOCATION_LAND_VERTEX, 0, 0])
	assert.equal(store.history.at(-2)[0], rf.HIST_RESIGN)
	assert.equal(store.history.at(-1)[0], rf.HIST_NO_PRODUCTION_ACTIONS)
	assert.equal(store.viewSettings.showLoader, false)
	assert.equal(personal.haltPlay, false)
	assert.equal(personal.latestUpdate, 300)

	const bytes = Uint8Array.from(atob(requests[1].gameDataB64), (char) => char.charCodeAt(0))
	const savedModel = JSON.parse(pako.ungzip(bytes, { to: "string" }))
	assert.deepEqual(savedModel[0][2][0], ["C", rf.BOT_NAME])
	assert.equal(savedModel[4].at(-2)[0], rf.HIST_RESIGN)
	assert.deepEqual(savedModel[2][0][2], [], "the resigned player's transporters export as out of bounds")
	assert.deepEqual(savedModel[2][1][2], [0, 0], "another player's transporter stays on the map")
})

test("syncError clears the loader instead of freezing the game", { skip: skip }, async () => {
	const { store, personal } = setupResignState()
	const originalFetch = globalThis.fetch
	globalThis.fetch = async () => ({ ok: true, json: async () => ({ syncError: true }) })
	try {
		await IO.saveStackMove(false)
	} finally {
		globalThis.fetch = originalFetch
	}

	assert.equal(store.viewSettings.showLoader, false)
	assert.equal(personal.haltPlay, false)
	assert.equal(store.gameMessages.errorText, "It appears you have an older version of the game. Please refresh the page")
})
