<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { useI18n } from "vue-i18n";

import { useModelStore } from "../stores/LBRstore.js";
import { usePersonalStore } from "../stores/LBRpersonal.js";
import * as model from "../js/LBRmodel.js";
import * as IO from "../backend/LBR_IO.js";

const store = useModelStore();
const personal = usePersonalStore();
const { t } = useI18n();
const confirming = ref(false);
const submitting = ref(false);
const dismissed = ref(false);
const now = ref(Date.now());
const flexSeconds = ref(0);
let timer = null;

const targetSeat = computed(() => (store.game ? model.actorSeat() : -1));
const target = computed(() => store.playerNames[targetSeat.value] || "");
const targetName = computed(() => model.actorName());
const visible = computed(
	() =>
		!dismissed.value &&
		personal.pov >= 0 &&
		!personal.trainingGame &&
		store.game &&
		!store.game.gameOver &&
		!store.finishedGame &&
		store.replayIndex < 0 &&
		store.kickoutRequired > 0 &&
		!model.isMyTurn() &&
		targetSeat.value >= 0 &&
		!model.isAiSeat(targetSeat.value) &&
		!model.isMissing(targetSeat.value),
);
const voterName = computed(() => (personal.pov >= 0 ? store.playerNames[personal.pov] : "") || personal.name);
const voteState = computed(() =>
	model.kickoutVoteState(store.kickoutVotesData, voterName.value, target.value, store.kickoutVoteThreshold, now.value),
);
const voters = computed(() => voteState.value.voters);
const myVote = computed(() => voteState.value.myVote);
const soloRemaining = computed(() => voteState.value.soloSeconds);
const canKickoutNow = computed(() => voteState.value.canKickoutNow);
const isLastVote = computed(() => voteState.value.isLastVote);
const votesLine = computed(() =>
	t("kickout.votes", {
		votes: voters.value.length,
		threshold: store.kickoutVoteThreshold,
		voters: voters.value.join(", ") || t("kickout.none"),
	}),
);

function computeFlexiSeconds() {
	const used = (personal.kickoutFlexiData || []).find((entry) => Array.isArray(entry) && entry[0] === target.value)?.[1] || 0;
	return model.kickoutFlexiSeconds(used, store.secondsToNextKickout);
}

watch(
	() => [store.kickoutRequired, target.value, store.secondsToNextKickout, personal.kickoutFlexiData],
	() => {
		flexSeconds.value = store.kickoutRequired === 1 ? computeFlexiSeconds() : 0;
	},
	{ immediate: true, deep: true },
);

watch(
	() => [store.latestUpdate, store.kickoutRequired, target.value],
	() => {
		dismissed.value = false;
		confirming.value = false;
	},
);

function duration(seconds) {
	return `${Math.floor(seconds / 3600)}:${String(Math.floor((seconds % 3600) / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}

async function submitKickout() {
	submitting.value = true;
	try {
		const result = await IO.kickout(target.value, targetSeat.value);
		if (result && !result.voteCast) confirming.value = false;
	} catch (error) {
		store.gameMessages.errorText = error.message || t("kickout.couldNotStart");
	} finally {
		submitting.value = false;
	}
}

async function keepInGame() {
	submitting.value = true;
	try {
		await IO.passKickout();
	} catch (error) {
		store.gameMessages.errorText = error.message || t("kickout.couldNotKeep");
	} finally {
		submitting.value = false;
	}
}

async function vote() {
	submitting.value = true;
	try {
		await IO.kickout(target.value, targetSeat.value);
	} catch (error) {
		store.gameMessages.errorText = error.message || t("kickout.couldNotStart");
	} finally {
		submitting.value = false;
	}
}

async function confirmKickout() {
	await submitKickout();
}

onMounted(() => {
	if (store.finishedGame) return;
	timer = setInterval(() => {
		if (store.finishedGame || store.game?.gameOver) {
			clearInterval(timer);
			timer = null;
			return;
		}
		now.value = Date.now();
		if (store.kickoutRequired === 1) flexSeconds.value = Math.max(0, flexSeconds.value - 1);
	}, 1000);
});

onUnmounted(() => clearInterval(timer));
</script>

<template>
	<div v-if="visible" class="kickoutDialog" role="region" :aria-label="$t('kickout.title')">
		<template v-if="store.kickoutRequired === 1">
			<p>{{ $t("kickout.standardTimeUsed", { name: targetName }) }}</p>
			<p :class="{ kickoutTimerBlink: flexSeconds < 60 }">{{ $t("kickout.flexRemaining", { time: duration(flexSeconds) }) }}</p>
			<p>{{ $t("kickout.forMoreInfo") }} <a href="/help/" target="_blank">{{ $t("kickout.help") }}</a></p>
		</template>
		<template v-else>
			<p>{{ $t("kickout.timedOut", { name: targetName }) }}</p>
			<template v-if="confirming">
				<p><b>{{ $t("kickout.willRemove", { name: targetName }) }}</b></p>
				<button type="button" class="actionsLineButton" :disabled="submitting" @click="confirmKickout">
					{{ submitting ? $t("kickout.removing") : $t("kickout.permanentlyKickout", { name: targetName }) }}
				</button>
			</template>
			<template v-else-if="canKickoutNow">
				<p>{{ votesLine }}</p>
				<button type="button" class="actionsLineButton" :disabled="submitting" @click="confirming = true">{{ $t("kickout.confirmKickout") }}</button>
			</template>
			<template v-else>
				<p>{{ votesLine }}</p>
				<p v-if="myVote">{{ $t("kickout.votedToKickout", { name: targetName, time: duration(soloRemaining) }) }}</p>
				<p v-else-if="isLastVote">{{ $t("kickout.lastVoteHint", { name: targetName }) }}</p>
				<button v-if="!myVote" type="button" class="actionsLineButton" :disabled="submitting" @click="vote">
					{{ $t("kickout.voteToKickout", { name: targetName }) }}
				</button>
			</template>
		</template>
		<button type="button" class="actionsLineButton" @click="dismissed = true">{{ $t("kickout.notNow") }}</button>
		<button v-if="store.kickoutRequired !== 1" type="button" class="actionsLineButton" :disabled="submitting" @click="keepInGame">
			{{ $t("kickout.keepInGame", { name: targetName }) }}
		</button>
	</div>
</template>

<style scoped>
.kickoutDialog {
	max-width: 900px;
	margin: 10px auto;
	padding: 10px;
	border: 2px solid #a85838;
	background: #fff4df;
	text-align: center;
}
.kickoutDialog button { padding: 6px 10px; margin: 4px; cursor: pointer; }
.kickoutDialog button:disabled { cursor: default; opacity: 0.5; }
.kickoutTimerBlink { animation: kickoutTimerBlink 1s step-end infinite; }
@keyframes kickoutTimerBlink { 0%, 100% { color: red; } 50% { color: inherit; } }
.errorText {
	font-weight: bolder;
	text-align: center;
	background-color: lightgoldenrodyellow;
	color: darkred;
}
</style>
