<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";

import { useModelStore } from "../stores/LBRstore.js";
import { usePersonalStore } from "../stores/LBRpersonal.js";
import { SEAT_COLOURS } from "../js/LBRreference.js";
import { dynastyStyle, historyParts } from "../js/LBRview.js";
import * as model from "../js/LBRmodel.js";
import * as replay from "../js/LBRreplay.js";
import HistoryLine from "./HistoryLine.vue";

const store = useModelStore();
const personal = usePersonalStore();
const newestFirst = ref(true);
const visibleCount = ref(60);
const panel = ref(null);

const labels = computed(() => store.playerNames.map((_, seat) => model.playerName(seat)));

const HIDDEN_ROWS = new Set(["refresh"]);

// Old saves have no turn field. Rebuilding the positions gives the real turn
// for every row, including turns that ended automatically after a second action.
const replayTurns = computed(() => {
	if (!store.game || !replay.isReplayable(store.game)) return [];
	try {
		return replay.replayPositions(store.game).map((point) => point.turnNumber);
	} catch {
		return [];
	}
});

const rows = computed(() => {
	if (!store.game) return [];
	let fallbackTurn = 1;
	const out = [];
	for (let index = 0; index < store.game.history.length; index++) {
		const entry = store.game.history[index];
		const rebuilt = replayTurns.value[index];
		const rebuiltTurn = entry.a === "refresh" ? rebuilt : replayTurns.value[index - 1] || rebuilt;
		out.push({
			index,
			seat: entry.s,
			parts: historyParts(entry, labels.value, false),
			pos: entry.p ?? entry.keep ?? null,
			// Older rows of this build used `t`, which collides with swap/monument
			// payloads; keep only a numeric legacy value.
			time: entry.ts ?? (typeof entry.t === "number" ? entry.t : null),
			turn: entry.turn ?? rebuiltTurn ?? fallbackTurn,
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
		const heading = row.turn !== previousTurn ? `Turn ${row.turn}` : "";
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

// Hovering a line with a position marks that cell on the board.
function mark(pos) {
	store.viewSettings.historyHover = pos;
}

function seek(row) {
	if (!replaying.value) return;
	replay.goToStep(row.index);
}

function timeLabel(t) {
	const base = Number(personal.gameCreationTimestamp) || Date.now();
	return new Date(base + Number(t) * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function playerColor(seat) {
	return SEAT_COLOURS[seat] || "#555555";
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
}

onMounted(() => {
	fitHeight();
	if (window.innerWidth > 1300) document.getElementById("wholeMiddleArea")?.classList.add("slideRight");
	window.addEventListener("resize", fitHeight);
	window.addEventListener("scroll", fitHeight, { passive: true });
});

onBeforeUnmount(() => {
	window.removeEventListener("resize", fitHeight);
	window.removeEventListener("scroll", fitHeight);
	document.getElementById("wholeMiddleArea")?.classList.remove("slideRight");
	store.viewSettings.historyHover = null;
});
</script>

<template>
	<div id="history" ref="panel" :aria-label="$t('panel.history')">
		<div class="historyHeading">
			<h2>{{ $t("panel.history") }}</h2>
			<button type="button" class="utilityClose" @click="close" :aria-label="$t('common.close')">×</button>
		</div>
		<div class="historyControls">
			<button type="button" class="actionsLineButton" :aria-pressed="!newestFirst" @click="newestFirst = !newestFirst">
				{{ newestFirst ? $t("panel.oldestFirst") : $t("panel.newestFirst") }}
			</button>
		</div>
		<ol>
			<template v-for="row in visibleRows" :key="row.index">
				<li v-if="row.heading" class="phaseHeading">{{ row.heading }}</li>
				<li
					class="log"
					:class="{ system: row.seat < 0, linked: row.pos != null, selectable: replaying, current: row.current }"
					:role="replaying ? 'button' : null"
					:tabindex="replaying ? 0 : null"
					:aria-current="row.current ? 'step' : null"
					@mouseenter="mark(row.pos)"
					@mouseleave="mark(null)"
					@click="seek(row)"
					@keydown.enter.prevent="seek(row)"
					@keydown.space.prevent="seek(row)"
				>
					<div v-if="row.time != null" class="historyTime">{{ timeLabel(row.time) }}</div>
					<div v-if="row.seat >= 0" class="historyPlayer">
						<span class="historySeat" :style="dynastyStyle(row.seat, 22)" aria-hidden="true"></span>
						<span class="historyPlayerName" :style="{ backgroundColor: playerColor(row.seat) }">{{ model.playerName(row.seat) }}</span>
					</div>
					<div class="line">
						<HistoryLine :parts="row.parts" />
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
	top: calc(var(--lbr-menu-height, 60px) + 2px);
	width: 450px;
	max-width: calc(100vw - 4px);
	height: calc(100vh - var(--lbr-menu-height, 60px) - 8px);
	max-height: calc(100vh - var(--lbr-menu-height, 60px) - 4px);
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
	justify-content: center;
	padding: 4px 0;
}
.historyControls .actionsLineButton {
	margin: 2px;
	padding: 4px 8px;
	font-size: 14px;
}
ol {
	list-style: none;
	padding: 0;
	margin: 0;
	font-size: 17px;
}
li.log {
	margin: 5px;
	padding: 4px;
	border: 1px solid #000;
	background-color: #d4eafd;
	line-height: 1.5;
}
.line {
	display: flex;
	align-items: flex-start;
	gap: 5px;
	padding: 1px 2px;
}
.historyTime {
	font-size: 0.8em;
	font-style: italic;
	opacity: 0.75;
}
.historyPlayer {
	display: flex;
	align-items: center;
	gap: 5px;
	margin: 2px 0;
}
.historySeat {
	flex: 0 0 auto;
	background-repeat: no-repeat;
	border-radius: 50%;
}
.historyPlayerName {
	padding: 1px 6px;
	border: 1px solid black;
	color: #fff;
	font-size: 0.9em;
	font-weight: bold;
	line-height: 1.4;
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
li.current {
	background: #e5f3ff;
	box-shadow: inset 3px 0 #177daf;
}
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
