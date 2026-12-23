import { defineStore } from "pinia";
import { ref } from "vue";

export const usePersonalStore = defineStore("personal", () => {
	const name = ref("");
	const pov = ref(-99);
	const trainingGame = ref(false);
	const isAdmin = ref(false);
	const preferredColour = ref(-1);
	const gameCreationTimestamp = ref(0);
	const yourTurnAudioType = ref(0);
	const kickoutFlexiData = ref([]);
	const votedToExclude = ref(false);
	const votedToDelete = ref(false);

	return {
		name,
		pov,
		trainingGame,
		isAdmin,
		preferredColour,
		gameCreationTimestamp,
		yourTurnAudioType,
		kickoutFlexiData,
		votedToExclude,
		votedToDelete,
	};
});
