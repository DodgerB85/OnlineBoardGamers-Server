import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { actionTiles } from "./actionTiles.js";

test("every action printed on a court card has a clickable tile", () => {
	const source = readFileSync(new URL("../../engine/src/cards.rs", import.meta.url), "utf8");
	const actions = ["Assassinate", "Travel", "CounterEspionage", "Bribe", "Commerce", "Gifts", "Tax", "Campaign"];
	const printed = [...source.matchAll(/ name: "[^"]+",[\s\S]*?slots: &\[([\s\S]*?)\]/g)]
		.map(([, slots]) => [...slots.matchAll(/Slot::(\w+)/g)].map(([, name]) => name).filter((name) => actions.includes(name)));
	assert.equal(printed.length, 93 + 60);
	printed.slice(0, 93 + 54).forEach((names, index) => assert.deepEqual( // the last six are Wazirs
		Object.keys(actionTiles({ kind: "regular", number: index + 1 })),
		names.map((name) => name[0].toLowerCase() + name.slice(1)),
		`card ${index + 1}`,
	));
});
