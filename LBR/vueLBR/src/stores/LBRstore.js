import { defineStore } from "pinia";
import { reactive, ref } from "vue";

export const useModelStore = defineStore("model", () => {
	const game = ref(null);
	const gameID = ref(0);
	const gameName = ref("");
	// Chosen on the create page and carried in startingOptions; the first client
	// deals the opening position on this board.
	const mapName = ref("default");
	const finishRound = ref(false);
	const playerNames = ref([]);
	const displayNames = ref({});
	const currentPlayers = ref([]);
	const missingPlayers = ref([]);
	const aiSeats = ref([]);
	const canPlayAi = ref(false);
	const latestUpdate = ref(0);
	const finishedGame = ref(false);
	const chatData = ref("");
	const chatMessages = ref([]);
	const notes = ref("");
	const secondsToNextKickout = ref(0);
	const kickoutRequired = ref(0);
	const kickoutVotesData = ref({});
	const kickoutVoteThreshold = ref(0);
	const chatNotification = ref(false);
	const connection = ref("online");
	// Replay holds the live position aside and shows rebuilt positions in game.
	const replayIndex = ref(-1);
	const replayPoints = ref([]);
	const liveGame = ref(null);
	// Local edit history for the current turn: the state before each saved action
	// and the state at the turn's start. Both are cleared by any imported position.
	const undoStack = ref([]);
	const turnStart = ref(null);
	// Local actions applied since the last server commit, sent together.
	const pendingActions = ref([]);
	const statsExcludeVotesData = ref({});
	const deleteVotesData = ref({});
	const gameMessages = reactive({ errorText: "", successText: "" });
	const viewSettings = reactive({
		showHistory: false,
		showChat: false,
		showNotes: false,
		showBug: false,
		showRewindPanel: false,
		showResignPanel: false,
		showReplayPanel: false,
		mode: "idle",
		selectedColour: null,
		showGameOver: true,
		saving: false,
		boardZoom: 1,
		historyHover: null,
	});
	const selectedSwap = reactive({ R: {}, B: {}, G: {}, K: {} });

	return {
		game,
		gameID,
		gameName,
		mapName,
		finishRound,
		playerNames,
		displayNames,
		currentPlayers,
		missingPlayers,
		aiSeats,
		canPlayAi,
		latestUpdate,
		finishedGame,
		chatData,
		chatMessages,
		notes,
		secondsToNextKickout,
		kickoutRequired,
		kickoutVotesData,
		kickoutVoteThreshold,
		chatNotification,
		connection,
		replayIndex,
		replayPoints,
		liveGame,
		undoStack,
		turnStart,
		pendingActions,
		statsExcludeVotesData,
		deleteVotesData,
		gameMessages,
		viewSettings,
		selectedSwap,
	};
});
