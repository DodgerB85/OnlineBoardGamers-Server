<script setup>
import { computed, ref, watch } from "vue";
import HistoryPanel from "./HistoryPanel.vue";
import { seatColours } from "../labels.js";
import PrivateChat from "./PrivateChat.vue";
import { t } from "../protocol.js";

const props = defineProps({
	view: { type: Object, default: null },
	panel: String, notes: String, name: String, messages: Array, playerNames: { type: Array, default: () => [] },
	events: { type: Array, default: () => [] }, historyError: String, historyLoading: Boolean, replayStep: Number,
	busy: Boolean, practice: Boolean, votes: Object, locale: String,
	request: Function, rewind: Function, turnError: String,
	gameName: String, missing: { type: Array, default: () => [] },
	privatePlayers: { type: Array, default: () => [] }, unread: { type: Object, default: () => ({}) }, loadPrivate: Function,
});
const emit = defineEmits(["close", "notes", "step", "preview", "replayTurn"]);
const notesDraft = ref(props.notes);
const chatDraft = ref("");
const chatTab = ref("table");
const privatePartner = ref(); // the last one used
const unreadTotal = computed(() => Object.values(props.unread).reduce((sum, n) => sum + n, 0));
const tableSeen = ref(0); // table messages there were when the Private tab was opened
function openChatTab(tab) {
	chatTab.value = tab;
	tableSeen.value = props.messages.length;
}
const status = ref("");
const error = ref("");
const saving = ref(false);
const dateFormat = new Intl.DateTimeFormat(props.locale || "en", { dateStyle: "short", timeStyle: "short" });

watch(() => props.panel, (panel) => {
	status.value = "";
	error.value = "";
	if (panel === "chat") chatTab.value = "table";
	if (panel === "notes") notesDraft.value = props.notes;
});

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
			<div v-if="privatePlayers.length" class="chatTabs" role="tablist" :aria-label="t('Chat')">
				<button type="button" role="tab" :aria-selected="chatTab === 'table'" @click="openChatTab('table')">{{ t("Table") }}<span v-if="chatTab === 'private' && messages.length > tableSeen" class="chatBadge">{{ messages.length - tableSeen }}</span></button>
				<button type="button" role="tab" :aria-selected="chatTab === 'private'" @click="openChatTab('private')">{{ t("Private") }}<span v-if="unreadTotal" class="chatBadge">{{ unreadTotal }}</span></button>
			</div>
			<PrivateChat v-if="chatTab === 'private' && privatePlayers.length" :last="privatePartner" @open="privatePartner = $event" :players="privatePlayers" :unread="unread" :name="name" :load="loadPrivate" :date-format="dateFormat" />
			<template v-else>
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
			</template>
		</section>

		<section v-else-if="panel === 'history'" id="history" class="utility side" :aria-label="t('History')" role="dialog" aria-modal="true" tabindex="-1" @keydown.esc.stop="emit('close')" @keydown.tab="keepFocusInside">
			<div class="utilityHeading">
				<h2>{{ t("History") }}</h2>
				<button type="button" class="utilityClose" @click="emit('close')" :aria-label="t('Close')">×</button>
			</div>
			<p v-if="historyError" class="errorText" role="alert">{{ historyError }}</p>
			<p v-if="historyLoading && !events.length" role="status">{{ t("Loading history…") }}</p>
			<HistoryPanel :view="view" :player-names="playerNames" :events="events" :replay-step="replayStep" :locale="locale" :game-name="gameName" :missing="missing"
				@step="emit('step', $event)" @preview="emit('preview', $event)" @replay-turn="emit('replayTurn', $event)" />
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
.chatTabs { display: flex; gap: 4px; padding-top: 8px; border-bottom: 2px solid #52718a; }
.chatTabs button { flex: 1; padding: 7px; border: 1px solid #52718a; border-bottom: 0; border-radius: 6px 6px 0 0; background: #eaf5ff; color: #242424; font: inherit; }
.chatTabs button[aria-selected="true"] { background: #52718a; color: #fff; font-weight: bold; }
#chatBox { text-align: center; padding-top: 8px; }
textarea { width: 90%; resize: vertical; font: inherit; }
.centred textarea { margin-top: 10px; }
.chatentry { border: 1px solid black; padding: 5px; margin: 5px 0; overflow-wrap: anywhere; }
.entryHeading { display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid #777; margin-bottom: 5px; }
.author { background: var(--player, #555); color: white; padding: 1px 5px; font-weight: bold; }
time { font-size: 12px; font-style: italic; }
.messageBody { white-space: pre-wrap; }
.voteChoice { margin: 8px 12px; }
.panel-enter-active, .panel-leave-active { transition: opacity .2s; }
.panel-enter-from, .panel-leave-to { opacity: 0; }
@media (prefers-reduced-motion: reduce) { .panel-enter-active, .panel-leave-active { transition: none; } }
</style>
