<script setup>
import { onMounted, onUnmounted, ref, watch } from "vue";
import { t, tf } from "../protocol.js";

const props = defineProps({
	gameId: { type: [Number, String], required: true },
	latestUpdate: { type: [Number, String], required: true },
});
const targets = ref([]);
const message = ref("");
const streakText = ref("");
const receivedNudge = ref("");
const isSending = ref(false);
let refreshTimer;
let requestNumber = 0;

function csrfToken() {
	const fromForm = document.querySelector("[name=csrfmiddlewaretoken]")?.value;
	if (fromForm) return fromForm;
	const cookie = document.cookie.split("; ").find((entry) => entry.startsWith("csrftoken="));
	return decodeURIComponent(cookie?.slice("csrftoken=".length) || "");
}

async function refreshTargets() {
	const currentRequest = ++requestNumber;
	try {
		const response = await fetch(`/gameMomentum/${props.gameId}/`, { headers: { Accept: "application/json" } });
		if (!response.ok) throw new Error(t("Unable to load turn nudges."));
		const data = await response.json();
		if (currentRequest === requestNumber) {
			targets.value = data.isActive ? data.targets ?? [] : [];
			receivedNudge.value = data.nudge || "";
			const goal = data.streak?.hasMovedToday ? t("Today's goal met") : t("Goal before midnight");
			streakText.value = data.streak?.days > 0 && data.isActive
				? tf("{0}-day streak (best {1}). {2}", data.streak.days, data.streak.best, goal)
				: "";
		}
	} catch (error) {
		if (currentRequest === requestNumber) {
			targets.value = [];
			message.value = error.message;
		}
		console.error(error);
	}
}

async function sendNudge(target) {
	isSending.value = true;
	message.value = t("Sending…");
	try {
		const response = await fetch(`/nudgePlayer/${props.gameId}/`, {
			method: "POST",
			headers: { "Content-Type": "application/json", "X-CSRFToken": csrfToken() },
			body: JSON.stringify({ playerID: target.id, latestUpdate: props.latestUpdate }),
		});
		const result = await response.json();
		message.value = result.message || result.error;
		if (response.ok) target.canNudge = false;
		await refreshTargets();
	} catch (error) {
		message.value = t("Unable to send the nudge. Please try again.");
		console.error(error);
	} finally {
		isSending.value = false;
	}
}

watch(() => [props.gameId, props.latestUpdate], () => {
	targets.value = [];
	message.value = "";
	streakText.value = "";
	receivedNudge.value = "";
	refreshTargets();
});
onMounted(() => {
	refreshTargets();
	refreshTimer = setInterval(() => {
		if (!document.hidden) refreshTargets();
	}, 60000);
});
onUnmounted(() => {
	clearInterval(refreshTimer);
	requestNumber += 1;
});
</script>

<template>
	<div v-if="targets.length || message || receivedNudge || streakText" class="turnNudge">
		<p v-if="streakText">{{ streakText }}</p>
		<p v-if="receivedNudge">{{ receivedNudge }}</p>
		<button v-for="target in targets" :key="target.id" type="button" class="actionsLineButton"
			:disabled="isSending || !target.canNudge"
			:title="target.canNudge ? t('Send a reminder') : t('Nudges are disabled or a nudge was sent in the last 24 hours')"
			@click="sendNudge(target)">{{ tf("Nudge {0}", target.name) }}</button>
		<p v-if="targets.length">{{ t("Each player can receive one nudge every 24 hours.") }}</p>
		<p v-if="message" role="status" aria-live="polite">{{ message }}</p>
	</div>
</template>

<style scoped>
.turnNudge button { margin: 4px; padding: 5px 10px; }
.turnNudge button:disabled { cursor: default; opacity: .5; }
.turnNudge p { margin: 6px 0; }
</style>
