// LBR rules facade over the shared Rust engine (compiled to WebAssembly).
//
// The engine is the same crate Django uses to apply every submitted move.
// The browser calls it for legal highlighting, local previews and AI
// validation; a rejected action never changes the state.
import { decodeHistory, encodeHistory } from "./LBRhistory.js";

let engine = null;

export let RULES_VERSION = 3;

function nodeAsset(...parts) {
	return new URL(parts.join("/"), import.meta.url).href;
}

export async function initEngine(config = {}) {
	if (engine) return engine;
	const isNode = typeof process !== "undefined" && !!process.versions?.node;
	let module;
	if (isNode) {
		const glue = config.glue || nodeAsset("..", "..", "..", "static", "LBR", "engine", "lbr_rules.mjs");
		module = await import(/* @vite-ignore */ glue);
		if (config.wasm) {
			await module.default({ module_or_path: config.wasm });
		} else {
			const { readFileSync } = await import(/* @vite-ignore */ "node:fs");
			const wasmPath = nodeAsset("..", "..", "..", "static", "LBR", "engine", "lbr_rules_bg.wasm");
			await module.default({ module_or_path: readFileSync(new URL(wasmPath)) });
		}
	} else {
		if (!config.glue || !config.wasm) throw new Error("The LBR rules engine was not configured.");
		module = await import(/* @vite-ignore */ config.glue);
		await module.default({ module_or_path: config.wasm });
	}
	engine = module;
	RULES_VERSION = module.rulesVersion();
	return module;
}

function native() {
	if (!engine) throw new Error("The LBR rules engine is not ready.");
	return engine;
}

function parse(raw) {
	const value = JSON.parse(raw);
	if (value && value.error) throw new Error(value.error);
	return value;
}

export function cloneState(state) {
	return JSON.parse(JSON.stringify(state));
}

export function createInitialState(numSeats, rng = Math.random, options = {}) {
	const seed = typeof rng === "function" ? Number(options.seed) || 1 : Number(rng) || 1;
	const hands = options.hands ? JSON.stringify(options.hands) : "";
	const state = parse(
		native().newGame(
			numSeats,
			options.map || "default",
			!!options.finishRound,
			seed,
			hands,
		),
	);
	state.history = encodeHistory(state.history);
	return state;
}

export function currentActor(state) {
	return state.pending ? state.pending.seat : state.activeSeat;
}

export function applyAction(state, seat, action) {
	const engineState = { ...state, history: decodeHistory(state.history || []) };
	const result = JSON.parse(
		native().applyActions(JSON.stringify(engineState), seat, JSON.stringify([action])),
	);
	if (result.error) return { error: result.error };
	result.state.history = encodeHistory(result.state.history);
	return { state: result.state };
}

function check(state, seat, kind, colour, pos) {
	return native().check(JSON.stringify(state), seat, kind, colour || "", pos) || null;
}

export function canPlaceTile(state, seat, colour, pos) {
	return check(state, seat, "tile", colour, pos);
}

export function canPlaceLeader(state, seat, colour, pos) {
	return check(state, seat, "leader", colour, pos);
}

export function canPlaceCatastrophe(state, seat, pos) {
	return check(state, seat, "catastrophe", "", pos);
}

export function legalCells(state, seat, mode, colour) {
	return JSON.parse(native().legalCells(JSON.stringify(state), seat, mode, colour || ""));
}

export function conflictStanding(state, pending) {
	if (!pending) return null;
	return parse(native().conflictStanding(JSON.stringify(state), JSON.stringify(pending)));
}

export function computeStandings(state) {
	return parse(native().standings(JSON.stringify(state)));
}

export function scoresAfterTreasures(player) {
	const scores = { ...player.score };
	for (let i = 0; i < player.treasures; i++) {
		// Same tie order as the Rust engine: Green, Black, Red, Blue.
		let lowest = "B";
		if (scores.G <= scores.R && scores.G <= scores.B && scores.G <= scores.K) lowest = "G";
		else if (scores.K <= scores.R && scores.K <= scores.B && scores.K <= scores.G) lowest = "K";
		else if (scores.R <= scores.B && scores.R <= scores.G && scores.R <= scores.K) lowest = "R";
		scores[lowest] += 1;
	}
	return scores;
}

export function playerScore(player) {
	const scores = scoresAfterTreasures(player);
	return Math.min(scores.R, scores.B, scores.G, scores.K);
}
