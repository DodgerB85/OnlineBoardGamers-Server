<script setup>
import { computed, onMounted, onBeforeUnmount, ref } from "vue";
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

const stepEntry = computed(() => store.game?.history?.[index.value] ?? null);
const stepSeat = computed(() => stepEntry.value?.s ?? -1);
const stepParts = computed(() => {
	const entry = stepEntry.value;
	const names = store.playerNames.map((_, seat) => model.historyName(seat));
	return entry ? historyParts(entry, names) : [];
});

const link = computed(() => {
	if (!store.gameID) return "";
	return `${window.location.origin}/LBR/${store.gameID}/replay/${index.value + 1}/`;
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
	} catch {
		const field = document.createElement("textarea");
		field.value = link.value;
		document.body.appendChild(field);
		field.select();
		document.execCommand("copy");
		document.body.removeChild(field);
	}
	copied.value = true;
	setTimeout(() => (copied.value = false), 2000);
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

function replayKey(event) {
	if (!store.viewSettings.showReplayPanel || store.viewSettings.generatingReplay || store.replayIndex < 0) return;
	if (event.ctrlKey || event.metaKey || event.altKey) return;
	const target = event.target;
	if (target instanceof HTMLElement && (target.closest("input, textarea, select, [contenteditable='true']") || target.isContentEditable)) return;
	if (event.key === "ArrowLeft") {
		event.preventDefault();
		go(index.value - 1);
	} else if (event.key === "ArrowRight") {
		event.preventDefault();
		go(index.value + 1);
	}
}

onMounted(() => window.addEventListener("keydown", replayKey));
onBeforeUnmount(() => window.removeEventListener("keydown", replayKey));
</script>

<template>
	<div v-if="store.viewSettings.generatingReplay" class="progress-bar indeterminate" id="progressBarID" role="progressbar" aria-busy="true">
		<div id="pBarEl"></div><span id="pBarTextEl"></span>
	</div>
	<div id="replayPanel" v-if="store.viewSettings.showReplayPanel && !store.viewSettings.generatingReplay" :class="{ replayAtBottom: store.viewSettings.replayAtBottom }" role="region" :aria-label="$t('panel.replayTitle')">
		<b>{{ $t("panel.replayTitle") }}</b>
		<button v-if="personal.pov >= 0" type="button" class="actionsLineButton" :disabled="myLastTurn === null" @click="goToMyLastTurn">
			{{ $t("panel.backToMyLastTurn") }}
		</button>
		<button type="button" class="actionsLineButton" :disabled="index <= 0" @click="go(0)" :aria-label="$t('panel.replayFirst')">|&lt;</button>
		<button type="button" class="actionsLineButton" :disabled="index <= 0" @click="jump(-5)">&lt;&lt;</button>
		<button type="button" class="actionsLineButton" :disabled="index <= 0" @click="go(index - 1)">&lt;</button>
		<input type="range" min="0" :max="total" :value="index" :aria-label="$t('panel.replayTitle')" @input="go($event.target.value)" />
		<span class="replayStep">{{ index + 1 }} / {{ total + 1 }}</span>
		<button type="button" class="actionsLineButton" :disabled="index >= total" @click="go(index + 1)">&gt;</button>
		<button type="button" class="actionsLineButton" :disabled="index >= total" @click="jump(5)">&gt;&gt;</button>
		<button type="button" class="actionsLineButton" :disabled="index >= total" @click="go(total)" :aria-label="$t('panel.replayLast')">&gt;|</button>
		<button type="button" class="actionsLineButton" :aria-pressed="store.viewSettings.showHistory" @click="store.viewSettings.showHistory = !store.viewSettings.showHistory">
			{{ $t("panel.history") }}
		</button>
		<button type="button" class="actionsLineButton" :disabled="!link" @click="copyLink">{{ copied ? $t("panel.copied") : $t("panel.copyLink") }}</button>
		<button v-if="canCopyPractice" type="button" class="actionsLineButton" :disabled="store.viewSettings.saving" @click="copyPractice">
			{{ $t("panel.copyPractice") }}
		</button>
		<button type="button" class="actionsLineButton" :aria-label="$t('panel.moveUi')" :title="$t('panel.moveUi')" @click="store.viewSettings.replayAtBottom = !store.viewSettings.replayAtBottom">{{ store.viewSettings.replayAtBottom ? "▲" : "▼" }}</button>
		<button type="button" class="actionsLineButton" @click="close">{{ $t("panel.exitReplay") }}</button>
		<div class="replayLine">
			<div class="replaySummary">
				<span v-if="stepSeat >= 0" class="historyPlayerName" :style="{ backgroundColor: model.seatColour(stepSeat) }">{{ model.historyName(stepSeat) }}</span>
				<HistoryLine :parts="stepParts" />
			</div>
		</div>
		<p v-if="practiceLink" class="practiceNotice">
			<a :href="practiceLink" target="_blank" rel="noopener">{{ $t("panel.copyPracticeOpen") }}</a>
		</p>
		<p v-if="practiceError" class="practiceError" role="alert">{{ practiceError }}</p>
	</div>
</template>

<style scoped>
.progress-bar { border-radius: 5px; width: 80%; margin: auto; background-color: #999; height: 30px; position: relative; overflow: hidden; }
.progress-bar div { border-radius: 5px; background-color: #1f1f85; height: 30px; width: 0%; }
.progress-bar.indeterminate div { width: 100%; animation: replay-loading 1.2s linear infinite; background: linear-gradient(90deg, #1f1f85 0%, #4a4ab8 50%, #1f1f85 100%); background-size: 200% 100%; }
@keyframes replay-loading { from { background-position: 200% 0; } to { background-position: -200% 0; } }
#replayPanel { position: sticky; top: 0; z-index: 9998; display: flex; flex-wrap: wrap; justify-content: center; align-items: center; gap: 8px; background-color: #d4eafd; border: 1px solid black; padding: 8px; margin: 10px 12px 0; text-align: center; font-size: 16px; font-weight: 400; color: #302f27; max-width: calc(100vw - 24px); box-sizing: border-box; }
#replayPanel.replayAtBottom { top: auto; bottom: 0; }
#replayPanel input[type="range"] { width: min(300px, 35vw); }
.replayStep { min-width: 100px; font-weight: bold; }
.replayLine { flex: 1 1 100%; width: 100%; max-width: 100%; display: flex; justify-content: center; min-width: 0; min-height: 0; margin: 0; box-sizing: border-box; }
.replaySummary { display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 4px 6px; width: fit-content; max-width: 100%; min-width: 0; padding: 2px 10px; border: 1px solid #9cc3dd; border-radius: 3px; background: #edf6fd; font-size: 14px; line-height: 22px; white-space: normal; overflow-wrap: anywhere; text-align: center; box-sizing: border-box; }
.historyPlayerName { display: inline-block; flex: 0 0 auto; max-width: 120px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; padding: 0 4px; border: 1px solid black; color: #fff; font-size: 13px; font-weight: bold; line-height: 1.3; }
.replaySummary > span:last-child { min-width: 0; max-width: 100%; white-space: normal; overflow-wrap: anywhere; text-align: center; }
.practiceNotice, .practiceError { flex-basis: 100%; margin: 0; font-size: 14px; }
.practiceError { color: #8b1d1d; font-weight: bold; }
.actionsLineButton { margin: 0; width: fit-content; border: 2px solid green; border-radius: 5px; font-weight: bolder; cursor: pointer; }
.actionsLineButton:hover:enabled { background-color: lightgrey; }
.actionsLineButton:disabled { background-color: darkgray; cursor: default; }
@media (max-width: 1050px) { .actionsLineButton, #replayPanel input { min-height: 44px; box-sizing: border-box; } }
</style>
