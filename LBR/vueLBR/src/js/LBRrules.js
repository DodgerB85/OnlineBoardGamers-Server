// LBR rules facade over the shared Rust engine (compiled to WebAssembly).
//
// The engine is the same crate Django uses to apply every submitted move.
// The browser calls it for legal highlighting, local previews and AI
// validation; a rejected action never changes the state.

let engine = null;

export const VERSION = 2;
export let RULES_VERSION = 2;

export const PHASE_TURN = 0;
export const PHASE_GAME_OVER = 1;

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

export function emptyHand() {
	return { R: 0, B: 0, G: 0, K: 0 };
}

export function handTotal(hand) {
	return hand.R + hand.B + hand.G + hand.K;
}

export function createInitialState(numSeats, rng = Math.random, options = {}) {
	const seed = typeof rng === "function" ? Number(options.seed) || 1 : Number(rng) || 1;
	const hands = options.hands ? JSON.stringify(options.hands) : "";
	return parse(
		native().newGame(
			numSeats,
			options.map || "default",
			!!options.finishRound,
			seed,
			hands,
		),
	);
}

export function currentActor(state) {
	return state.pending ? state.pending.seat : state.activeSeat;
}

export function isMyAction(state, seat) {
	return currentActor(state) === seat;
}

export function phaseOf(state) {
	return state.gameOver ? PHASE_GAME_OVER : PHASE_TURN;
}

export function applyAction(state, seat, action) {
	const result = JSON.parse(
		native().applyActions(JSON.stringify(state), seat, JSON.stringify([action])),
	);
	return result.error ? { error: result.error } : { state: result.state };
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

export function canSwap(state, seat, tiles) {
	if (!isMyAction(state, seat)) return "notYourTurn";
	const hand = state.players[seat].hand;
	let count = 0;
	for (const colour of ["R", "B", "G", "K"]) {
		if (!Number.isInteger(tiles[colour]) || tiles[colour] < 0 || tiles[colour] > hand[colour]) {
			return "notEnoughTiles";
		}
		count += tiles[colour];
	}
	if (count === 0) return "noTiles";
	if ((state.bagCount ?? handTotal(state.bag)) === 0) return "bagEmpty";
	return null;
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
		let lowest = "R";
		for (const colour of ["R", "B", "G", "K"]) {
			if (scores[colour] < scores[lowest]) lowest = colour;
		}
		scores[lowest] += 1;
	}
	return scores;
}

export function playerScore(player) {
	const scores = scoresAfterTreasures(player);
	return Math.min(scores.R, scores.B, scores.G, scores.K);
}
