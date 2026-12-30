<script setup>
import { computed, onMounted, ref, watch } from "vue";
import { seatColours } from "../labels.js";
import { t } from "../protocol.js";

// The site's direct messages with one player of this game. `load(name, body?)` sends body first, then reads the conversation.
const props = defineProps({ players: Array, unread: Object, name: String, load: Function, dateFormat: Object, last: String });
const emit = defineEmits(["open"]);
const partner = ref("");
const messages = ref(null);
const blocked = ref(false);
const drafts = ref({});
const error = ref("");
const sending = ref(false);
const seatOf = computed(() => Object.fromEntries(props.players.map(({ name, seat }) => [name, seat])));

async function read(body) {
	const name = partner.value;
	try {
		const data = await props.load(name, body);
		if (name === partner.value) { messages.value = data.messages; blocked.value = data.blocked; error.value = ""; }
		return true;
	} catch (failure) {
		if (name === partner.value) error.value = failure.message;
		return false;
	}
}
function open(name) {
	partner.value = name;
	emit("open", name);
	messages.value = null;
	blocked.value = false;
	error.value = "";
	read();
}
async function send() {
	const name = partner.value, body = (drafts.value[name] ?? "").trim();
	if (!body || sending.value) return;
	sending.value = true;
	if (await read(body)) drafts.value[name] = "";
	sending.value = false;
}
onMounted(() => open(props.players.find(({ name }) => props.unread[name])?.name ?? props.last ?? props.players[0].name));
// Every poll brings a new count: read the shown conversation when it grew, unless nobody is looking at the page.
watch(() => props.unread, (unread) => { if (unread[partner.value] && !document.hidden) read(); });
</script>

<template>
	<div class="privateChat">
		<div class="privatePlayers" role="group" :aria-label="t('Player')">
			<button v-for="player in players" :key="player.name" type="button" :class="{ on: player.name === partner }" :aria-pressed="player.name === partner"
				:style="{ background: seatColours[player.seat] }" @click="open(player.name)">{{ player.name }}<span v-if="unread[player.name]" class="chatBadge">{{ unread[player.name] }}</span></button>
		</div>
		<p class="privateHint">{{ t("Only you and this player see these. They are the site's direct messages and are deleted after 90 days.") }}</p>
		<p v-if="error" class="errorText" role="alert">{{ error }}</p>
		<p v-if="blocked" class="notice">{{ t("You and this player can't message each other because one of you has blacklisted the other.") }}</p>
		<form v-else @submit.prevent="send">
			<textarea v-model="drafts[partner]" rows="4" maxlength="2000" :aria-label="t('Private message')"></textarea>
			<div><button type="submit" class="actionsLineButton" :disabled="sending || !drafts[partner]?.trim()">{{ t("Send") }}</button></div>
		</form>
		<p v-if="messages && !messages.length" class="privateHint">{{ t("No messages yet.") }}</p>
		<div v-for="([author, time, text], i) in messages ?? []" :key="i" class="chatentry">
			<div class="entryHeading">
				<span class="author" :style="{ background: seatColours[seatOf[author]] ?? '#555', color: author in seatOf ? '#222' : '#fff' }">{{ author === name ? t("You") : author }}</span>
				<time>{{ dateFormat.format(time * 1000) }}</time>
			</div>
			<div class="messageBody">{{ text }}</div>
		</div>
	</div>
</template>

<style scoped>
.privatePlayers { display: flex; flex-wrap: wrap; gap: 6px; padding: 8px 0 4px; }
.privatePlayers button { padding: 4px 10px; border: 2px solid transparent; border-radius: 999px; color: #222; font: inherit; }
.privatePlayers button.on { border-color: #222; font-weight: bold; }
.privateHint { margin: 4px 0; font-size: 12px; color: #334d62; }
form { text-align: center; }
textarea { width: 90%; resize: vertical; font: inherit; }
.chatentry { border: 1px solid black; padding: 5px; margin: 5px 0; overflow-wrap: anywhere; }
.entryHeading { display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid #777; margin-bottom: 5px; }
.author { padding: 1px 5px; font-weight: bold; }
time { font-size: 12px; font-style: italic; }
.messageBody { white-space: pre-wrap; }
</style>
