import { defineStore } from "pinia";
import { ref } from "vue";

export const usePersonalStore = defineStore("personal", () => {
	const name = ref("");
	const pov = ref(-99);
	const gameID = ref(0);
	const trainingGame = ref(false);
	const learningGame = ref(false);
	const experiencedGame = ref(false);
	const chatNotification = ref(false);
	const isAdmin = ref(false);
	const preferredColour = ref(-1);
	const gameCreationTimestamp = ref(0);
	const selectedSeat = ref(0);
	const yourTurnAudioType = ref(0);
	const boardZoom = ref(1);
	const votedToExclude = ref(false);
	const votedToDelete = ref(false);

	return {
		name,
		pov,
		gameID,
		trainingGame,
		learningGame,
		experiencedGame,
		chatNotification,
		isAdmin,
		preferredColour,
		gameCreationTimestamp,
		selectedSeat,
		yourTurnAudioType,
		boardZoom,
		votedToExclude,
		votedToDelete,
	};
});
