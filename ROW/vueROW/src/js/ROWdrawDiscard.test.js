import { describe, expect, it } from "vitest";
import {
	ActionStack,
	ActionType,
	Edition,
	Game,
	JavaRandom,
	PossibleAction,
	Worker,
	defaultOptions,
	playerBuildingAction,
} from "./ROWindex";

function players(n) {
	const colors = ["RED", "BLUE", "YELLOW", "GREEN"];
	return Array.from({ length: n }, (_, i) => ({ name: `Player ${i + 1}`, color: colors[i], type: "HUMAN" }));
}

function freshGame(seed = 1) {
	return Game.start(players(2), defaultOptions(Edition.FIRST, { buildings: "BEGINNER" }), new JavaRandom(seed));
}

function arm(game, type) {
	game.state.actionStack = ActionStack.initial([PossibleAction.mandatory(type)]);
}

describe("draw up to then discard", () => {
	it("building 4b offers the cowboy-limited draw", () => {
		expect(playerBuildingAction("4b", Edition.FIRST, 5).canPerform(ActionType.DRAW_UP_TO_COWBOYS)).toBe(true);
		expect(playerBuildingAction("4b", Edition.FIRST, 0).canPerform(ActionType.DRAW_UP_TO_COWBOYS)).toBe(false);
	});

	it("draws one at a time, then closes draws once discarding starts", () => {
		const game = freshGame(2);
		const player = game.currentPlayer;
		arm(game, ActionType.DRAW_2_CARDS);

		game.perform(player, { type: ActionType.DRAW_2_CARDS, upTo: true }, new JavaRandom(3));
		expect(game.getDrawDiscardState()).toEqual({ drawsLeft: 2, discardsNeeded: 0 });
		expect(game.possibleActions().has(ActionType.DRAW_UP_TO_CARD)).toBe(true);
		expect(game.possibleActions().has(ActionType.DISCARD_CARD)).toBe(false);

		game.perform(player, { type: ActionType.DRAW_UP_TO_CARD }, new JavaRandom(4));
		expect(game.getDrawDiscardState()).toEqual({ drawsLeft: 1, discardsNeeded: 1 });
		expect(game.possibleActions().has(ActionType.DISCARD_CARD)).toBe(true);

		const dismissed = game.currentPlayerState().hand[0];
		game.perform(player, { type: ActionType.DISCARD_CARD, card: dismissed }, new JavaRandom(5));
		expect(game.getDrawDiscardState()).toBe(null);
		expect(game.possibleActions().has(ActionType.DRAW_UP_TO_CARD)).toBe(false);
		expect(game.possibleActions().has(ActionType.DISCARD_CARD)).toBe(false);
	});

	it("drawing the maximum leaves only the owed discards", () => {
		const game = freshGame(6);
		const player = game.currentPlayer;
		arm(game, ActionType.DRAW_2_CARDS);

		game.perform(player, { type: ActionType.DRAW_2_CARDS, upTo: true }, new JavaRandom(7));
		game.perform(player, { type: ActionType.DRAW_UP_TO_CARD }, new JavaRandom(8));
		game.perform(player, { type: ActionType.DRAW_UP_TO_CARD }, new JavaRandom(9));
		expect(game.getDrawDiscardState()).toEqual({ drawsLeft: 0, discardsNeeded: 2 });
		expect(game.possibleActions().has(ActionType.DRAW_UP_TO_CARD)).toBe(false);
		expect(game.possibleActions().has(ActionType.DISCARD_CARD)).toBe(true);

		game.perform(player, { type: ActionType.DISCARD_CARD, card: game.currentPlayerState().hand[0] }, new JavaRandom(10));
		game.perform(player, { type: ActionType.DISCARD_CARD, card: game.currentPlayerState().hand[0] }, new JavaRandom(11));
		expect(game.getDrawDiscardState()).toBe(null);
	});

	it("uses the cowboy count as the limit for building 4b", () => {
		const game = freshGame(12);
		const player = game.currentPlayer;
		game.currentPlayerState().workers[Worker.COWBOY] = 5;
		arm(game, ActionType.DRAW_UP_TO_COWBOYS);

		game.perform(player, { type: ActionType.DRAW_UP_TO_COWBOYS }, new JavaRandom(13));
		expect(game.getDrawDiscardState()).toEqual({ drawsLeft: 5, discardsNeeded: 0 });
	});

	it("cannot draw after the first discard", () => {
		const game = freshGame(14);
		const player = game.currentPlayer;
		arm(game, ActionType.DRAW_2_CARDS);
		game.perform(player, { type: ActionType.DRAW_2_CARDS, upTo: true }, new JavaRandom(15));
		game.perform(player, { type: ActionType.DRAW_UP_TO_CARD }, new JavaRandom(16));
		game.perform(player, { type: ActionType.DISCARD_CARD, card: game.currentPlayerState().hand[0] }, new JavaRandom(17));
		expect(() => game.perform(player, { type: ActionType.DRAW_UP_TO_CARD }, new JavaRandom(18))).toThrow();
	});

	it("keeps the legacy fixed draw when upTo is not set (replays)", () => {
		const game = freshGame(19);
		const player = game.currentPlayer;
		arm(game, ActionType.DRAW_2_CARDS);
		const before = game.currentPlayerState().hand.length;
		game.perform(player, { type: ActionType.DRAW_2_CARDS }, new JavaRandom(20));
		expect(game.currentPlayerState().hand.length).toBe(before + 2);
		expect(game.getDrawDiscardState()).toBe(null);
	});

	it("uses the new flow from a single auxiliary action", () => {
		const game = freshGame(21);
		const player = game.currentPlayer;
		arm(game, ActionType.SINGLE_AUXILIARY_ACTION);
		game.perform(player, { type: ActionType.SINGLE_AUXILIARY_ACTION }, new JavaRandom(22));
		expect(game.possibleActions().has(ActionType.DRAW_CARD)).toBe(true);

		game.perform(player, { type: ActionType.DRAW_CARD, upTo: true }, new JavaRandom(23));
		expect(game.getDrawDiscardState()).toEqual({ drawsLeft: 1, discardsNeeded: 0 });
		game.perform(player, { type: ActionType.DRAW_UP_TO_CARD }, new JavaRandom(24));
		expect(game.getDrawDiscardState()).toEqual({ drawsLeft: 0, discardsNeeded: 1 });
	});

	it("uses the new flow from an exchange token", () => {
		const game = Game.start(players(2), defaultOptions(Edition.SECOND, { buildings: "BEGINNER" }), new JavaRandom(25));
		const player = game.currentPlayer;
		game.currentPlayerState().exchangeTokens = 1;
		game.perform(player, { type: ActionType.USE_EXCHANGE_TOKEN, upTo: true }, new JavaRandom(26));
		expect(game.getDrawDiscardState()).toEqual({ drawsLeft: 2, discardsNeeded: 0 });
		expect(game.possibleActions().has(ActionType.DRAW_UP_TO_CARD)).toBe(true);

		game.perform(player, { type: ActionType.DRAW_UP_TO_CARD }, new JavaRandom(27));
		expect(game.getDrawDiscardState()).toEqual({ drawsLeft: 1, discardsNeeded: 1 });
	});

	it("keeps the fixed draw choice for exchange-token replay rows", () => {
		const game = Game.start(players(2), defaultOptions(Edition.SECOND, { buildings: "BEGINNER" }), new JavaRandom(28));
		const player = game.currentPlayer;
		game.currentPlayerState().exchangeTokens = 1;
		game.perform(player, { type: ActionType.USE_EXCHANGE_TOKEN }, new JavaRandom(29));
		expect(game.possibleActions().has(ActionType.DRAW_CARD)).toBe(true);
		expect(game.possibleActions().has(ActionType.DRAW_2_CARDS)).toBe(true);
	});
});
