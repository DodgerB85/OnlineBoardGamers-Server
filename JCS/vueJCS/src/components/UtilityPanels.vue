<script setup>
import { computed, ref, watch } from "vue";
import { readableTextColour } from "@common/statusBannerLabels.js";
import { buildHistoryRows } from "../history.js";
import { seatColours } from "../labels.js";
import { back, familyPiece, firmBack, firmCard, lawCard, londonCard, luxuryCard, officeCard, shipyardCard, workshopCard } from "../cardArt.js";
import Dice from "./Dice.vue";
import { t } from "../protocol.js";

const props = defineProps({
	view: { type: Object, default: null },
	panel: String, notes: String, name: String, messages: Array, playerNames: { type: Array, default: () => [] },
	events: { type: Array, default: () => [] }, historyError: String, historyLoading: Boolean, replayStep: Number,
	busy: Boolean, practice: Boolean, votes: Object, locale: String,
	request: Function, rewind: Function, turnError: String,
	gameName: String, missing: { type: Array, default: () => [] },
});
const emit = defineEmits(["close", "notes", "step", "preview"]);
const notesDraft = ref(props.notes);
const chatDraft = ref("");
const status = ref("");
const error = ref("");
const saving = ref(false);
const newestFirst = ref(true);
const historyRows = computed(() => buildHistoryRows({
	events: props.events, view: props.view, playerNames: props.playerNames, gameName: props.gameName,
	missing: props.missing, newestFirst: newestFirst.value, locale: props.locale,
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
const dateFormat = new Intl.DateTimeFormat(props.locale || "en", { dateStyle: "short", timeStyle: "short" });

watch(() => props.panel, (panel) => {
	status.value = "";
	error.value = "";
	if (panel === "notes") notesDraft.value = props.notes;
});

function findReplayPosition() {
	document.querySelector("#history [aria-current='step']")?.scrollIntoView({ block: "center" });
}

function seek(step) {
	if (step == null) return;
	if (props.replayStep != null) emit("step", step);
	else emit("preview", step);
}

function keepFocusInside(event) {
	const root = event.currentTarget;
	const items = [...root.querySelectorAll('a[href], button:not([disabled]), textarea, input, select, [tabindex="0"]')]
		.filter((element) => element.offsetParent !== null);
	if (!items.length) return event.preventDefault();
	const first = items[0], last = items.at(-1);
	if (event.shiftKey && document.activeElement === first) {
		event.preventDefault();
		last.focus();
	} else if (!event.shiftKey && document.activeElement === last) {
		event.preventDefault();
		first.focus();
	}
}

const voteTopics = computed(() => [
	{ topic: "stats_exclude_votes", intro: t("If all players agree, this game can be excluded from the stats (won't count towards wins/losses)"), button: t("Vote to Exclude Game from Stats") },
	{ topic: "delete_game_votes", intro: t("If all players agree, this game will be deleted"), button: t("Vote to Delete Game") },
]);

async function submit(kind, value) {
	saving.value = true;
	status.value = "";
	error.value = "";
	try {
		const message = await props.request(kind, value);
		if (kind === "notes") emit("notes", value);
		if (kind === "chat") chatDraft.value = "";
		status.value = message ?? "";
	} catch (failure) {
		error.value = failure.message;
	} finally {
		saving.value = false;
	}
}
</script>

<template>
	<Transition name="panel">
		<section v-if="panel === 'chat'" id="wholeChat" class="utility side" :aria-label="t('Game chat')" role="dialog" aria-modal="true" tabindex="-1" @keydown.esc.stop="emit('close')" @keydown.tab="keepFocusInside">
			<div class="utilityHeading">
				<span>{{ name }}</span><h2>{{ t("Chat") }}</h2>
				<button type="button" class="utilityClose" @click="emit('close')" :aria-label="t('Close')">×</button>
			</div>
			<form id="chatBox" @submit.prevent="submit('chat', chatDraft.trim())">
				<p v-if="error" class="errorText" role="alert">{{ error }}</p>
				<textarea v-model="chatDraft" rows="5" maxlength="2000" :aria-label="t('Chat message')"></textarea>
				<div><button type="submit" class="actionsLineButton" :disabled="saving || !chatDraft.trim()">{{ t("Send") }}</button></div>
			</form>
			<div id="messageList">
				<div class="chatentry" v-for="([author, time, text], i) in messages" :key="i">
					<div class="entryHeading">
						<span class="author" :style="{ '--player': seatColours[playerNames.indexOf(author)] }">{{ author }}</span>
						<time>{{ dateFormat.format(time * 1000) }}</time>
					</div>
					<div class="messageBody">{{ text }}</div>
				</div>
			</div>
		</section>

		<section v-else-if="panel === 'history'" id="history" class="utility side" :aria-label="t('History')" role="dialog" aria-modal="true" tabindex="-1" @keydown.esc.stop="emit('close')" @keydown.tab="keepFocusInside">
			<div class="utilityHeading">
				<h2>{{ t("History") }}</h2>
				<button type="button" class="utilityClose" @click="emit('close')" :aria-label="t('Close')">×</button>
			</div>
			<p v-if="historyError" class="errorText" role="alert">{{ historyError }}</p>
			<p v-if="historyLoading && !events.length" role="status">{{ t("Loading history…") }}</p>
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
			<ol id="historyMainDiv">
				<li v-for="row in historyRows" :key="row.key" class="historyItem">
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
					<a v-else :href="'#'" class="historyRow" :class="{ historyTurn: row.boundary, system: row.boundary, finished: row.finished, currentReplay: replayStep === row.step }"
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
		</section>

		<section v-else-if="panel === 'notes'" id="notesBox" class="utility centred" :aria-label="t('Notes')" role="dialog" aria-modal="true" tabindex="-1" @keydown.esc.stop="emit('close')" @keydown.tab="keepFocusInside">
			<div class="utilityHeading">
				<h2>{{ t("Notes") }}</h2><button type="button" class="utilityClose" @click="emit('close')" :aria-label="t('Close')">×</button>
			</div>
			<p>{{ t("Only you can see these notes. They are saved with the game.") }}</p>
			<form @submit.prevent="submit('notes', notesDraft)">
				<textarea v-model="notesDraft" rows="10" maxlength="5000" :aria-label="t('Private notes')"></textarea>
				<div>
					<button type="submit" class="actionsLineButton" :disabled="saving">{{ t("Save") }}</button>
					<button type="button" class="actionsLineButton" :disabled="saving" @click="notesDraft = ''">{{ t("Clear") }}</button>
				</div>
			</form>
			<p v-if="status" role="status">{{ status }}</p><p v-if="error" class="errorText" role="alert">{{ error }}</p>
		</section>

		<section v-else-if="panel === 'rewind'" class="utility centred" :aria-label="t('Game options')" role="dialog" aria-modal="true" tabindex="-1" @keydown.esc.stop="emit('close')" @keydown.tab="keepFocusInside">
			<div class="utilityHeading">
				<h2>{{ t("Rewind") }}</h2>
				<button type="button" class="utilityClose" @click="emit('close')" :aria-label="t('Close')">×</button>
			</div>
			<p v-if="turnError" class="errorText" role="alert">{{ turnError }}</p>
			<p>{{ t("Restore the previous saved position for everyone. Any player can rewind; hidden information already revealed cannot be rewound.") }}</p>
			<button type="button" class="actionsLineButton" :disabled="busy" @click="rewind">{{ t("Rewind") }}</button>
			<template v-if="!practice">
				<hr />
				<div v-for="v in voteTopics" :key="v.topic" class="voteChoice">
					{{ v.intro }}<br />
					{{ t("Votes") }}: {{ Object.values(votes[v.topic]).filter(Boolean).length }} - {{ t("Players") }}: {{ Object.keys(votes[v.topic]).filter((p) => votes[v.topic][p]).join(", ") }}<br />
					<button v-if="!votes[v.topic][name]" type="button" class="actionsLineButton" :disabled="saving || busy" @click="submit('vote', v.topic)">{{ v.button }}</button>
				</div>
			</template>
			<p v-if="status" role="status">{{ status }}</p><p v-if="error" class="errorText" role="alert">{{ error }}</p>
		</section>
	</Transition>
</template>

<style scoped>
.utility { position: fixed; top: var(--game-panel-top, 60px); z-index: 4; margin: 0; border: 2px solid black; background: #d4eafd; max-height: calc(100dvh - var(--game-panel-top, 60px)); overflow: auto; }
#wholeChat, #history { top: var(--game-panel-top, 60px); max-height: calc(100dvh - var(--game-panel-top, 60px)); }
.side { left: 0; width: min(450px, 100vw); padding: 0 8px 8px; }
.centred { left: 50%; transform: translateX(-50%); width: min(800px, 100vw); text-align: center; padding-bottom: 8px; background: lightblue; }
.utilityHeading { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 0 8px; border-bottom: 1px solid #adc2d0; background: inherit; position: sticky; top: 0; }
.utilityHeading h2 { font-size: 20px; margin: 10px 0; }
.utilityClose { border: 0; background: none; font-size: 26px; cursor: pointer; }
#chatBox { text-align: center; padding-top: 8px; }
textarea { width: 90%; resize: vertical; font: inherit; }
.centred textarea { margin-top: 10px; }
.chatentry { border: 1px solid black; padding: 5px; margin: 5px 0; overflow-wrap: anywhere; }
.entryHeading { display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid #777; margin-bottom: 5px; }
.author { background: var(--player, #555); color: white; padding: 1px 5px; font-weight: bold; }
time { font-size: 12px; font-style: italic; }
.messageBody { white-space: pre-wrap; }
.replayHint { display: flex; flex-wrap: wrap; justify-content: center; align-items: center; gap: 8px; font-size: 14px; }
.replayHint .actionsLineButton { margin: 0; padding: 3px 8px; font-size: 13px; }
.voteChoice { margin: 8px 12px; }
.panel-enter-active, .panel-leave-active { transition: opacity .2s; }
.panel-enter-from, .panel-leave-to { opacity: 0; }
@media (prefers-reduced-motion: reduce) { .panel-enter-active, .panel-leave-active { transition: none; } }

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
</style>
