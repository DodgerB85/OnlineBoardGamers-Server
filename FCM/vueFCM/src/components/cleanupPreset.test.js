import { beforeAll, beforeEach, expect, it } from "vitest"
import { createPinia, setActivePinia } from "pinia"
import { createRenderer, h, nextTick } from "vue"
import fs from "node:fs"

function node(type, text = "") {
	return { type, text, props: {}, children: [], parent: null }
}
const renderer = createRenderer({
	createElement: node,
	createText: (t) => node("text", t),
	createComment: (t) => node("comment", t),
	setText: (n, t) => (n.text = t),
	setElementText: (n, t) => {
		n.text = t
		n.children = []
	},
	patchProp: (n, k, _, v) => (n.props[k] = v),
	insert(n, p, a) {
		if (n.parent) n.parent.children.splice(n.parent.children.indexOf(n), 1)
		const i = a ? p.children.indexOf(a) : -1
		p.children.splice(i < 0 ? p.children.length : i, 0, n)
		n.parent = p
	},
	remove(n) {
		if (n.parent) n.parent.children.splice(n.parent.children.indexOf(n), 1)
	},
	parentNode: (n) => n.parent,
	nextSibling: (n) => n.parent?.children[n.parent.children.indexOf(n) + 1],
})
const all = (n, p) => [...(p(n) ? [n] : []), ...n.children.flatMap((c) => all(c, p))]

let rf, funcs, IO, useModelStore, usePersonalStore, ActionAreaPrePhase

beforeAll(async () => {
	if (!globalThis.pako) (0, eval)(fs.readFileSync(new URL("../../../../Lobby/static/Lobby/common/pakoLib.js", import.meta.url), "utf8"))
	globalThis.alert = () => {}
	globalThis.document = { cookie: "", addEventListener() {}, removeEventListener() {}, getElementById() { return null } }
	globalThis.window = { performance, initData: {}, addEventListener() {}, removeEventListener() {} }
	rf = await import("../js/FCMreference")
	funcs = await import("../js/FCMfuncs")
	IO = await import("../backend/FCM_IO")
	;({ useModelStore } = await import("../stores/FCMstore"))
	;({ usePersonalStore } = await import("../stores/FCMpersonal"))
	;({ default: ActionAreaPrePhase } = await import("./ActionAreaPrePhase.vue"))
})

let pinia, store, personal

beforeEach(() => {
	pinia = createPinia()
	setActivePinia(pinia)
	store = useModelStore()
	personal = usePersonalStore()
	personal.pov = 0
	personal.name = "P0"
	personal.latestUpdate = "100"
	personal.tutorial = false
	store.players = [
		{
			name: "P0",
			displayName: "P0",
			colour: 0,
			milestones: [rf.FIRST_THROW_AWAY],
			resources: [rf.LEMONADE, rf.BEER, rf.PIZZA],
			employees: [],
			beach: [],
			marketers: [],
			restaurants: [],
		},
	]
})

it("saving a custom cleanup order marks the preset as a keep list", async () => {
	const root = node("root")
	const app = renderer.createApp({ render: () => h(ActionAreaPrePhase, { mode: "cleanup" }) })
	app.use(pinia)
	app.config.globalProperties.$t = (key) => key
	app.mount(root)
	await nextTick()

	const items = all(root, (n) => n.type === "img" && String(n.props.class).includes("fridgeSelectable") && n.props.onClick)
	expect(items).toHaveLength(3)
	const clicked = []
	for (const index of [1, 0]) {
		clicked.push(items[index].props.alt)
		items[index].props.onClick()
	}
	await nextTick()

	let posted = null
	globalThis.fetch = async (_url, options) => {
		posted = JSON.parse(options.body)
		return { ok: true, json: async () => ({ latestUpdate: 101 }) }
	}
	const save = all(root, (n) => n.type === "button" && String(n.text).includes("prePhase.saveFridgeTurn"))[0]
	await save.props.onClick()
	await nextTick()

	expect(posted.action).toBe("preTurn")
	const moveData = funcs.decompressData(posted.data)
	expect(moveData[1]).toEqual([-2, ...clicked])
	app.unmount()
})

it("a -2 preset keeps exactly the listed items and bins the rest", () => {
	store.gameflow.phase = rf.PHASE_CLEAN_UP
	personal.pov = -9
	const rows = [["P0", [5, 6, 7, 8, 9], 1, [[[-9], []], [-2, rf.LEMONADE, rf.BEER]]]]
	IO.processSimulMoveData(funcs.compressData(rows))
	expect(store.players[0].resources).toEqual([rf.LEMONADE, rf.BEER])
})

it("an unprefixed list is still read as items to bin (interactive cleanup format)", () => {
	store.gameflow.phase = rf.PHASE_CLEAN_UP
	personal.pov = -9
	const rows = [["P0", [5, 6, 7, 8, 9], 1, [[[-9], []], [rf.LEMONADE, rf.BEER]]]]
	IO.processSimulMoveData(funcs.compressData(rows))
	expect(store.players[0].resources).toEqual([rf.PIZZA])
})
