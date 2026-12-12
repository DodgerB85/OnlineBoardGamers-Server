<script setup>
import { computed, ref } from "vue";
import { useI18n } from "vue-i18n";

import { useModelStore } from "../stores/LBRstore.js";
import { usePersonalStore } from "../stores/LBRpersonal.js";
import * as controller from "../js/LBRcontroller.js";
import * as IO from "../backend/LBR_IO.js";

const store = useModelStore();
const personal = usePersonalStore();
const { t } = useI18n();
const canVote = computed(() => personal.pov >= 0 && !personal.trainingGame && store.game && !store.game.gameOver && !store.finishedGame && store.replayIndex < 0);

const bugReportText = ref("");
const submittingBug = ref(false);

async function submitBug() {
	if (!bugReportText.value.trim()) {
		store.gameMessages.errorText = t("error.bugEmpty");
		return;
	}
	submittingBug.value = true;
	store.gameMessages.errorText = "";
	store.gameMessages.successText = "";
	try {
		await IO.submitBug(bugReportText.value);
		bugReportText.value = "";
	} catch {
		store.gameMessages.errorText = t("error.bugFailed");
	} finally {
		submittingBug.value = false;
	}
}

async function confirmRewind() {
	await controller.doRewind();
	if (!store.gameMessages.errorText) store.viewSettings.showRewindPanel = false;
}

function voteCount(data) {
	return Object.values(data || {}).filter(Boolean).length;
}

function voteNames(data) {
	return Object.entries(data || {})
		.filter(([, voted]) => voted)
		.map(([name]) => name)
		.join(", ");
}

async function castVote(topic) {
	try {
		await IO.castVote(topic);
	} catch {
		store.gameMessages.errorText = t("error.voteFailed");
	}
}
</script>

<template>
	<!-- BUG REPORT -->
	<div id="bugReport" v-if="store.viewSettings.showBug">
		<h1>{{ $t("panel.bugTitle") }}</h1>
		<p>
			{{ $t("panel.bugIntro") }}
			<br />
			{{ $t("panel.bugHint") }}
		</p>
		<div><textarea cols="150" rows="10" v-model="bugReportText" :aria-label="$t('panel.bugPlaceholder')"></textarea></div>
		<div>
			<button type="button" class="actionsLineButton" @click="submitBug" :disabled="submittingBug">
				{{ submittingBug ? $t("common.sending") : $t("panel.bugSend") }}
			</button>
			<button type="button" class="actionsLineButton" @click="store.viewSettings.showBug = false">{{ $t("common.cancel") }}</button>
		</div>
	</div>

	<!-- REWIND -->
	<div id="rewindPanel" v-if="store.viewSettings.showRewindPanel">
		<div class="utilityHeading">
			<b>{{ $t("panel.rewindTitle") }}</b>
			<button type="button" class="utilityClose" @click="store.viewSettings.showRewindPanel = false" :aria-label="$t('common.close')">×</button>
		</div>
		<p>{{ $t("panel.rewindIntro") }}</p>
		<p>{{ $t("panel.rewindCaution") }}</p>
		<p>{{ $t("panel.rewindHidden") }}</p>
		<p>{{ $t("panel.rewindUndo") }}</p>
		<button type="button" class="actionsLineButton" :disabled="store.viewSettings.saving" @click="confirmRewind">{{ $t("panel.rewindTitle") }}</button>
		<template v-if="canVote">
			<hr />
			<p>{{ $t("panel.statsExcludeIntro") }}</p>
			<p class="voteLine">{{ $t("panel.votes", { votes: voteCount(store.statsExcludeVotesData), players: voteNames(store.statsExcludeVotesData) || $t("panel.none") }) }}</p>
			<button v-if="!personal.votedToExclude" type="button" class="actionsLineButton" @click="castVote('stats_exclude_votes')">{{ $t("panel.voteExclude") }}</button>
			<p>{{ $t("panel.deleteIntro") }}</p>
			<p class="voteLine">{{ $t("panel.votes", { votes: voteCount(store.deleteVotesData), players: voteNames(store.deleteVotesData) || $t("panel.none") }) }}</p>
			<button v-if="!personal.votedToDelete" type="button" class="actionsLineButton" @click="castVote('delete_game_votes')">{{ $t("panel.voteDelete") }}</button>
		</template>
	</div>

</template>

<style scoped>
.errorText {
	width: 100%;
	font-weight: bolder;
	text-align: center;
	background-color: lightgoldenrodyellow;
	color: darkred;
}
#bugReport {
	position: fixed;
	top: calc(var(--lbr-menu-height, 60px) + 4px);
	left: 50%;
	transform: translateX(-50%);
	width: min(900px, calc(100vw - 4px));
	max-height: calc(100vh - var(--lbr-menu-height, 60px) - 20px);
	overflow-y: auto;
	box-sizing: border-box;
	z-index: 10000;
	text-align: center;
	border: 2px solid black;
	background-color: lightblue;
}
#bugReport textarea { max-width: 90%; box-sizing: border-box; }
#rewindPanel {
	position: fixed;
	background-color: black;
	border: 1px solid white;
	padding: 5px;
	width: 400px;
	max-width: calc(100vw - 4px);
	max-height: calc(100vh - var(--lbr-menu-height, 60px) - 20px);
	overflow-y: auto;
	top: calc(var(--lbr-menu-height, 60px) + 4px);
	left: 10px;
	font-size: 16px;
	z-index: 10000;
	color: white;
}
#rewindPanel hr {
	border: 0;
	border-top: 1px solid white;
}
.utilityHeading { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.utilityHeading button { border: 0; background: none; color: inherit; font-size: 26px; cursor: pointer; }
.voteLine { font-size: 14px; }
@media (max-width: 1050px) { .utilityHeading button { min-width: 44px; min-height: 44px; box-sizing: border-box; } }
</style>
