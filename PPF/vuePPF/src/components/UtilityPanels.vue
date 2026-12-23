<script setup>
import { computed, nextTick, ref, watch } from "vue";
import { empireName, historyIcon, historyLabel, readable, seatColours } from "../labels.js";
import { readableTextColour } from "@common/statusBannerLabels.js";
import { icons, cardArt, backURL } from "../art.js";
import { t, tf } from "../protocol.js";

const props = defineProps({
	view: { type: Object, default: null },
	panel: String, notes: String, name: String, messages: Array, playerNames: { type: Array, default: () => [] },
	events: { type: Array, default: () => [] }, historyError: String, historyLoading: Boolean, replayStep: Number,
	busy: Boolean, practice: Boolean, votes: Object, locale: String,
	request: Function, rewind: Function, turnError: String,
	finished: Boolean, gameName: String, iconBase: String,
});
const emit = defineEmits(["close", "notes", "step", "preview", "peek"]);
const notesDraft = ref(props.notes);
const chatDraft = ref("");
const bugDraft = ref("");
const status = ref("");
const error = ref("");
const saving = ref(false);
const utility = ref(null);
let opener = null;
const newestFirst = ref(true);
const dateFormat = new Intl.DateTimeFormat(props.locale || "en", { dateStyle: "short", timeStyle: "short" });

function findReplayPosition() {
	document.querySelector("#history [aria-current='step']")?.scrollIntoView({ block: "center" });
}

const signed = (amount) => (amount > 0 ? "+" : "−") + Math.abs(amount);

function historyTimestamp(seconds) {
	const date = new Date(Number(seconds) * 1000);
	const pad = (value) => String(value).padStart(2, "0");
	return `${pad(date.getDate())}/${pad(date.getMonth() + 1)} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function fullTimestamp(seconds) {
	return dateFormat.format(Number(seconds) * 1000);
}

const plainName = (seat) => {
	if (seat == null) return "";
	if (seat === 255 || seat < 0) return t("admin");
	return props.playerNames[seat] ?? `${t("Seat")} ${seat + 1}`;
};
const departedSeats = computed(() => {
	const seats = new Set();
	for (const event of props.events) {
		if (event.kind === "resign" || event.kind === "kickout") seats.add(event.seat);
	}
	return seats;
});
const seatLabel = (seat) => {
	if (seat == null) return "";
	if (seat === 255 || seat < 0) return t("admin");
	const name = plainName(seat);
	return departedSeats.value.has(seat) ? `${name} (L)` : name;
};
const seatStyle = (seat) => {
	const colour = seatColours[seat] ?? "#555555";
	return { backgroundColor: colour, color: readableTextColour(colour) };
};

function actionIcon(event) {
	const key = historyIcon(event.kind, event.choice);
	return key === "back" ? backURL : key ? icons[key] : null;
}

function makeRow(event) {
	const label = historyLabel(event, props.view, seatLabel);
	const time = event.time != null ? historyTimestamp(event.time) : "";
	const fullTime = event.time != null ? fullTimestamp(event.time) : "";
	const boundary = ["rewind", "resign", "kickout"].includes(event.kind) ||
		(event.kind === "turn" && event.choice === "done");
	const player = event.seat == null ? "" : seatLabel(event.seat);
	return {
		key: `step-${event.step}`,
		step: event.step,
		event,
		label,
		boundary,
		finished: !!event.finished,
		player,
		playerStyle: event.seat != null && event.seat >= 0 && event.seat < seatColours.length ? seatStyle(event.seat) : {},
		time,
		fullTime,
		title: fullTime ? `${label} · ${fullTime}` : label,
		aria: `${player ? player + " · " : ""}${label}${fullTime ? " · " + fullTime : ""}`,
	};
}

const finalRow = computed(() => {
	if (!props.view?.over || !props.view.standings?.length) return null;
	const scores = props.view.standings.map((standing) => {
		const name = seatLabel(standing.seat);
		return {
			seat: standing.seat,
			name: standing.left && !name.endsWith(" (L)") ? `${name} (L)` : name,
			left: !!standing.left || departedSeats.value.has(standing.seat),
			points: standing.points,
			style: standing.seat >= 0 && standing.seat < seatColours.length ? seatStyle(standing.seat) : {},
		};
	});
	const label = t("Final scores");
	return {
		key: "final-scores",
		final: true,
		label,
		scores,
		aria: `${label}: ${scores.map((score) => `${score.name} ${score.points}`).join(", ")}`,
	};
});

const historyRows = computed(() => {
	const rows = [{
		key: "welcome",
		welcome: true,
		title: props.gameName ? tf("Welcome to {0}", props.gameName) : t("Welcome"),
		players: props.playerNames.map((name, seat) => ({
			seat,
			name: plainName(seat),
			style: seatStyle(seat),
		})).filter((player) => player.name),
	}];
	for (const event of props.events) {
		if (event.kind === "start") continue;
		rows.push(makeRow(event));
	}
	if (finalRow.value) rows.push(finalRow.value);
	return newestFirst.value ? [...rows].reverse() : rows;
});

function seek(step) {
	if (step == null) return;
	if (props.replayStep != null) emit("step", step);
	else emit("preview", step);
}

function peekFace(entry, name) {
	emit("peek", entry?.face ? { ...entry.face, name } : null);
}

function voteEntries(topic) {
	return Object.entries(props.votes?.[topic] ?? {});
}
const voteCount = (topic) => voteEntries(topic).filter(([, voted]) => voted).length;
const voteTotal = (topic) => voteEntries(topic).length;
const voteNames = (topic) => voteEntries(topic).filter(([, voted]) => voted).map(([player]) => player).join(", ");

watch(() => props.panel, async (panel, previousPanel) => {
	status.value = "";
	error.value = "";
	if (panel === "notes") notesDraft.value = props.notes;
	if (!panel) {
		opener?.focus();
		opener = null;
		return;
	}
	if (!previousPanel || !utility.value?.contains(document.activeElement)) opener = document.activeElement;
	await nextTick();
	if (props.panel === panel) utility.value?.querySelector("button, textarea, a[href]")?.focus();
});

async function submit(kind, value) {
	saving.value = true;
	status.value = "";
	error.value = "";
	try {
		const message = await props.request(kind, value);
		if (kind === "notes") emit("notes", value);
		if (kind === "chat") chatDraft.value = "";
		if (kind === "bug") bugDraft.value = "";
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
		<section v-if="panel === 'chat'" ref="utility" id="wholeChat" class="utility side" :aria-label="t('Game chat')" @keydown.esc.stop="emit('close')">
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
						<span class="author" :style="{ '--player': seatColours[playerNames.indexOf(author)], color: readableTextColour(seatColours[playerNames.indexOf(author)]) }">{{ author }}</span>
						<time>{{ dateFormat.format(time * 1000) }}</time>
					</div>
					<div class="messageBody">{{ text }}</div>
				</div>
			</div>
		</section>

		<section v-else-if="panel === 'history'" ref="utility" id="history" class="utility side" :aria-label="t('History')" @keydown.esc.stop="emit('close')">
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
			<div id="historyMainDiv" role="list">
				<template v-for="row in historyRows" :key="row.key">
					<div v-if="row.welcome" class="historyWelcome" role="listitem" :aria-label="row.title">
						<span class="historyWelcomeTitle">{{ row.title }}</span>
						<span class="historyWelcomePlayers">
							<span v-for="player in row.players" :key="player.seat" class="historyWelcomePlayer" :style="player.style">{{ player.name }}</span>
						</span>
					</div>
					<div v-else-if="row.final" class="historyFinal" role="listitem" :aria-label="row.aria">
						<span class="historyTurnLabel">{{ row.label }}</span>
						<span class="historyScores">
							<span v-for="score in row.scores" :key="score.seat" class="historyScore">
								<span class="historyPlayer" :style="score.style">{{ score.name }}</span>
								<b class="historyCount">{{ score.points }}</b>
							</span>
						</span>
					</div>
					<a v-else :href="'#'" class="historyRow" :class="{ historyTurn: row.boundary, system: row.boundary, currentReplay: replayStep === row.step }"
						role="listitem" :aria-current="replayStep === row.step ? 'step' : undefined" :aria-label="row.aria" :title="row.title"
						@click.prevent="seek(row.step)" @keydown.space.prevent="seek(row.step)">
						<span v-if="row.player" class="historyPlayer" :style="row.playerStyle">{{ row.player }}</span>
						<span v-if="row.boundary" class="historyTurnLabel">{{ row.label }}</span>
						<span v-else class="historyParts">
							<img v-if="row.event.face" :src="cardArt(row.event.face)" alt="" class="rowCard" loading="lazy" decoding="async"
								@mouseenter="peekFace(row.event, row.event.card)" @mouseleave="peekFace(null)" />
							<img v-else-if="actionIcon(row.event)" :src="actionIcon(row.event)" alt="" class="rowIcon" />
							<template v-if="row.event.rupees?.length">
								<span v-for="(amount, seat) in row.event.rupees" v-show="amount" :key="'r' + seat" class="changeChip">
									<span class="seatMarker" :style="{ backgroundColor: seatColours[seat] }" aria-hidden="true"></span>
									<b class="rupee">{{ signed(amount) }}</b>
								</span>
							</template>
							<img v-if="row.event.regime" :src="icons['suit-' + row.event.regime]" class="rowIcon" alt="" :title="t(readable(row.event.regime))" />
							<template v-for="change in row.event.loyalty ?? []" :key="'l' + change.seat">
								<span class="changeChip">
									<span class="seatMarker" :style="{ backgroundColor: seatColours[change.seat] }" aria-hidden="true"></span>
									<img :src="icons['faction-' + change.empire]" class="rowIcon" alt="" :title="empireName(change.empire)" />
								</span>
							</template>
							<template v-for="(entry, i) in row.event.discarded ?? []" :key="'d' + i">
								<span class="marketCard" :class="{ topple: entry.topple }" :title="entry.name">
									<img v-if="entry.face" :src="cardArt(entry.face)" alt="" loading="lazy" decoding="async"
										@mouseenter="peekFace(entry, entry.name)" @mouseleave="peekFace(null)" />
									<template v-else>{{ entry.name }}</template>
								</span>
							</template>
							<template v-for="(entry, i) in row.event.drawn ?? []" :key="'n' + i">
								<span class="marketCard" :class="{ topple: entry.topple }" :title="entry.name">
									<img v-if="entry.face" :src="cardArt(entry.face)" alt="" loading="lazy" decoding="async"
										@mouseenter="peekFace(entry, entry.name)" @mouseleave="peekFace(null)" />
									<template v-else>{{ entry.name }}</template>
								</span>
							</template>
							<span v-if="row.event.events?.includes('purge')" class="historyActionLabel">{{ t("Purge") }}</span>
						</span>
						<span v-if="row.time" class="historyTime" :title="row.fullTime">{{ row.time }}</span>
					</a>
				</template>
			</div>
		</section>

		<section v-else-if="panel === 'notes'" ref="utility" id="notesBox" class="utility centred" :aria-label="t('Notes')" @keydown.esc.stop="emit('close')">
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

		<section v-else-if="panel === 'bug'" ref="utility" id="bugReport" class="utility centred" :aria-label="t('Bug report')" @keydown.esc.stop="emit('close')">
			<div class="utilityHeading">
				<h2>{{ t("Bug report") }}</h2><button type="button" class="utilityClose" @click="emit('close')" :aria-label="t('Close')">×</button>
			</div>
			<form @submit.prevent="submit('bug', bugDraft.trim())">
				<textarea v-model="bugDraft" rows="6" maxlength="5000" :aria-label="t('Describe the bug')"></textarea>
				<div><button type="submit" class="actionsLineButton" :disabled="saving || !bugDraft.trim()">{{ t("Send bug report") }}</button></div>
			</form>
			<p v-if="status" role="status">{{ status }}</p><p v-if="error" class="errorText" role="alert">{{ error }}</p>
		</section>

		<section v-else-if="panel === 'rewind'" ref="utility" id="rewindPanel" class="utility rewindPanel" role="dialog" :aria-label="t('Rewind')" @keydown.esc.stop="emit('close')">
			<div class="utilityHeading">
				<h2>{{ t("Rewind") }}</h2>
				<button type="button" class="utilityClose" @click="emit('close')" :aria-label="t('Close')">×</button>
			</div>
			<p>{{ t("Any player can rewind the game to an earlier position.") }}</p>
			<p class="rewindCaution">{{ t("Hidden information may already have been revealed, and rewinding can undo moves made after seeing it.") }}</p>
			<p>{{ t("Rewind restores the previous position when a rewind point is available.") }}</p>
			<p v-if="turnError" class="errorText" role="alert">{{ turnError }}</p>
			<button type="button" class="topMenuItem" :disabled="busy" @click="rewind">
				<img v-if="iconBase" :src="iconBase + 'icon-rewind.svg'" alt="" />
				<span>{{ t("Rewind") }}</span>
			</button>
			<template v-if="!practice && !finished">
				<hr />
				<div v-for="(label, topic) in { delete_game_votes: t('Delete game'), stats_exclude_votes: t('Exclude game from statistics') }" :key="topic" class="voteBlock">
					<p>{{ label }} · {{ voteCount(topic) }} / {{ voteTotal(topic) }}</p>
					<p v-if="voteNames(topic)" class="voteNames">{{ voteNames(topic) }}</p>
					<button v-if="!votes?.[topic]?.[name]" type="button" class="actionsLineButton" :disabled="saving || busy" @click="submit('vote', topic)">{{ t("Cast vote") }}</button>
					<p v-else class="voteRecorded">{{ t("Your vote is recorded.") }}</p>
				</div>
			</template>
			<p v-if="status" role="status">{{ status }}</p><p v-if="error" class="errorText" role="alert">{{ error }}</p>
		</section>
	</Transition>
</template>

<style scoped>
.utility { position: fixed; top: var(--menu-height, 60px); z-index: 4; margin: 0; border: 2px solid black; background: #d4eafd; max-height: calc(100dvh - var(--menu-height, 60px)); overflow: auto; }
#wholeChat, #history { top: var(--game-panel-top, 60px); max-height: calc(100dvh - var(--game-panel-top, 60px)); }
.side { left: 0; width: min(450px, 100vw); padding: 0 8px 8px; }
.centred { left: 50%; transform: translateX(-50%); width: min(800px, 100vw); text-align: center; padding-bottom: 8px; background: lightblue; }
.utilityHeading { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 0 8px; border-bottom: 1px solid #adc2d0; background: inherit; position: sticky; top: 0; }
.utilityHeading h2 { font-size: 20px; margin: 10px 0; }
.utilityClose { border: 0; background: none; color: inherit; font-size: 26px; cursor: pointer; }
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
#historyToggleDiv input:focus-visible + .slider { outline: 2px solid #177daf; outline-offset: 2px; }
#historyMainDiv { display: flex; flex-direction: column; gap: 4px; margin-top: 4px; }
.historyRow { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; min-height: 40px; padding: 2px 6px; border: 1px solid #4d6f8b; border-radius: 3px; background: #eaf5ff; color: inherit; text-decoration: none; cursor: pointer; text-align: left; }
.historyRow:hover { outline: 1px solid #177daf; }
.historyRow:focus-visible { outline: 2px solid #177daf; outline-offset: 1px; }
.historyRow.currentReplay { box-shadow: inset 3px 0 #177daf; background: #e5f3ff; }
.historyPlayer { display: inline-block; max-width: 130px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 0 0 auto; padding: 0 6px; border: 1px solid #222; border-radius: 3px; font-size: 13px; font-weight: bold; line-height: 20px; }
.historyParts { display: flex; flex-wrap: wrap; align-items: center; gap: 2px 4px; flex: 1; min-width: 0; }
.historyTime { margin-left: auto; font-size: 12px; color: #444; white-space: nowrap; }
.rowCard { height: 38px; width: auto; border: 1px solid #555; border-radius: 2px; object-fit: contain; }
.rowIcon { height: 24px; width: auto; object-fit: contain; }
.changeChip { display: inline-flex; align-items: center; gap: 2px; }
.marketCard { display: inline-flex; align-items: center; gap: 3px; padding: 1px; font-size: 11px; font-weight: 600; }
.marketCard img { height: 32px; width: auto; border-radius: 2px; }
.marketCard.topple { padding: 1px 6px; border-radius: 3px; background: #8a3b2a; color: #fff; }
.historyActionLabel { font-size: 13px; font-weight: bold; }
.historyTurn { background: #202020; color: #fff; border-color: #202020; }
.historyTurn .historyTime { color: #cfcfcf; }
.historyTurn .historyPlayer { border-color: #fff; }
.historyTurnLabel { flex: 1; text-align: center; font-size: 14px; font-weight: bold; }
.historyWelcome { display: flex; flex-direction: column; justify-content: center; gap: 4px; padding: 6px 8px; border-radius: 4px; background: #202020; color: #fff; text-align: center; }
.historyWelcomeTitle { font-size: 14px; font-weight: bold; }
.historyWelcomePlayers { display: flex; flex-wrap: wrap; justify-content: center; gap: 6px; }
.historyWelcomePlayer { padding: 0 6px; border: 1px solid #fff; border-radius: 3px; font-size: 13px; font-weight: bold; line-height: 20px; }
.historyFinal { display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 4px 8px; padding: 5px 8px; border-radius: 4px; background: #202020; color: #fff; }
.historyScores { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; }
.historyScore { display: inline-flex; align-items: center; gap: 3px; }
.historyCount { font-size: 16px; }
.rupee { display: inline-grid; place-items: center; min-width: 1.5em; height: 1.5em; padding: 0 2px; border-radius: 50%; border: 1px solid #4a4a4a; background: #fff; color: #222; font-weight: 700; font-size: 12px; line-height: 1; }

/* Rewind panel and votes (pinned under the header, black like the site donors). */
#rewindPanel { position: fixed; top: calc(var(--game-panel-top, 60px) + 4px); left: 10px; width: 400px; max-width: calc(100vw - 4px); max-height: calc(100vh - var(--game-panel-top, 60px) - 20px); z-index: 10000; padding: 5px; background: black; color: white; border: 1px solid white; font-size: 16px; text-align: center; overflow-y: auto; }
#rewindPanel .utilityHeading { border-bottom-color: #666; }
#rewindPanel .utilityClose { color: white; }
#rewindPanel .rewindCaution { color: #ffd27a; }
#rewindPanel hr { border: 0; border-top: 1px solid white; margin: 8px 0; }
#rewindPanel .topMenuItem { display: flex; flex-direction: column; align-items: center; justify-content: center; min-width: 62px; height: 55px; margin: 4px auto; border: 0; border-radius: 5px; background: transparent; color: white; font: bold 16px Arial, sans-serif; cursor: pointer; }
#rewindPanel .topMenuItem:hover { color: lightblue; }
#rewindPanel .topMenuItem:disabled { opacity: .5; cursor: default; }
#rewindPanel .topMenuItem img { width: 38px; height: 38px; }
#rewindPanel .topMenuItem span { display: block; font-size: 14px; font-weight: bold; }
#rewindPanel .errorText { color: lightcoral; background: #300; }
.voteBlock { margin: 8px 0; font-size: 14px; }
.voteBlock p { margin: 4px 0; }
.voteNames { font-size: 12px; opacity: .85; }
.voteRecorded { font-style: italic; }
</style>
