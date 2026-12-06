import { COLOURS, colOf, getMap, rowOf } from "./LBRreference.js";
import { applyAction } from "./LBRrules.js";

const pendingActions = {
	treasure: "treasure",
	warOrder: "warOrder",
	warSupport: "support",
	revoltSupport: "support",
	monument: "monument",
};
const normalActions = ["placeTile", "placeLeader", "withdrawLeader", "catastrophe", "swap", "pass"];

export function applyAiAction(state, seat, action) {
	if (!action || typeof action !== "object" || typeof action.type !== "string") return { error: "badAction" };
	const { type, pos, count, keep, build, tiles } = action;
	if (state.pending ? type !== pendingActions[state.pending.kind] : !normalActions.includes(type)) {
		return { error: "badAction" };
	}
	if (["placeTile", "placeLeader", "catastrophe"].includes(type)) {
		const map = getMap(state.map);
		if (!Number.isInteger(pos) || pos < 0 || rowOf(pos) >= map.height || colOf(pos) >= map.width) {
			return { error: "badCell" };
		}
	}
	if (type === "support" && !Number.isInteger(count)) return { error: "badSupport" };
	if (type === "treasure" && !Number.isInteger(keep)) return { error: "badTreasure" };
	if (type === "monument" && build !== null && (!build || !Number.isInteger(build.at))) return { error: "badMonument" };
	if (type === "swap" && (!tiles || !COLOURS.every((colour) => Number.isInteger(tiles[colour])))) return { error: "badSwap" };
	return applyAction(state, seat, action);
}

export function defaultAiAction(state) {
	const pending = state.pending;
	if (!pending) return { type: "pass" };
	if (pending.kind === "treasure") return { type: "treasure", keep: pending.keepOptions[0] };
	if (pending.kind === "warOrder") return { type: "warOrder", colour: state.war.conflicts[0].colour };
	if (pending.kind === "warSupport" || pending.kind === "revoltSupport") return { type: "support", count: 0 };
	if (pending.kind === "monument") return { type: "monument", build: null };
	return { type: "pass" };
}
