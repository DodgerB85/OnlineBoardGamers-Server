import assert from "node:assert/strict";
import test from "node:test";
import { createPinia, setActivePinia } from "pinia";

import { useModelStore } from "../stores/LBRstore.js";
import { usePersonalStore } from "../stores/LBRpersonal.js";
import { actionPanelTitle, historyName, isAiSeat, isMissing, isSoloAiGame, kickoutFlexiSeconds, kickoutVoteState, markForSeat, seatColour, seatName } from "./LBRmodel.js";
import { KICKOUT_SOLO_DELAY_MS, SEAT_COLOURS } from "./LBRreference.js";
import { legalCells } from "./LBRcontroller.js";

test("history names real AI seats as bots but keeps a departed human's name", () => {
	setActivePinia(createPinia());
	const store = useModelStore();
	store.playerNames = ["LBRAI2", "alice", "bob"];
	store.aiSeats = [0];
	store.missingPlayers = ["bob"];
	store.displayNames = { alice: "Alice" };

	assert.equal(historyName(0), "LBR AI 2");
	assert.equal(historyName(1), "Alice");
	assert.equal(historyName(2), "bob (L)");
	assert.equal(seatName(0), "LBR AI 2");
	assert.equal(seatName(1), "Alice");
	assert.equal(seatName(2), "LBR Bot");
	assert.equal(isAiSeat(0), true);
	assert.equal(isAiSeat(2), false);
	assert.equal(isMissing(2), true);
	assert.equal(markForSeat(0), "Eye of Horus");
	assert.equal(markForSeat(1), "Winged Sun Disc");
});

test("kickout votes require a majority or a two-day-old own vote", () => {
	const now = 2_000_000_000_000;
	const target = "bob";
	const fresh = kickoutVoteState({}, "alice", target, 3, now);
	assert.equal(fresh.canKickoutNow, false);
	assert.equal(fresh.isLastVote, false);
	assert.equal(fresh.myVote, null);

	const youngVote = kickoutVoteState({ alice: [target, now - KICKOUT_SOLO_DELAY_MS + 1000] }, "alice", target, 3, now);
	assert.equal(youngVote.canKickoutNow, false);
	assert.equal(youngVote.soloSeconds, 1);

	const oldVote = kickoutVoteState({ alice: [target, now - KICKOUT_SOLO_DELAY_MS] }, "alice", target, 3, now);
	assert.equal(oldVote.canKickoutNow, true);

	const twoPlayer = kickoutVoteState({}, "alice", target, 1, now);
	assert.equal(twoPlayer.canKickoutNow, true);

	const lastVote = kickoutVoteState({ carol: [target, now] }, "alice", target, 2, now);
	assert.equal(lastVote.isLastVote, true);
});

test("a colour preference swaps only the viewer's seat colour", () => {
	setActivePinia(createPinia());
	const personal = usePersonalStore();
	personal.pov = 0;
	personal.preferredColour = 2;
	assert.equal(seatColour(0), SEAT_COLOURS[2]);
	assert.equal(seatColour(2), SEAT_COLOURS[0]);
	assert.equal(seatColour(1), SEAT_COLOURS[1]);
	personal.preferredColour = -1;
	assert.equal(seatColour(0), SEAT_COLOURS[0]);
	personal.pov = -9;
	personal.preferredColour = 2;
	assert.equal(seatColour(0), SEAT_COLOURS[0]);
});

test("the flexi countdown starts from the 24h bank minus used and overtime", () => {
	assert.equal(kickoutFlexiSeconds(0, -60), 86400 - 60);
	assert.equal(kickoutFlexiSeconds(3600, -60), 86400 - 3660);
	assert.equal(kickoutFlexiSeconds(90000, -60), 0);
});

test("pending decisions expose their board targets", () => {
	setActivePinia(createPinia());
	const store = useModelStore();
	store.game = {
		pending: { kind: "warOrder" },
		war: { conflicts: [{ attacker: 0, defender: 1, colour: "R" }] },
		players: [{ leaders: { R: 5 } }, { leaders: { R: 9 } }],
	};
	assert.deepEqual([...legalCells()], [5, 9]);

	store.game = { pending: { kind: "monument", offers: [{ at: 3, types: ["RG"] }, { at: 4, types: ["KB"] }] } };
	assert.deepEqual([...legalCells()], [3, 4]);
});

test("a solo AI game is one human seat with AI seats filling the rest", () => {
	setActivePinia(createPinia());
	const store = useModelStore();
	const personal = usePersonalStore();
	personal.pov = 0;
	store.game = { numSeats: 3 };
	store.aiSeats = [1, 2];
	assert.equal(isSoloAiGame(), true);
	store.aiSeats = [1];
	assert.equal(isSoloAiGame(), false, "another human seat means it is not solo AI");
	store.aiSeats = [1, 2];
	personal.pov = -1;
	assert.equal(isSoloAiGame(), false, "a spectator is not playing a solo AI game");
});

test("the status banner title matches the action panel", () => {
	setActivePinia(createPinia());
	const store = useModelStore();
	const personal = usePersonalStore();
	personal.pov = 0;
	store.playerNames = ["Ann", "Bob"];
	store.game = { activeSeat: 0, pending: null, numSeats: 2, actionsUsed: 0, history: [] };
	assert.equal(actionPanelTitle(), "Choose a tile or leader in your hand, or place a catastrophe.");
	store.game = { activeSeat: 1, pending: null, numSeats: 2, actionsUsed: 0, history: [] };
	assert.equal(actionPanelTitle(), "");
	store.game = { activeSeat: 1, pending: { kind: "treasure", seat: 1, keepOptions: [1] }, numSeats: 2, actionsUsed: 0, history: [] };
	assert.equal(actionPanelTitle(), "Waiting for Bob to keep a treasure.");
});
