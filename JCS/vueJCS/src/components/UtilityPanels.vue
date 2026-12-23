<script setup>
import { computed, ref, watch } from "vue";
import { autoText, historyLabel, noteText, rollText, seatColours } from "../labels.js";
import Dice from "./Dice.vue";
import { t } from "../protocol.js";

const props = defineProps({
	panel: String, notes: String, name: String, messages: Array, playerNames: Array,
	events: Array, historyError: String, historyLoading: Boolean, replayStep: Number,
	busy: Boolean, practice: Boolean, votes: Object, locale: String,
	request: Function, rewind: Function, turnError: String,
});
const emit = defineEmits(["close", "notes", "step", "preview"]);
const notesDraft = ref(props.notes);
const chatDraft = ref("");
const bugDraft = ref("");
const status = ref("");
const error = ref("");
const saving = ref(false);
const newestFirst = ref(true);
const orderedEvents = computed(() => newestFirst.value ? [...props.events].reverse() : props.events);
const dateFormat = new Intl.DateTimeFormat(props.locale || "en", { dateStyle: "short", timeStyle: "short" });

watch(() => props.panel, (panel) => {
	status.value = "";
	error.value = "";
	if (panel === "notes") notesDraft.value = props.notes;
});

function findReplayPosition() {
	document.querySelector("#history [aria-current='step']")?.scrollIntoView({ block: "center" });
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
		<section v-if="panel === 'chat'" id="wholeChat" class="utility side" :aria-label="t('Game chat')">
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

		<section v-else-if="panel === 'history'" id="history" class="utility side" :aria-label="t('History')">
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
			<button v-if="events.length > 1" type="button" class="actionsLineButton" @click="newestFirst = !newestFirst">
				{{ newestFirst ? t("Oldest first") : t("Newest first") }}
			</button>
			<ol v-if="events.length">
				<li v-for="event in orderedEvents" :key="event.step" class="log"
					:class="{ system: event.kind === 'start' || event.finished, currentReplay: replayStep === event.step }">
					<div class="entryHeading">
						<span v-if="event.seat != null" class="seatDot" :style="{ background: seatColours[event.seat] }"></span>
						<time v-if="event.time != null">{{ dateFormat.format(event.time * 1000) }}</time>
					</div>
					<a href="#" class="stepLink" :aria-current="replayStep === event.step ? 'step' : undefined" @click.prevent="replayStep != null ? emit('step', event.step) : emit('preview', event.step)">{{ historyLabel(event, (seat) => playerNames[seat]) }}</a>
					<div v-for="(roll, i) in event.rolls" :key="'r' + i" class="rollRow"><Dice :dice="roll.dice" /> {{ rollText(roll, false, event.rolls[i - 1], event.choice?.play) }}</div>
					<div v-for="(note, i) in event.notes" :key="'n' + i">{{ noteText(note) }}</div>
					<div v-if="event.auto">{{ autoText(event.auto, (seat) => playerNames[seat]) }}</div>
					<div v-if="event.finished">{{ event.winner == null ? t("Game over") : t("Winner") + " · " + playerNames[event.winner] }}</div>
				</li>
			</ol>
		</section>

		<section v-else-if="panel === 'notes'" id="notesBox" class="utility centred" :aria-label="t('Notes')">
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

		<section v-else-if="panel === 'bug'" id="bugReport" class="utility centred" :aria-label="t('Bug report')">
			<div class="utilityHeading">
				<h2>{{ t("Bug report") }}</h2><button type="button" class="utilityClose" @click="emit('close')" :aria-label="t('Close')">×</button>
			</div>
			<form @submit.prevent="submit('bug', bugDraft.trim())">
				<textarea v-model="bugDraft" rows="6" maxlength="5000" :aria-label="t('Describe the bug')"></textarea>
				<div><button type="submit" class="actionsLineButton" :disabled="saving || !bugDraft.trim()">{{ t("Send bug report") }}</button></div>
			</form>
			<p v-if="status" role="status">{{ status }}</p><p v-if="error" class="errorText" role="alert">{{ error }}</p>
		</section>

		<section v-else-if="panel === 'rewind'" class="utility centred" :aria-label="t('Game options')">
			<div class="utilityHeading">
				<h2>{{ t("Rewind") }}</h2>
				<button type="button" class="utilityClose" @click="emit('close')" :aria-label="t('Close')">×</button>
			</div>
			<p v-if="turnError" class="errorText" role="alert">{{ turnError }}</p>
			<p>{{ t("Restore the previous position when a rewind point is available.") }}</p>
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
.utility { position: fixed; top: var(--menu-height, 60px); z-index: 4; margin: 0; border: 2px solid black; background: #d4eafd; max-height: calc(100dvh - var(--menu-height, 60px)); overflow: auto; }
#wholeChat, #history { top: var(--game-panel-top, 60px); max-height: calc(100dvh - var(--game-panel-top, 60px)); }
.side { left: 0; width: min(450px, 100vw); padding: 0 8px 8px; }
.centred { left: 50%; transform: translateX(-50%); width: min(800px, 100vw); text-align: center; padding-bottom: 8px; background: lightblue; }
.utilityHeading { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 0 8px; border-bottom: 1px solid #adc2d0; background: inherit; position: sticky; top: 0; }
.utilityHeading h2 { font-size: 20px; margin: 10px 0; }
.utilityClose { border: 0; background: none; font-size: 26px; cursor: pointer; }
#chatBox { text-align: center; padding-top: 8px; }
textarea { width: 90%; resize: vertical; font: inherit; }
.centred textarea { margin-top: 10px; }
.chatentry, .log { border: 1px solid black; padding: 5px; margin: 5px 0; overflow-wrap: anywhere; }
.entryHeading { display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid #777; margin-bottom: 5px; }
.author { background: var(--player, #555); color: white; padding: 1px 5px; font-weight: bold; }
time { font-size: 12px; font-style: italic; }
.messageBody { white-space: pre-wrap; }
ol { padding: 0; margin: 0; list-style: none; }
.log time { margin-left: auto; }
.seatDot { width: 12px; height: 12px; border: 1px solid #fff; border-radius: 50%; }
.rollRow { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; font-size: 13px; }
.stepLink { color: inherit; text-decoration: none; cursor: pointer; }
.stepLink:hover { text-decoration: underline dotted; }
.log a[aria-current] { font-weight: bold; }
.log.currentReplay { box-shadow: inset 3px 0 #177daf; background: #e5f3ff; }
.replayHint { display: flex; flex-wrap: wrap; justify-content: center; align-items: center; gap: 8px; font-size: 14px; }
.replayHint .actionsLineButton { margin: 0; padding: 3px 8px; font-size: 13px; }
.system { background: #303030; color: white; font-weight: bold; }
.voteChoice { margin: 8px 12px; }
.panel-enter-active, .panel-leave-active { transition: opacity .2s; }
.panel-enter-from, .panel-leave-to { opacity: 0; }
@media (prefers-reduced-motion: reduce) { .panel-enter-active, .panel-leave-active { transition: none; } }
</style>
