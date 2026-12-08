<script setup>
import { computed, ref, watch } from "vue";
import { decisionTitle, readable, seatColours } from "../labels.js";
import { t } from "../protocol.js";

const props = defineProps({
	panel: String, notes: String, name: String, messages: Array, playerNames: Array,
	events: Array, historyError: String, historyLoading: Boolean, replayLink: Function, replayStep: Number,
	busy: Boolean, practice: Boolean, votes: Object, locale: String,
	request: Function, rewind: Function, turnError: String,
});
const emit = defineEmits(["close", "notes"]);
const notesDraft = ref(props.notes);
const chatDraft = ref("");
const bugDraft = ref("");
const status = ref("");
const error = ref("");
const saving = ref(false);
const newestFirst = ref(true);
const orderedEvents = computed(() => newestFirst.value ? [...props.events].reverse() : props.events);
const dateFormat = new Intl.DateTimeFormat(props.locale || "en", { dateStyle: "short", timeStyle: "short" });

function historyLabel(row) {
	if (row.kind === "start") return t("Game started");
	if (row.kind === "rewind") return t("Rewound the game");
	if (row.kind === "resign") return t("Resigned");
	if (row.kind === "kickout") return t("Was kicked out");
	if (row.kind === "setupLoyalty") return t("Chose a starting loyalty");
	if (row.kind !== "turn") return decisionTitle(row.kind);
	if (row.choice == null) return t("Started an offer");
	if (row.choice === "done") return t("Ended turn");
	if (typeof row.choice === "string") return t(readable(row.choice));
	if (row.choice.ability) return t(readable(row.choice.ability.ability));
	return t(readable(Object.keys(row.choice)[0]));
}

function historyDetail(row) {
	if (row.card) return row.card;
	if (row.choice === "yes") return t("Yes");
	if (row.choice === "no") return t("No");
	if (row.choice?.player != null) return props.playerNames[row.choice.player];
	if (row.choice?.amount != null) return String(row.choice.amount);
	return "";
}

watch(() => props.panel, (panel) => {
	status.value = "";
	error.value = "";
	if (panel === "notes") notesDraft.value = props.notes;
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
			<button v-if="events.length > 1" type="button" class="actionsLineButton" @click="newestFirst = !newestFirst">
				{{ newestFirst ? t("Oldest first") : t("Newest first") }}
			</button>
			<ol v-if="events.length">
				<li v-for="event in orderedEvents" :key="event.step" class="log"
					:class="{ system: event.kind === 'start' || event.finished }">
					<div class="entryHeading">
						<span v-if="event.seat != null" class="author" :style="{ '--player': seatColours[event.seat] }">{{ playerNames[event.seat] }}</span>
						<time v-if="event.time != null">{{ dateFormat.format(event.time * 1000) }}</time>
					</div>
					<a :href="replayLink(event.step)" :aria-current="replayStep === event.step ? 'step' : undefined">{{ historyLabel(event) }}</a>
					<div v-if="historyDetail(event)">{{ historyDetail(event) }}</div>
					<div v-if="event.finished">{{ event.winner == null ? t("Game over") : t("Winner") + " · " + playerNames[event.winner] }}</div>
					<div v-else-if="event.events?.includes('purge')">{{ t("Purge") }}</div>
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

		<section v-else-if="panel === 'rewind' || panel === 'votes'" class="utility centred" :aria-label="t('Game options')">
			<div class="utilityHeading">
				<h2>{{ panel === "rewind" ? t("Rewind") : t("Votes") }}</h2>
				<button type="button" class="utilityClose" @click="emit('close')" :aria-label="t('Close')">×</button>
			</div>
			<template v-if="panel === 'rewind'">
				<p v-if="turnError" class="errorText" role="alert">{{ turnError }}</p>
				<p>{{ t("Restore the previous position when a rewind point is available.") }}</p>
				<button type="button" class="actionsLineButton" :disabled="busy" @click="rewind">{{ t("Rewind") }}</button>
			</template>
			<div v-if="!practice" class="voteChoices">
				<div v-for="(label, topic) in { delete_game_votes: t('Delete game'), stats_exclude_votes: t('Exclude game from statistics') }" :key="topic">
					<p>{{ label }} · {{ Object.values(votes[topic]).filter(Boolean).length }} / {{ Object.keys(votes[topic]).length }}</p>
					<button type="button" class="actionsLineButton" :disabled="saving || busy" @click="submit('vote', topic)">
						{{ votes[topic][name] ? t("Withdraw vote") : t("Cast vote") }}
					</button>
				</div>
			</div>
			<p v-if="status" role="status">{{ status }}</p><p v-if="error" class="errorText" role="alert">{{ error }}</p>
		</section>
	</Transition>
</template>

<style scoped>
.utility { position: fixed; top: var(--menu-height, 60px); z-index: 4; margin: 0; border: 2px solid black; background: #d4eafd; max-height: calc(100dvh - var(--menu-height, 60px)); overflow: auto; }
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
.log a[aria-current] { font-weight: bold; }
.system a { color: #d4eafd; }
.system { background: #303030; color: white; font-weight: bold; }
.voteChoices { display: flex; flex-wrap: wrap; justify-content: center; gap: 15px; }
.voteChoices p { margin-bottom: 0; }
.panel-enter-active, .panel-leave-active { transition: opacity .2s; }
.panel-enter-from, .panel-leave-to { opacity: 0; }
@media (prefers-reduced-motion: reduce) { .panel-enter-active, .panel-leave-active { transition: none; } }
</style>
