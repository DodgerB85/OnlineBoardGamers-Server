// Exercise the shipped Wasm policy and the same action validation the browser uses.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import init, { LbrPolicy } from "../static/LBR/ai/tne.mjs";
import { applyAiAction, defaultAiAction } from "../vueLBR/src/js/LBRaiActions.js";
import { createInitialState, currentActor } from "../vueLBR/src/js/LBRrules.js";
import { MAPS } from "../vueLBR/src/js/LBRreference.js";

const assets = new URL("../static/LBR/ai/", import.meta.url);
await init({ module_or_path: await readFile(new URL("tne_bg.wasm", assets)) });
const steps = Number(process.argv[2] || 12);
const sims = Number(process.argv[3] || 400);

for (const map of Object.keys(MAPS)) {
	const weights = await readFile(new URL(map === "default" ? "best.bin" : `${map}.bin`, assets));
	const policy = new LbrPolicy(weights);
	let seed = 20261031;
	const random = () => {
		seed = (seed * 1664525 + 1013904223) >>> 0;
		return seed / 4294967296;
	};
	let state = createInitialState(4, random, { map });
	let completed = 0;
	let searched = 0;
	while (completed < steps && !state.gameOver) {
		const seat = currentActor(state);
		const request = JSON.stringify({ state, seat });
		const searchSeed = BigInt(++completed);
		const plan = JSON.parse(policy.plan(request, searchSeed, sims, 0.7));
		let action = plan.action;
		if (plan.deals) {
			searched++;
			const results = plan.deals.map(({ seed: dealSeed, sims: budget }) =>
				policy.search_deal(request, searchSeed, BigInt(dealSeed), budget, 0.7));
			assert.equal(plan.deals.reduce((total, deal) => total + deal.sims, 0), sims);
			action = JSON.parse(policy.combine(request, searchSeed, `[${results.join(",")}]`, plan.perDealSims));
		}
		let next = applyAiAction(state, seat, action);
		if (next.error) next = applyAiAction(state, seat, defaultAiAction(state));
		assert.ok(next.state, `${map}: invalid action ${JSON.stringify(action)}`);
		state = next.state;
	}
	assert.ok(searched > 0, `${map}: expected at least one full search`);
	policy.free();
	console.log(`${map}: ${completed} decisions validated (${searched} searches)`);
}
