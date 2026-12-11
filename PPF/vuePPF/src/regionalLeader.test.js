import { test } from "node:test";
import assert from "node:assert/strict";
import { regionalLeader } from "./regionalLeader.js";

test("the halo follows local units and uses the game's military and rupee tie-breakers", () => {
	const players = [
		{ loyalty: "russia", militaryStars: 2, rupees: 1 },
		{ loyalty: "russia", militaryStars: 1, rupees: 5 },
	];
	const empty = { tribes: [0, 0], armies: [0, 0, 0] };
	const twoRussianArmies = { ...empty, armies: [0, 2, 0] };

	assert.equal(regionalLeader(empty, players), null);
	assert.equal(regionalLeader(twoRussianArmies, players), null);
	assert.equal(regionalLeader({ ...twoRussianArmies, tribes: [0, 1] }, players), 1);
	const twoTribes = { ...twoRussianArmies, tribes: [1, 1] };
	assert.equal(regionalLeader(twoTribes, [players[0], { ...players[1], militaryStars: 2 }]), 1);
	assert.equal(regionalLeader(twoTribes, [players[0], { ...players[0] }]), null);
});
