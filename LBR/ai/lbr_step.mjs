// Validate a browser AI proposal against the saved position.
import { createInitialState, currentActor, phaseOf } from "../vueLBR/src/js/LBRrules.js";
import { applyAiAction } from "../vueLBR/src/js/LBRaiActions.js";

function saveFields(state, playerNames) {
	const standings = state.standings || { winners: [], rows: [] };
	const finished = !!state.gameOver;
	const actor = currentActor(state);
	return {
		stateJson: JSON.stringify(state),
		turn: state.turnNumber,
		phase: phaseOf(state),
		status: finished ? "FINISHED" : "ACTIVE",
		nextPlayer: finished ? [] : [playerNames[actor]],
		nextPlayerSeats: finished ? [] : [actor],
		winner: finished ? standings.winners.map((s) => playerNames[s]) : [],
		winnerSeats: finished ? standings.winners : [],
		finalPositions: finished ? standings.rows.map((row) => row.seat) : [],
	};
}

let input = "";
for await (const chunk of process.stdin) input += chunk;
try {
	const request = JSON.parse(input);
	const playerNames = request.playerNames || [];

	// An AI-only game is dealt when its browser requests the opening position.
	if (request.mode === "init") {
		const initial = createInitialState(request.numSeats, Math.random, {
			map: request.map,
			finishRound: request.finishRound,
		});
		process.stdout.write(JSON.stringify(saveFields(initial, playerNames)));
	} else {
		const { state, seat } = request;
		const result = applyAiAction(state, seat, request.action);
		process.stdout.write(JSON.stringify(result.error ? { error: result.error } : saveFields(result.state, playerNames)));
	}
} catch (error) {
	process.exitCode = 1;
	process.stdout.write(JSON.stringify({ error: String(error && error.message ? error.message : error) }));
}
