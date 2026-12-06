import { expect, it } from "vitest";
import { ActionType, Edition, Game, JavaRandom, defaultOptions } from "./ROWindex";

function biddingGame() {
	const players = [
		{ name: "One", color: "RED", type: "HUMAN" },
		{ name: "Two", color: "BLUE", type: "HUMAN" },
	];
	return Game.start(players, { ...defaultOptions(Edition.FIRST), playerOrder: "BIDDING" }, new JavaRandom(1));
}

it("lets the second player bid once the first player ends their bidding turn", () => {
	const game = biddingGame();
	const rng = new JavaRandom(2);

	game.perform("One", { type: ActionType.PLACE_BID, position: 0, points: 1 }, rng);
	// A bid is the player's whole turn; the next player only bids after End Turn.
	expect(game.possibleActions().has(ActionType.PLACE_BID)).toBe(false);
	game.endTurn("One", rng);

	expect(game.currentPlayer).toBe("Two");
	expect(game.possibleActions().has(ActionType.PLACE_BID)).toBe(true);
	game.perform("Two", { type: ActionType.PLACE_BID, position: 1, points: 0 }, rng);
	game.endTurn("Two", rng);

	expect(game.state.status).toBe("STARTED");
	expect(game.playerState("Two").bid).toEqual({ position: 1, points: 0 });
});
