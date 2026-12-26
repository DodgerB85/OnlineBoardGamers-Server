<script setup>
import BugReportForm from "../../../../Lobby/static/Lobby/common/BugReportForm.vue"
import { computed } from "vue";
import { useI18n } from "vue-i18n";

import { useModelStore } from "../stores/LBRstore.js";
import { usePersonalStore } from "../stores/LBRpersonal.js";
import * as controller from "../js/LBRcontroller.js";
import * as view from "../js/LBRview.js";
import * as IO from "../backend/LBR_IO.js";

const store = useModelStore();
const personal = usePersonalStore();
const { t } = useI18n();
const canVote = computed(() => personal.pov >= 0 && !personal.trainingGame && store.game && !store.game.gameOver && !store.finishedGame && store.replayIndex < 0);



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
	<transition name="slideBug">
		<div id="bugReport" v-if="store.viewSettings.showBug">
			<BugReportForm game-code="LBR" :game-id="store.gameID" :get-game-data="() => JSON.stringify(store.game || {})" @close="store.viewSettings.showBug = false" />
		</div>
	</transition>

	<!-- REWIND -->
	<div id="rewindPanel" v-if="store.viewSettings.showRewindPanel">
		<p>{{ $t("panel.rewindIntro") }}</p>
		<p>{{ $t("panel.rewindCaution") }}</p>
		<p>{{ $t("panel.rewindHidden") }}</p>
		<p>{{ $t("panel.rewindUndo") }}</p>
		<button type="button" class="topMenuItem" :disabled="store.viewSettings.saving" @click="confirmRewind">
			<img :src="view.getImage('icon-rewind')" alt="" />
			<span>{{ $t("panel.rewindTitle") }}</span>
		</button>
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
.slideBug-enter-active,
.slideBug-leave-active {
	transition: all 0.2s ease-in-out, opacity 0.2s ease-in-out;
	overflow: hidden;
	max-height: 2000px;
}
.slideBug-enter-from,
.slideBug-leave-to {
	opacity: 0;
	max-height: 0;
}
#bugReport {
	width: min(900px, calc(100vw - 4px));
	margin: 0 auto 10px;
	box-sizing: border-box;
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
	max-height: calc(100vh - var(--game-panel-top, 60px) - 20px);
	overflow-y: auto;
	top: calc(var(--game-panel-top, 60px) + 4px);
	left: 10px;
	font-size: 16px;
	z-index: 10000;
	color: white;
}
#rewindPanel hr {
	border: 0;
	border-top: 1px solid white;
}
.topMenuItem {
	display: inline-flex;
	flex-direction: column;
	align-items: center;
	justify-content: center;
	width: 62px;
	height: 58px;
	padding: 0;
	border: 0;
	border-radius: 5px;
	background: transparent;
	color: inherit;
	font: inherit;
	cursor: pointer;
	text-align: center;
}
.topMenuItem:hover:enabled { color: lightblue; }
.topMenuItem:disabled { opacity: 0.45; cursor: default; }
.topMenuItem:focus-visible { outline: 2px solid lightblue; outline-offset: 2px; }
.topMenuItem img { width: 38px; height: 38px; }
.topMenuItem span { display: block; font-size: 14px; font-weight: bold; }
.voteLine { font-size: 14px; }
</style>
