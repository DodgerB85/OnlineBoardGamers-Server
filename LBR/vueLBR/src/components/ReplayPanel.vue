<script setup>
import { computed, ref } from "vue";
import { useI18n } from "vue-i18n";

import { useModelStore } from "../stores/LBRstore.js";
import { usePersonalStore } from "../stores/LBRpersonal.js";
import * as model from "../js/LBRmodel.js";
import * as replay from "../js/LBRreplay.js";
import * as IO from "../backend/LBR_IO.js";
import { historyParts } from "../js/LBRview.js";
import HistoryLine from "./HistoryLine.vue";

const store = useModelStore();
const personal = usePersonalStore();
const { t } = useI18n();
const copied = ref(false);
const practiceLink = ref("");
const practiceError = ref("");

const total = computed(() => Math.max(0, store.replayPoints.length - 1));
const index = computed(() => Math.max(0, store.replayIndex));

const stepParts = computed(() => {
	const entry = store.game?.history?.[index.value];
	const names = store.playerNames.map((_, seat) => model.historyName(seat));
	return entry ? historyParts(entry, names) : [];
});

const link = computed(() => {
	if (!store.gameID) return "";
	return `${window.location.origin}/LBR/${store.gameID}/replay/${index.value}/`;
});

const canCopyPractice = computed(
	() => personal.trainingGame && !store.finishedGame && personal.pov >= 0 && !store.viewSettings.saving && !window.initData?.spoilerFree,
);

function go(step) {
	replay.goToStep(step);
}

function jump(amount) {
	go(index.value + amount);
}

const myLastTurn = computed(() => replay.previousOwnTurnStep(store.replayPoints, personal.pov, index.value));

function goToMyLastTurn() {
	if (myLastTurn.value !== null) go(myLastTurn.value);
}

function close() {
	store.viewSettings.showReplayPanel = false;
	replay.stopReplay();
}

async function copyLink() {
	try {
		await navigator.clipboard.writeText(link.value);
		copied.value = true;
		setTimeout(() => (copied.value = false), 2000);
	} catch {
		const field = document.createElement("textarea");
		field.value = link.value;
		document.body.appendChild(field);
		field.select();
		document.execCommand("copy");
		document.body.removeChild(field);
		copied.value = true;
		setTimeout(() => (copied.value = false), 2000);
	}
}

async function copyPractice() {
	practiceError.value = "";
	practiceLink.value = "";
	try {
		const result = await IO.copyToPractice();
		if (result?.newID) practiceLink.value = `${window.location.origin}/LBR/${result.newID}/show/`;
		else practiceError.value = t("replay.practiceFailed");
	} catch {
		practiceError.value = t("replay.practiceFailed");
	}
}
</script>

<template>
	<div id="replayPanel" v-if="store.viewSettings.showReplayPanel" role="region" :aria-label="$t('replay.title')">
		<div class="replayHeading">
			<b>{{ $t("panel.replayTitle") }}</b>
			<button type="button" class="utilityClose" @click="close" :aria-label="$t('common.close')">×</button>
		</div>
		<div class="replayControls">
			<button v-if="personal.pov >= 0" type="button" class="actionsLineButton" :disabled="myLastTurn === null" @click="goToMyLastTurn">
				{{ $t("panel.backToMyLastTurn") }}
			</button>
			<button type="button" class="actionsLineButton" :disabled="index <= 0" @click="go(0)" :aria-label="$t('panel.replayFirst')">|&lt;</button>
			<button type="button" class="actionsLineButton" :disabled="index <= 0" @click="jump(-5)" aria-label="-5">&lt;&lt;</button>
			<button type="button" class="actionsLineButton" :disabled="index <= 0" @click="go(index - 1)">{{ $t("panel.replayPrev") }}</button>
			<span class="replayStep">{{ $t("panel.replayStep", { step: index + 1, total: total + 1 }) }}</span>
			<button type="button" class="actionsLineButton" :disabled="index >= total" @click="go(index + 1)">{{ $t("panel.replayNext") }}</button>
			<button type="button" class="actionsLineButton" :disabled="index >= total" @click="jump(5)" aria-label="+5">&gt;&gt;</button>
			<button type="button" class="actionsLineButton" :disabled="index >= total" @click="go(total)" :aria-label="$t('panel.replayLast')">&gt;|</button>
			<button type="button" class="actionsLineButton" :aria-pressed="store.viewSettings.showHistory" @click="store.viewSettings.showHistory = !store.viewSettings.showHistory">
				{{ $t("panel.history") }}
			</button>
			<button type="button" class="actionsLineButton" :disabled="!link" @click="copyLink">{{ copied ? $t("panel.copied") : $t("panel.copyLink") }}</button>
			<button v-if="canCopyPractice" type="button" class="actionsLineButton" :disabled="store.viewSettings.saving" @click="copyPractice">
				{{ $t("panel.copyPractice") }}
			</button>
		</div>
		<input class="replaySlider" type="range" min="0" :max="total" :value="index" :aria-label="$t('panel.replayTitle')" @input="go($event.target.value)" />
		<p class="replayLine"><HistoryLine :parts="stepParts" /></p>
		<p v-if="practiceLink" class="practiceNotice">
			<a :href="practiceLink" target="_blank" rel="noopener">{{ $t("panel.copyPracticeOpen") }}</a>
		</p>
		<p v-if="practiceError" class="practiceError" role="alert">{{ practiceError }}</p>
	</div>
</template>

<style scoped>
#replayPanel {
	position: sticky;
	top: calc(var(--lbr-menu-height, 60px) + 4px);
	z-index: 9998;
	display: flex;
	flex-wrap: wrap;
	justify-content: center;
	align-items: center;
	gap: 6px;
	width: min(1100px, calc(100vw - 24px));
	max-height: calc(100vh - var(--lbr-menu-height, 60px) - 20px);
	overflow-y: auto;
	margin: 4px auto 0;
	box-sizing: border-box;
	background-color: #d4eafd;
	border: 2px solid black;
	padding: 5px 10px 8px;
	font-size: 16px;
	color: #302f27;
}
.replayHeading {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 8px;
	flex-basis: 100%;
}
.replayHeading button {
	border: 0;
	background: none;
	color: inherit;
	font-size: 26px;
	cursor: pointer;
}
.replayControls {
	display: flex;
	flex-wrap: wrap;
	justify-content: center;
	align-items: center;
	gap: 4px;
}
.replayControls .actionsLineButton {
	margin: 2px;
	padding: 4px 7px;
}
.replayStep {
	font-weight: bold;
	margin: 0 6px;
}
.replaySlider {
	flex-basis: 100%;
	width: 100%;
	margin: 4px 0 0;
}
.replayLine {
	flex-basis: 100%;
	min-height: 20px;
	font-size: 14px;
	margin: 2px 0 0;
}
.practiceNotice,
.practiceError {
	flex-basis: 100%;
	margin: 2px 0 0;
	font-size: 14px;
}
.practiceError {
	color: #8b1d1d;
	font-weight: bold;
}
@media (max-width: 1050px) {
	.replayHeading button {
		min-width: 44px;
		min-height: 44px;
		box-sizing: border-box;
	}
}
</style>
