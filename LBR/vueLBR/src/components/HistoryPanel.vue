<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useI18n } from "vue-i18n";

import { useModelStore } from "../stores/LBRstore.js";
import { usePersonalStore } from "../stores/LBRpersonal.js";
import { dynastyStyle, historyParts } from "../js/LBRview.js";
import * as model from "../js/LBRmodel.js";
import * as replay from "../js/LBRreplay.js";
import HistoryLine from "./HistoryLine.vue";

const store = useModelStore();
const personal = usePersonalStore();
const { t } = useI18n();
const newestFirst = ref(true);
const visibleCount = ref(60);
const panel = ref(null);

const labels = computed(() => store.playerNames.map((_, seat) => model.historyName(seat)));

const HIDDEN_ROWS = new Set(["refresh"]);

const rows = computed(() => {
	if (!store.game) return [];
	let fallbackTurn = 1;
	const out = [];
	for (let index = 0; index < store.game.history.length; index++) {
		const entry = store.game.history[index];
		const parts = historyParts(entry, labels.value, false);
		const pos = entry.p ?? entry.keep ?? null;
		out.push({
			index,
			seat: entry.s,
			parts,
			title: parts.map((part) => part.text || "").join(" ").trim(),
			pos,
			// Cells a hover marks: a war's removed tiles, or the row's one cell.
			cells: entry.cells ?? (pos == null ? [] : [pos]),
			// Older rows of this build used `t`, which collides with swap/monument
			// payloads; keep only a numeric legacy value.
			time: entry.ts ?? (typeof entry.t === "number" ? entry.t : null),
			turn: entry.turn ?? fallbackTurn,
			hidden: HIDDEN_ROWS.has(entry.a),
		});
		// Last resort for saves that cannot be replayed.
		if (entry.a === "endTurn") fallbackTurn += 1;
	}
	return out.filter((row) => !row.hidden);
});

const orderedRows = computed(() => {
	const ordered = newestFirst.value ? [...rows.value].reverse() : rows.value;
	let previousTurn = null;
	return ordered.map((row) => {
		const heading = row.turn !== previousTurn ? t("history.turnHeading", { turn: row.turn }) : "";
		previousTurn = row.turn;
		return { ...row, heading, current: store.replayIndex === row.index };
	});
});

const visibleRows = computed(() => orderedRows.value.slice(0, visibleCount.value));
const hasMore = computed(() => visibleCount.value < orderedRows.value.length);
const replaying = computed(() => store.replayIndex >= 0);

watch(newestFirst, () => {
	visibleCount.value = 60;
	panel.value?.scrollTo({ top: 0 });
});

// Hovering a line marks its cells on the board.
function mark(cells) {
	store.viewSettings.historyHover = cells;
}

function seek(row) {
	if (replaying.value) replay.goToStep(row.index);
	else store.viewSettings.historySelected = { index: row.index, pos: row.pos, seat: row.seat };
}

function isSelectedRow(row) {
	return store.viewSettings.historySelected?.index === row.index;
}

async function findReplayPosition() {
	const position = orderedRows.value.findIndex((row) => row.index === store.replayIndex);
	if (position >= visibleCount.value) {
		visibleCount.value = position + 1;
		await nextTick();
	}
	panel.value?.querySelector("li.current")?.scrollIntoView({ block: "center" });
}

function timeLabel(t) {
	const base = Number(personal.gameCreationTimestamp) || Date.now();
	const date = new Date(base + Number(t) * 1000);
	const pad = (value) => String(value).padStart(2, "0");
	return `${pad(date.getDate())}/${pad(date.getMonth() + 1)} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function playerColor(seat) {
	return model.seatColour(seat);
}

// Fill the viewport down to the footer, like FCM's history tab, instead of
// shrinking to the length of the current rows.
function fitHeight() {
	const el = panel.value;
	if (!el) return;
	const top = el.getBoundingClientRect().top;
	const footer = document.getElementById("footer");
	const bottom = footer ? Math.min(window.innerHeight, footer.getBoundingClientRect().top) : window.innerHeight;
	el.style.height = `${Math.max(220, bottom - top - 8)}px`;
}

function close() {
	store.viewSettings.showHistory = false;
	store.viewSettings.historyHover = null;
	store.viewSettings.historySelected = null;
}

onMounted(() => {
	fitHeight();
	window.addEventListener("resize", fitHeight);
	window.addEventListener("scroll", fitHeight, { passive: true });
});

onBeforeUnmount(() => {
	window.removeEventListener("resize", fitHeight);
	window.removeEventListener("scroll", fitHeight);
	store.viewSettings.historyHover = null;
	store.viewSettings.historySelected = null;
});
</script>

<template>
	<div id="history" ref="panel" :aria-label="$t('panel.history')">
		<div class="historyHeading">
			<h2>{{ $t("panel.history") }}</h2>
			<button type="button" class="utilityClose" @click="close" :aria-label="$t('common.close')">×</button>
		</div>
		<div class="historyControls">
			<label class="textLabel">{{ $t("panel.oldestFirst") }}</label>
			<label class="switch">
				<input type="checkbox" :checked="newestFirst" :aria-label="$t('panel.newestFirst')" @change="newestFirst = $event.target.checked" />
				<span class="slider round"></span>
			</label>
			<label class="textLabel">{{ $t("panel.newestFirst") }}</label>
		</div>
		<p v-if="replaying" class="replayHint">
			<span>{{ $t("panel.replayHint") }}</span>
			<button type="button" class="actionsLineButton" @click="findReplayPosition">{{ $t("panel.findCurrent") }}</button>
		</p>
		<ol>
			<template v-for="row in visibleRows" :key="row.index">
				<li v-if="row.heading" class="phaseHeading">{{ row.heading }}</li>
				<li
					class="log"
					:class="{ system: row.seat < 0, linked: row.cells.length > 0, selectable: true, current: row.current, selected: isSelectedRow(row) }"
					role="button"
					tabindex="0"
					:aria-current="row.current ? 'step' : null"
					:title="row.title"
					@mouseenter="mark(row.cells)"
					@mouseleave="mark(null)"
					@click="seek(row)"
					@keydown.enter.prevent="seek(row)"
					@keydown.space.prevent="seek(row)"
				>
					<div class="historyRow">
						<span v-if="row.seat >= 0" class="historyPlayer">
							<span class="historySeat" :style="dynastyStyle(row.seat, 22)" aria-hidden="true"></span>
							<span class="historyPlayerName" :style="{ backgroundColor: playerColor(row.seat) }">{{ model.historyName(row.seat) }}</span>
						</span>
						<span class="line">
							<HistoryLine :parts="row.parts" />
						</span>
						<span v-if="row.time != null" class="historyTime">{{ timeLabel(row.time) }}</span>
					</div>
				</li>
			</template>
		</ol>
		<button v-if="hasMore" type="button" class="actionsLineButton loadMore" @click="visibleCount += 60">{{ $t("panel.showOlder") }}</button>
		<p v-if="!rows.length" class="empty">{{ $t("panel.noActions") }}</p>
	</div>
</template>

<style scoped>
#history {
	position: fixed;
	left: 2px;
	top: var(--lbr-menu-height, 60px);
	margin: 0;
	width: 450px;
	max-width: calc(100vw - 4px);
	height: calc(100vh - var(--lbr-menu-height, 60px));
	max-height: calc(100vh - var(--lbr-menu-height, 60px));
	box-sizing: border-box;
	z-index: 9999;
	border: 2px solid black;
	background-color: #d4eafd;
	overflow-y: auto;
	padding: 0 8px 8px;
	text-align: left;
	scroll-padding-bottom: 8px;
}
.historyHeading {
	position: sticky;
	top: 0;
	z-index: 1;
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 10px;
	padding: 0 4px;
	background: #d4eafd;
	border-bottom: 1px solid #adc2d0;
	text-align: center;
}
.historyHeading h2 {
	font-size: 20px;
}
.historyHeading button {
	font-size: 26px;
	border: 0;
	background: none;
	cursor: pointer;
	padding: 5px;
}
.historyControls {
	display: flex;
	align-items: center;
	justify-content: center;
	gap: 8px;
	padding: 6px 0;
	font-size: 14px;
}
.historyControls .switch {
	position: relative;
	display: inline-block;
	width: 60px;
	height: 34px;
}
.historyControls .switch input {
	opacity: 0;
	width: 0;
	height: 0;
}
.historyControls .slider {
	position: absolute;
	inset: 0;
	cursor: pointer;
	background: #2196f3;
	transition: 0.4s;
}
.historyControls .slider:before {
	position: absolute;
	content: "";
	height: 26px;
	width: 26px;
	left: 4px;
	bottom: 4px;
	background: white;
	transition: 0.4s;
}
.historyControls input:checked + .slider:before {
	transform: translateX(26px);
}
.historyControls input:focus-visible + .slider {
	outline: 2px solid #177daf;
	outline-offset: 2px;
}
.historyControls .slider.round {
	border-radius: 34px;
}
.historyControls .slider.round:before {
	border-radius: 50%;
}
ol {
	list-style: none;
	padding: 0;
	margin: 0;
	font-size: 16px;
}
li.log {
	margin: 4px 0;
	padding: 4px 6px;
	border: 1px solid #000;
	background-color: #d4eafd;
	line-height: 1.35;
	min-height: 40px;
	display: flex;
	align-items: center;
	box-sizing: border-box;
}
.historyRow {
	display: flex;
	align-items: center;
	gap: 4px;
	min-width: 0;
	width: 100%;
}
.line {
	display: block;
	flex: 1 1 auto;
	min-width: 0;
	/* Wrap rather than cut: conflict rows carry their outcome at the end. */
	overflow-wrap: anywhere;
}
.historyTime {
	margin-left: auto;
	font-size: 12px;
	font-style: italic;
	opacity: 0.75;
	white-space: nowrap;
	flex: 0 0 auto;
}
.historyPlayer {
	display: flex;
	align-items: center;
	gap: 4px;
	margin: 0;
	flex: 0 0 auto;
}
.historySeat {
	flex: 0 0 auto;
	background-repeat: no-repeat;
	border-radius: 50%;
}
.historyPlayerName {
	display: inline-block;
	max-width: 120px;
	overflow: hidden;
	white-space: nowrap;
	text-overflow: ellipsis;
	padding: 0 4px;
	border: 1px solid black;
	color: #fff;
	font-size: 13px;
	font-weight: bold;
	line-height: 1.3;
}
li.linked.selectable:hover,
li.selectable:hover {
	border-color: #fbf236;
	cursor: pointer;
}
li.selectable:focus-visible {
	outline: 2px solid #177daf;
	outline-offset: -2px;
}
li.selectable {
	cursor: pointer;
}
li.selected {
	border-color: #fbf236;
	box-shadow: inset 3px 0 #fbf236;
}
li.current {
	background: #e5f3ff;
	box-shadow: inset 3px 0 #177daf;
}
.replayHint { display: flex; flex-wrap: wrap; justify-content: center; align-items: center; gap: 8px; margin: 4px 0 8px; font-size: 14px; }
.replayHint .actionsLineButton { margin: 0; padding: 3px 8px; font-size: 13px; }
li.system {
	opacity: 0.7;
	font-style: italic;
}
li.phaseHeading {
	background: #303030;
	color: #fff;
	font-weight: bold;
	text-align: center;
	padding: 5px;
	margin: 4px 0;
	border: 0;
}
.empty {
	opacity: 0.7;
}
.loadMore {
	display: block;
	margin: 8px auto 0;
}
@media (max-width: 1050px) {
	.historyHeading button {
		min-width: 44px;
		min-height: 44px;
		box-sizing: border-box;
	}
}
</style>
