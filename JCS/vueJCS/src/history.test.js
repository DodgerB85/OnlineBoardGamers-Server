import assert from "node:assert/strict";
import test from "node:test";
import { buildHistoryRows, groupHistory, historySeatLabel, historyTimestamp } from "./history.js";
import { finalScores } from "./finalScores.js";

const names = ["Ann", "Bob", "Cy"];
const who = (seat) => names[seat];

test("history rows add a Welcome card and short dd/mm hh:mm timestamps", () => {
	const time = Math.floor(new Date(2026, 11, 29, 14, 5).getTime() / 1000);
	const rows = buildHistoryRows({
		events: [
			{ kind: "start", step: 0, time },
			{ kind: "tax", seat: 0, step: 1, time, choice: "done" },
		],
		playerNames: names, gameName: "Test Game", newestFirst: false, locale: "en-GB",
	});
	assert.equal(rows[0].welcome, true);
	assert.equal(rows[0].title, "Welcome to Test Game");
	assert.deepEqual(rows[0].players.map((p) => p.name), names);
	assert.equal(rows.length, 2);
	assert.equal(historyTimestamp(time), "29/12 14:05");
	const row = rows[1];
	assert.equal(row.player, "Ann");
	assert.equal(row.time, "29/12 14:05");
	assert.match(row.fullTime, /2026/);
	assert.equal(row.title, `${row.label} · ${row.fullTime}`);
	assert.equal(row.aria, `Ann · ${row.label} · ${row.fullTime}`);
});

test("history ordering reverses every card and finished games get final scores", () => {
	const view = {
		over: true, winner: 0,
		players: [{ vp: 10 }, { vp: 6 }, { vp: 4 }],
		score_log: [[0, "play", 4], [1, "play", 2], [2, "play", 1]],
	};
	const events = [
		{ kind: "start", step: 0 },
		{ kind: "resign", seat: 2, step: 1, time: 100 },
	];
	const chronological = buildHistoryRows({ events, view, playerNames: names, missing: ["Cy"], newestFirst: false });
	assert.deepEqual(chronological.map((row) => row.key), ["welcome", "step-1", "final-scores"]);
	assert.equal(chronological[1].boundary, true);
	assert.equal(chronological[1].player, "Cy (L)");
	const final = chronological[2];
	assert.equal(final.final, true);
	assert.deepEqual(final.scores.map((score) => [score.seat, score.name, score.points, score.place, score.left]), [
		[0, "Ann", 10, 1, false],
		[1, "Bob", 6, 2, false],
		[2, "Cy (L)", 4, 3, true],
	]);
	const newest = buildHistoryRows({ events, view, playerNames: names, missing: ["Cy"], newestFirst: true });
	assert.deepEqual(newest.map((row) => row.key), ["final-scores", "step-1", "welcome"]);
});

test("history helpers survive missing views and system rows", () => {
	const rows = buildHistoryRows({
		events: [
			{ kind: "rewind", seat: 255, step: 1, time: 100 },
			{ kind: "kickout", seat: 1, step: 2, time: 110 },
		],
		playerNames: names, newestFirst: false,
	});
	assert.equal(rows[1].player, "admin");
	assert.equal(rows[1].label, "An admin rewound the game");
	assert.equal(rows[2].player, "Bob (L)");
	assert.equal(rows[2].boundary, true);
	assert.equal(rows.some((row) => row.final), false);
});

test("solo history names the Crown and includes solo failure lines in final scores", () => {
	assert.equal(historySeatLabel(1, ["Ann"], new Set(), 1), "The Crown");
	const view = {
		over: true, winner: 1, crown: 1, config: { players: 1 },
		players: [{ vp: 3 }, { vp: 10 }],
		score_log: [[0, "play", 5], [0, "soloFailure", -2], [1, "play", 10]],
	};
	const rows = buildHistoryRows({
		events: [{ kind: "start", step: 0 }],
		view, playerNames: ["Ann"], newestFirst: false,
	});
	assert.deepEqual(rows[0].players.map((player) => player.name), ["Ann", "The Crown"]);
	const final = rows.find((row) => row.final);
	assert.deepEqual(final.scores.map((score) => [score.seat, score.name, score.points, score.place]), [
		[1, "The Crown", 10, 1],
		[0, "Ann", 3, 2],
	]);
	const scores = finalScores(view, { playerName: (seat) => (seat === 1 ? "The Crown" : "Ann") });
	assert.deepEqual(scores.find((score) => score.seat === 0).lines, [
		{ kind: "play", vp: 5 },
		{ kind: "soloFailure", vp: -2 },
	]);
});

test("a departed seat ranks below every remaining player, whatever its score", () => {
	const view = { winner: 0, players: [{ vp: 20 }, { vp: 10 }, { vp: 30 }], score_log: [] };
	assert.deepEqual(finalScores(view, { departed: [2] }).map((score) => [score.seat, score.place]), [[0, 1], [1, 2], [2, 3]]);
});

test("history groups moves by turn and phase, and search keeps the matching ones", () => {
	const move = (step, turn, phase, seat) => ({ kind: "tax", seat, step, choice: "done", turn, phase });
	const rows = buildHistoryRows({
		events: [{ kind: "start", step: 0 }, move(1, 1, "family", 0), move(2, 1, "parliament", 1), move(3, 1, "vote", 0), move(4, 1, "parliament", 1),
			move(5, 2, "family", 2), { kind: "rewind", seat: 255, step: 6 }, move(7, 1, "parliament", 1)],
		playerNames: names, newestFirst: false,
	});
	const groups = groupHistory(rows);
	assert.equal(groups[0].row.welcome, true);
	assert.deepEqual(groups.slice(1).map((g) => [g.turn, g.step, g.phases.map((p) => [p.phase, p.rows.map((r) => r.step)])]), [
		[1, 0, [["family", [1]], ["parliament", [2, 3, 4]]]],
		[2, 4, [["family", [5, 6]]]],
		[1, 6, [["parliament", [7]]]],
	]);
	assert.deepEqual(groupHistory(rows, "bob done").map((g) => [g.turn, g.step, g.phases.flatMap((p) => p.rows.map((r) => r.step))]), [[1, 0, [2, 4]], [1, 6, [7]]]);
	assert.deepEqual(groupHistory(rows, "nothing like this"), []);
});
