import { defineStore } from "pinia";
import { computed, reactive, ref } from "vue";

import { buildComputedHistory } from "../js/LBRview.js";

export const useModelStore = defineStore("model", () => {
	const game = ref(null);
	const gameID = ref(0);
	const gameName = ref("");
	const playerNames = ref([]);
	const displayNames = ref({});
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
	const kickoutVoteThreshold = ref(0);
	const kickoutVotesData = ref({});
	const chatNotification = ref(false);
	const connection = ref("offline");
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
		generatingReplay: false,
		replayAtBottom: false,
		mode: "idle",
		selectedColour: null,
		pendingMonumentAt: null,
		saving: false,
		pauseOnAi: true,
		aiPaused: false,
		aiHighlight: [],
		aiAction: null,
		boardZoom: 1,
		historyHover: null,
		historySelected: null,
	});
	const selectedSwap = reactive({ R: {}, B: {}, G: {}, K: {} });
	const computedHistory = computed(() =>
		game.value
			? buildComputedHistory(game.value.history || [], {
					playerNames: playerNames.value,
					displayNames: displayNames.value,
					missingPlayers: missingPlayers.value,
					numSeats: game.value.numSeats || 1,
				})
			: [],
	);

	return {
		computedHistory,
		game,
		gameID,
		gameName,
		playerNames,
		displayNames,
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
		kickoutVoteThreshold,
		kickoutVotesData,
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
