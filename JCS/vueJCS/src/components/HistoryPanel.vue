<script setup>
import { computed, nextTick, reactive, ref } from "vue";
import { readableTextColour } from "@common/statusBannerLabels.js";
import { buildHistoryRows, groupHistory } from "../history.js";
import { readable, seatColours } from "../labels.js";
import { back, familyPiece, firmBack, firmCard, lawCard, londonCard, luxuryCard, officeCard, shipyardCard, workshopCard } from "../cardArt.js";
import Dice from "./Dice.vue";
import { t } from "../protocol.js";

// The moves by turn and phase, with a search. A click glows the move's board targets, or jumps there while replaying.
const props = defineProps({
	view: { type: Object, default: null }, playerNames: { type: Array, default: () => [] },
	events: { type: Array, default: () => [] }, replayStep: Number, locale: String,
	gameName: String, missing: { type: Array, default: () => [] },
});
const emit = defineEmits(["step", "preview", "replayTurn"]);
const newestFirst = ref(true);
const historyRows = computed(() => buildHistoryRows({
	events: props.events, view: props.view, playerNames: props.playerNames, gameName: props.gameName,
	missing: props.missing, newestFirst: false, locale: props.locale,
}));
const seatStyle = (seat) => {
	const colour = seatColours[seat] ?? "#555555";
	return { backgroundColor: colour, color: readableTextColour(colour) };
};
function targetArt(key) {
	const [kind, a, b] = String(key).split(":");
	try {
		if (kind === "london") {
			const id = Number(a);
			return id >= 0 && id < 30 ? londonCard(id) : id >= 250 && id < 255 ? back("blackmail") : null;
		}
		if (kind === "law") {
			const id = Number(a);
			return Number.isInteger(id) && id >= 0 && id < 25 ? lawCard(id) : null;
		}
		if (kind === "ent") return a === "shipyard" ? shipyardCard(Number(b)) : a === "workshop" ? workshopCard() : a === "luxury" ? luxuryCard() : null;
		if (kind === "firm") {
			const seat = Number(a), firm = props.view?.firms?.[seat];
			return firm?.strategy && firm.strategy.zone !== 255 ? firmCard(seat, firm.strategy.zone) : firmBack(seat);
		}
		if (kind === "office") {
			const ix = Number(a);
			return Number.isInteger(ix) && ix >= 0 && ix < 17 ? officeCard(ix) : null;
		}
		if (kind === "seat") {
			const seat = Number(a);
			return Number.isInteger(seat) && seat >= 0 && seat < 6 ? familyPiece(seat, 0) : null;
		}
	} catch {
		return null;
	}
	return null;
}
const rowArt = computed(() => Object.fromEntries(historyRows.value.filter((row) => row.targets?.length).map((row) => {
	let art = null;
	for (const key of row.targets) { art = targetArt(key); if (art) break; }
	return [row.key, art];
}).filter(([, art]) => art)));

const search = ref("");
const groups = computed(() => groupHistory(historyRows.value, search.value));
const ordered = (list) => (newestFirst.value ? [...list].reverse() : list);
const matches = computed(() => groups.value.reduce((sum, group) => sum + (group.phases ?? []).reduce((n, part) => n + part.rows.length, 0), 0));
// Open: the turn and phase being replayed, else the latest; the reader toggles the others. A search opens every match.
const toggled = reactive(new Map());
const current = computed(() => {
	const turns = groups.value.filter((group) => group.phases);
	const at = props.replayStep == null ? null : turns.flatMap((turn) => turn.phases.map((part) => [turn, part])).find(([, part]) => part.rows.some((row) => row.step === props.replayStep));
	const turn = at?.[0] ?? (props.replayStep === 0 ? turns[0] : turns.at(-1));
	return [turn?.key, (at?.[1] ?? (props.replayStep === 0 ? turn?.phases[0] : turn?.phases.at(-1)))?.key];
});
const isOpen = (key) => !!search.value.trim() || (toggled.get(key) ?? current.value.includes(key));
const toggle = (key) => toggled.set(key, !isOpen(key));
function replayTurn(group) {
	toggled.set(group.key, true).set(group.phases[0].key, true);
	emit("replayTurn", group.step);
}

async function findReplayPosition() {
	search.value = "";
	toggled.clear();
	await nextTick();
	document.querySelector("#history [aria-current='step']")?.scrollIntoView({ block: "center" });
}

function seek(step) {
	if (step == null) return;
	if (props.replayStep != null) emit("step", step);
	else emit("preview", step);
}
</script>

<template>
	<p v-if="replayStep != null" class="replayHint">
		<span>{{ t("Replay Mode - click an entry to jump to that point in time") }}</span>
		<button type="button" class="actionsLineButton" @click="findReplayPosition">{{ t("Find current move") }}</button>
	</p>
	<div id="historyToggleDiv">
		<span class="textLabel">{{ t("Oldest first") }}</span>
		<label class="switch">
			<input type="checkbox" :checked="newestFirst" :aria-label="t('Newest first')" @change="newestFirst = $event.target.checked" />
			<span class="slider round"></span>
		</label>
		<span class="textLabel">{{ t("Newest first") }}</span>
	</div>
	<div class="historySearch">
		<input v-model="search" type="search" :placeholder="t('Search the history')" :aria-label="t('Search the history')" @keydown.esc.stop="search = ''" />
		<span v-if="search.trim()" role="status">{{ matches }} {{ matches === 1 ? t("match") : t("matches") }}</span>
	</div>
	<ol id="historyMainDiv">
		<li v-for="group in ordered(groups)" :key="group.key" class="historyItem">
			<template v-for="row in group.row ? [group.row] : []" :key="row.key">
				<div v-if="row.welcome" class="historyWelcome" :aria-label="row.title">
					<span class="historyWelcomeTitle">{{ row.title }}</span>
					<span class="historyWelcomePlayers">
						<span v-for="player in row.players" :key="player.seat" class="historyWelcomePlayer" :style="seatStyle(player.seat)">{{ player.name }}</span>
					</span>
				</div>
				<div v-else-if="row.final" class="historyFinal" :aria-label="row.aria">
					<span class="historyTurnLabel">{{ row.label }}</span>
					<span class="historyScores">
						<span v-for="score in row.scores" :key="score.seat" class="historyScore" :class="{ winner: score.place === 1 }">
							<span class="historyPlayer" :style="seatStyle(score.seat)">{{ score.name }}</span>
							<b class="historyCount">{{ score.points }}</b>
						</span>
					</span>
				</div>
			</template>
			<template v-if="group.phases">
				<div class="turnHeading">
					<button type="button" class="groupToggle" :aria-expanded="isOpen(group.key)" @click="toggle(group.key)"><span aria-hidden="true">{{ isOpen(group.key) ? "▾" : "▸" }}</span> {{ t("Turn") }} {{ group.turn }}</button>
					<button type="button" class="actionsLineButton" :aria-label="t('Replay this turn') + ': ' + group.turn" @click="replayTurn(group)">{{ t("Replay this turn") }}</button>
				</div>
				<div v-for="part in isOpen(group.key) ? ordered(group.phases) : []" :key="part.key" class="phaseGroup">
					<button type="button" class="groupToggle phaseHeading" :aria-expanded="isOpen(part.key)" @click="toggle(part.key)"><span aria-hidden="true">{{ isOpen(part.key) ? "▾" : "▸" }}</span> {{ t(readable(part.phase)) }} <small>{{ part.rows.length }}</small></button>
					<ol v-if="isOpen(part.key)" class="phaseRows">
						<li v-for="row in ordered(part.rows)" :key="row.key">
							<a :href="'#'" class="historyRow" :class="{ historyTurn: row.boundary, system: row.boundary, finished: row.finished, currentReplay: replayStep === row.step }"
								:aria-current="replayStep === row.step ? 'step' : undefined" :aria-label="row.aria" :title="row.title"
								@click.prevent="seek(row.step)" @keydown.space.prevent="seek(row.step)">
								<span v-if="row.player" class="historyPlayer" :style="seatStyle(row.playerSeat)">{{ row.player }}</span>
								<span v-if="row.boundary" class="historyTurnLabel">{{ row.label }}</span>
								<span v-else class="historyParts">
									<img v-if="rowArt[row.key]" :src="rowArt[row.key]" alt="" class="rowCard" loading="lazy" decoding="async" />
									<span class="historyActionLabel">{{ row.label }}</span>
									<span v-for="(roll, i) in row.rolls" :key="'r' + i" class="rollRow"><Dice :dice="roll.dice" /> {{ roll.text }}</span>
									<span v-for="(note, i) in row.notes" :key="'n' + i" class="historyNote">{{ note }}</span>
									<span v-if="row.auto" class="historyAuto">{{ row.auto }}</span>
								</span>
								<span v-if="row.time" class="historyTime" :title="row.fullTime">{{ row.time }}</span>
							</a>
						</li>
					</ol>
				</div>
			</template>
		</li>
	</ol>
</template>

<style scoped>
.replayHint .actionsLineButton { margin: 0; padding: 3px 8px; font-size: 13px; }
.replayHint { display: flex; flex-wrap: wrap; justify-content: center; align-items: center; gap: 8px; font-size: 14px; }
/* History: pinned boxed action rows with art and counts; labels stay in title/aria. */
#historyToggleDiv { display: flex; align-items: center; justify-content: center; gap: 8px; margin: 6px 0; font-size: 13px; }
#historyToggleDiv .switch { position: relative; display: inline-block; width: 60px; height: 34px; }
#historyToggleDiv .switch input { opacity: 0; width: 0; height: 0; }
#historyToggleDiv .slider { position: absolute; inset: 0; cursor: pointer; background: #2196f3; transition: 0.4s; border-radius: 34px; }
#historyToggleDiv .slider:before { position: absolute; content: ""; height: 26px; width: 26px; left: 4px; bottom: 4px; background: white; transition: 0.4s; border-radius: 50%; }
#historyToggleDiv input:checked + .slider:before { transform: translateX(26px); }
#historyToggleDiv input:focus-visible + .slider { outline: 3px solid #16649a; outline-offset: 2px; }
#historyMainDiv { display: flex; flex-direction: column; gap: 4px; padding: 0; margin: 4px 0 0; list-style: none; }
.historyItem { display: block; }
.historyRow { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; min-height: 40px; padding: 2px 6px; border: 1px solid #4d6f8b; border-radius: 3px; background: #eaf5ff; color: inherit; text-decoration: none; cursor: pointer; text-align: left; }
.historyRow:hover { outline: 1px solid #177daf; }
.historyRow:focus-visible { outline: 3px solid #16649a; outline-offset: 1px; }
.historyRow.currentReplay { box-shadow: inset 3px 0 #177daf; background: #e5f3ff; }
.historyPlayer { display: inline-block; max-width: 130px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 0 0 auto; padding: 0 6px; border: 1px solid #222; border-radius: 3px; font-size: 13px; font-weight: bold; line-height: 20px; }
.historyParts { display: flex; flex-wrap: wrap; align-items: center; gap: 2px 4px; flex: 1; min-width: 0; }
.historyActionLabel { flex: 1 1 100%; min-width: 0; overflow-wrap: anywhere; }
.rowCard { height: 38px; width: auto; border: 1px solid #555; border-radius: 2px; object-fit: contain; }
.historyTime { margin-left: auto; font-size: 12px; color: #444; white-space: nowrap; }
.historyRow .rollRow, .historyRow .historyNote, .historyRow .historyAuto { flex: 1 1 100%; }
.rollRow { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; font-size: 13px; }
.historyNote, .historyAuto { font-size: 12px; color: #334d62; }
.historyRow.historyTurn { background: #202020; color: #fff; border-color: #202020; }
.historyRow.historyTurn .historyTime { color: #cfcfcf; }
.historyRow.historyTurn .historyPlayer { border-color: #fff; }
.historyTurnLabel { flex: 1; text-align: center; font-size: 14px; font-weight: bold; }
.historyWelcome { display: flex; flex-direction: column; justify-content: center; gap: 4px; padding: 6px 8px; border-radius: 4px; background: #202020; color: #fff; text-align: center; }
.historyWelcomeTitle { font-size: 14px; font-weight: bold; }
.historyWelcomePlayers { display: flex; flex-wrap: wrap; justify-content: center; gap: 6px; }
.historyWelcomePlayer { padding: 0 6px; border: 1px solid #fff; border-radius: 3px; font-size: 13px; font-weight: bold; line-height: 20px; }
.historyFinal { display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 4px 8px; padding: 5px 8px; border-radius: 4px; background: #202020; color: #fff; }
.historyScores { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; }
.historyScore { display: inline-flex; align-items: center; gap: 3px; }
.historyScore.winner .historyCount { color: #ffe14a; }
.historyCount { font-size: 16px; }
.historySearch { display: flex; align-items: center; justify-content: center; gap: 8px; margin: 6px 0; font-size: 13px; }
.historySearch input { flex: 1; padding: 5px 8px; border: 1px solid #4d6f8b; border-radius: 4px; font: inherit; }
.turnHeading { display: flex; align-items: center; justify-content: space-between; padding: 0 6px 0 0; border-radius: 4px; background: #202020; color: #fff; }
.turnHeading .actionsLineButton { margin: 4px 0; padding: 2px 8px; font-size: 12px; }
.groupToggle { flex: 1; padding: 6px 8px; border: 0; background: none; color: inherit; font: bold 14px Arial, sans-serif; text-align: left; }
.phaseGroup { margin-top: 4px; }
.phaseHeading { width: 100%; padding: 4px 8px; border-radius: 3px; background: #b9d3e6; color: #171717; font-size: 13px; }
.phaseHeading small { font-weight: normal; }
.phaseRows { display: flex; flex-direction: column; gap: 4px; margin: 4px 0 0; padding: 0; list-style: none; }
</style>
