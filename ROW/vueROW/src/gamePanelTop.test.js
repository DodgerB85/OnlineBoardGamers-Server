import { describe, expect, it } from "vitest"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import vm from "node:vm"

const source = readFileSync(fileURLToPath(new URL("../../../Lobby/static/Lobby/common/gamePanelTop.js", import.meta.url)), "utf8")

function load(header) {
	const values = new Map()
	const listeners = {}
	let frame = null
	vm.runInNewContext(source, {
		document: {
			documentElement: {
				style: {
					setProperty: (name, value) => values.set(name, value),
					removeProperty: (name) => values.delete(name),
				},
			},
			getElementById: (id) => (id === "top" ? header : null),
			addEventListener: (type, handler) => {
				listeners[`document:${type}`] = handler
			},
		},
		window: {
			addEventListener: (type, handler) => {
				listeners[`window:${type}`] = handler
			},
		},
		MutationObserver: class {
			observe() {}
		},
		requestAnimationFrame: (handler) => {
			frame = handler
			return 1
		},
		setTimeout: () => 0,
	})
	const flush = () => {
		const handler = frame
		frame = null
		handler?.()
	}
	flush()
	return { values, listeners, flush }
}

describe("shared game panel top", () => {
	it("tracks the visible header bottom and clamps it to the viewport", () => {
		let bottom = 120
		const header = { getBoundingClientRect: () => ({ height: 120, bottom }) }
		const { values, listeners, flush } = load(header)

		expect(values.get("--game-panel-top")).toBe("120px")

		bottom = 74.5
		listeners["window:scroll"]()
		flush()
		expect(values.get("--game-panel-top")).toBe("74.5px")

		bottom = -20
		listeners["window:scroll"]()
		flush()
		expect(values.get("--game-panel-top")).toBe("0px")

		bottom = 150
		listeners["window:resize"]()
		flush()
		expect(values.get("--game-panel-top")).toBe("120px")
	})

	it("leaves each game's CSS fallback in place until #top exists", () => {
		const { values } = load(null)
		expect(values.has("--game-panel-top")).toBe(false)
	})
})
