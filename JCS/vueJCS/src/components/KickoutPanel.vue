<script setup>
import { computed, ref } from "vue";
import { t } from "../protocol.js";

// One late player: their remaining flex-time, or the vote to kick them out.
const props = defineProps({ name: String, level: Number, flexi: Number, votes: Object, threshold: Number, voter: String, disabled: Boolean });
const emit = defineEmits(["kickout"]);
const SOLO_DELAY_MS = 2 * 24 * 60 * 60 * 1000;
const confirming = ref(false);
const votesForTarget = computed(() => Object.entries(props.votes).filter(([, vote]) => Array.isArray(vote) && vote[0] === props.name));
const ownVote = computed(() => votesForTarget.value.find(([voter]) => voter === props.voter)?.[1] ?? null);
const canKickNow = computed(() => props.threshold <= 1 || (!!ownVote.value && Date.now() - Number(ownVote.value[1] || 0) >= SOLO_DELAY_MS));
const label = computed(() => (props.threshold > 1 ? t("Vote to kick out") : t("Kick out")));
const duration = computed(() => {
	const value = Math.max(0, Math.floor(props.flexi));
	return [value / 3600, (value % 3600) / 60, value % 60].map((n) => String(Math.floor(n)).padStart(2, "0")).join(":");
});
function kickout() {
	confirming.value = false;
	emit("kickout");
}
</script>

<template>
	<div class="kickoutArea">
		<template v-if="level === 1">
			<p>{{ name }} {{ t("has used all their standard kickout time.") }}</p>
			<p :class="{ kickoutTimerBlink: flexi < 60 }">{{ t("Remaining flex-time:") }} {{ duration }}</p>
		</template>
		<template v-else>
			<p>{{ name }} {{ t("has timed out.") }}</p>
			<p>{{ t("Votes") }}: {{ votesForTarget.length }}/{{ threshold }}<template v-if="votesForTarget.length"> · {{ votesForTarget.map(([voter]) => voter).join(", ") }}</template></p>
			<template v-if="confirming">
				<span>{{ label }} {{ name }}?</span>
				<button type="button" class="actionsLineButton" :disabled="disabled" @click="kickout">{{ t("Confirm") }}</button>
				<button type="button" class="actionsLineButton" @click="confirming = false">{{ t("Cancel") }}</button>
			</template>
			<button v-else-if="canKickNow" type="button" class="actionsLineButton" :disabled="disabled" @click="confirming = true">{{ t("Confirm kickout") }}</button>
			<button v-else-if="!ownVote" type="button" class="actionsLineButton" :disabled="disabled" @click="confirming = true">{{ label }} {{ name }}</button>
			<p v-else role="status">{{ t("You voted to kick out") }} {{ name }}. {{ t("Waiting for the other players.") }}</p>
		</template>
	</div>
</template>
