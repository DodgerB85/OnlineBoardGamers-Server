import assert from "node:assert/strict";
import test from "node:test";
import { optionTarget } from "./labels.js";

test("options map to the board or card element the player clicks", () => {
	const cases = [
		[{ fitShip: { owner: 1, zone: 2 } }, "zone:2"],
		[{ leaseShip: 1 }, "zone:1"],
		[{ buyAlly: 4 }, "ally:4"],
		[{ useVoter: ["for", { ent: { workshop: 2 } }] }, "ent:workshop:2"],
		[{ useVoter: ["against", { ent: { prestige: 22 } }] }, "london:22"],
		[{ return: { ent: { shipyard: 3 } } }, "ent:shipyard:3"],
		[{ return: { prize: 1 } }, "prize:1"],
		[{ return: "share" }, null],
		[{ hire: { from: { owner: 0, from: { office: { president: 1 } } } } }, "office:5"],
		[{ hire: { from: { owner: 0, from: { writer: 2 } } } }, "office:6"],
		[{ hire: { from: { owner: 0, from: { officer: 1 } } } }, "army:1"],
		[{ hire: { from: { owner: 0, from: "training" } } }, null],
		[{ move: { piece: { writer: 0 }, from: 0, to: 2 } }, "office:6"],
		[{ move: { piece: "companyShip", from: 0, to: 2 } }, "zone:2"],
		[{ move: { piece: "regiment", from: 0, to: 1 } }, "army:1"],
		[{ exhaust: { officer: 2 } }, "seat:2"],
		[{ exhaust: "regiment" }, null],
		[{ merge: { with: 3 } }, "firm:3"],
		[{ takeover: { manager: 1 } }, "firm:1"],
		[{ place: { owner: 1, order: 7 } }, "order:7"],
	];
	for (const [option, key] of cases) assert.equal(optionTarget(option), key, JSON.stringify(option));
});
