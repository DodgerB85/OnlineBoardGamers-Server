import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

const source = readFileSync(new URL("./main.js", import.meta.url), "utf8").replace(/^import .*;\n/gm, "");

test("the loader waits for map and market images, and reports failures without blocking the game", async () => {
	const pending = [];
	const warnings = [];
	let hasRemovedLoader = false;
	let mountedTarget;
	const document = {
		querySelectorAll: () => [
			{ getAttribute: (name) => name === "href" ? "/board.webp" : null },
			{ getAttribute: (name) => name === "src" ? "/card.webp" : null },
		],
		getElementById: () => ({ remove() { hasRemovedLoader = true; } }),
	};
	class Image {
		decode() {
			return new Promise((resolve, reject) => pending.push({ src: this.src, resolve, reject }));
		}
	}
	vm.runInNewContext(source, {
		createApp: () => ({ mount(target) { mountedTarget = target; } }), App: {}, document, Image,
		console: { warn: (...args) => warnings.push(args) },
	});
	assert.equal(mountedTarget, "#app");
	assert.deepEqual(pending.map(({ src }) => src), ["/board.webp", "/card.webp"]);
	assert.equal(hasRemovedLoader, false);
	pending[0].resolve();
	await new Promise(setImmediate);
	assert.equal(hasRemovedLoader, false);
	pending[1].reject(new Error("Missing card"));
	await new Promise(setImmediate);
	assert.equal(hasRemovedLoader, true);
	assert.equal(warnings.length, 1);
	assert.equal(warnings[0][1], "/card.webp");
});
