import { test } from "node:test";
import assert from "node:assert/strict";
import { regionalLeader, tieReason } from "./regionalLeader.js";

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

test("a ruler of a tied region says which tie-breaker decided it", () => {
	const players = [{ loyalty: "russia", militaryStars: 2, rupees: 1 }, { loyalty: "britain", militaryStars: 1, rupees: 5 }];
	const at = (...tribes) => ({ tribes, armies: [0, 0, 0] });
	assert.equal(tieReason(at(1, 1), players), "tie, more military stars");
	assert.equal(tieReason(at(1, 1), [{ ...players[0], militaryStars: 1 }, players[1]]), "tie, more rupees");
	assert.equal(tieReason(at(2, 1), players), "");
	assert.equal(tieReason(at(1, 1), [players[0], { ...players[0] }]), "");
	assert.equal(tieReason(at(0, 0), players), "");
});
