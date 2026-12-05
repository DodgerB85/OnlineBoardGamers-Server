<script setup>
import { computed } from "vue";

import { useModelStore } from "../stores/LBRstore.js";
import * as model from "../js/LBRmodel.js";
import * as replay from "../js/LBRreplay.js";
import { historyParts } from "../js/LBRview.js";

const store = useModelStore();

const total = computed(() => Math.max(0, store.replayPoints.length - 1));
const index = computed(() => Math.max(0, store.replayIndex));

const stepLabel = computed(() => {
	const entry = store.game?.history?.[index.value];
	const names = store.playerNames.map((_, seat) => model.playerName(seat));
	const parts = entry ? historyParts(entry, names).map((part) => part.text || "").join("") : "";
	return parts;
});

const link = computed(() => {
	if (!store.gameID) return "";
	return `${window.location.origin}/LBR/${store.gameID}/replay/${index.value}/`;
});

function go(step) {
	replay.goToStep(step);
}

function close() {
	store.viewSettings.showReplayPanel = false;
	replay.stopReplay();
}
</script>

<template>
	<div id="replayPanel" v-if="store.viewSettings.showReplayPanel" role="dialog" aria-label="Replay">
		<div class="utilityHeading">
			<b>{{ $t("panel.replayTitle") }}</b>
			<button type="button" class="utilityClose" @click="close" :aria-label="$t('common.close')">×</button>
		</div>
		<p class="replayIntro">{{ $t("panel.replayIntro") }}</p>
		<div class="replayControls">
			<button type="button" class="actionsLineButton" :disabled="index <= 0" @click="go(0)">{{ $t("panel.replayFirst") }}</button>
			<button type="button" class="actionsLineButton" :disabled="index <= 0" @click="go(index - 1)">{{ $t("panel.replayPrev") }}</button>
			<span class="replayStep">{{ $t("panel.replayStep", { step: index + 1, total: total + 1 }) }}</span>
			<button type="button" class="actionsLineButton" :disabled="index >= total" @click="go(index + 1)">{{ $t("panel.replayNext") }}</button>
			<button type="button" class="actionsLineButton" :disabled="index >= total" @click="go(total)">{{ $t("panel.replayLast") }}</button>
		</div>
		<input class="replaySlider" type="range" min="0" :max="total" :value="index" :aria-label="$t('panel.replayTitle')" @input="go($event.target.value)" />
		<p class="replayLine">{{ stepLabel }}</p>
		<label class="replayLinkLabel" for="replayLink">{{ $t("panel.replayLink") }}</label>
		<input id="replayLink" class="replayLink" type="text" readonly :value="link" @focus="$event.target.select()" />
	</div>
</template>

<style scoped>
#replayPanel {
	position: fixed;
	background-color: #d4eafd;
	border: 2px solid black;
	padding: 5px 10px 10px;
	width: 560px;
	max-width: calc(100vw - 4px);
	max-height: calc(100vh - var(--lbr-menu-height, 60px) - 20px);
	overflow-y: auto;
	top: calc(var(--lbr-menu-height, 60px) + 4px);
	left: 440px;
	font-size: 16px;
	z-index: 10000;
	color: #302f27;
}
.utilityHeading {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 8px;
}
.utilityHeading button {
	border: 0;
	background: none;
	color: inherit;
	font-size: 26px;
	cursor: pointer;
}
.replayIntro {
	margin: 4px 0;
	font-size: 14px;
}
.replayControls {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 4px;
}
.replayControls .actionsLineButton {
	margin: 2px;
}
.replayStep {
	font-weight: bold;
	margin: 0 8px;
}
.replaySlider {
	width: 100%;
	margin: 8px 0 2px;
}
.replayLine {
	min-height: 20px;
	font-size: 14px;
	margin: 2px 0 6px;
}
.replayLinkLabel {
	display: block;
	font-size: 13px;
}
.replayLink {
	width: 100%;
	box-sizing: border-box;
	font-size: 13px;
}
</style>
