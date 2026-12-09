<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import GameStatusBanner from "@common/GameStatusBanner.vue";
import TopMenu from "./components/TopMenu.vue";
import UtilityPanels from "./components/UtilityPanels.vue";
import BoardArea from "./components/BoardArea.vue";
import MarketArea from "./components/MarketArea.vue";
import PlayerArea from "./components/PlayerArea.vue";
import { backURL, cardArt, icons } from "./art.js";
import { cardIndex, decisionTitle, describeOption, empireName, optionCard, optionTarget, readable, seatColours } from "./labels.js";
import { makeMove, readChat, replayURL, sendJSON, t } from "./protocol.js";
import { createReplay } from "./replay.js";
import { historyLabel } from "./labels.js";
import "./style.css";

const init = window.initData;
const replay = ref(Boolean(init.spoilerFree));
const replayState = ref(null);
let liveHeld = null;
const view = ref(init.gameData ? JSON.parse(init.gameData) : null);
const committedView = ref(view.value);
const draft = ref(null);
const history = ref(init.history ?? []);
const historyError = ref("");
const historyLoading = ref(false);
const replayLink = (step) => replayURL(init.urls.replay, step, init.selectedSeat);
const showLink = init.urls.show + (init.selectedSeat == null ? "" : "?seat=" + init.selectedSeat);
const latestUpdate = ref(init.latestUpdate);
const rulesVersion = ref(init.rulesVersion);
const finished = ref(init.finishedGame);
const missing = ref(init.missingPlayers);
const kickoutRequired = ref(init.kickoutRequired ?? 0);
const seconds = ref(init.secondsToNextKickout ?? -1);
const notes = ref(init.notes ?? "");
const messages = ref([]);
const chatNotification = ref(!!init.chatNotification);
const chatData = ref("");
const votes = ref({
	delete_game_votes: init.deleteVotesData,
	stats_exclude_votes: init.statsExcludeVotesData,
});
const zoom = ref(Number(init.myZoomLevel) || 100);
const panel = ref(replay.value ? "history" : "");
const connection = ref("connecting");
const busy = ref(false);
const pendingMove = ref(null);
const reloadRequired = ref(false);
const refreshNeeded = ref(false);
const message = ref("");
const error = ref("");
const selectedCard = ref(null);
const inspector = ref(null);
const confirmation = ref("");
const confirmedVersion = ref(null);
const confirmedActor = ref(null);
let pollTimer;
let clockTimer;
let menuObserver;
let polling = false;
let gameRevision = 0;
let chatRevision = 0;
let chatBusy = false;
let zoomTimer;
let zoomSave = Promise.resolve();

const participant = computed(() => init.pov >= 0 && !missing.value.includes(init.name));
const practice = computed(() => participant.value && init.startingOptions.includes(102));
const gameOver = computed(() => finished.value || !!view.value?.over);
const actor = computed(() => view.value?.decision.player);
const myTurn = computed(() => !gameOver.value && !replay.value && !!view.value?.options.length);
const waiting = computed(() => !gameOver.value && (replay.value || (participant.value && !practice.value && !myTurn.value)));
const kind = computed(() => view.value?.decision.kind);
const title = computed(() => decisionTitle(kind.value));
const cards = computed(() => view.value ? cardIndex(view.value) : new Map());
const spies = computed(() => new Map(view.value?.spies.map((entry) => [entry.card, entry])));
const offeredCard = computed(() => kind.value === "offerResponse" ? view.value.context?.offeredCard : null);
const playerName = (seat) => init.playerNames[seat] ?? `${t("Seat")} ${seat + 1}`;
const labelledOptions = computed(() => myTurn.value ? view.value.options.map((option, index) => ({
	option,
	index,
	card: optionCard(option, view.value),
	target: optionTarget(option, view.value),
	label: describeOption(option, view.value, playerName, cards.value),
})) : []);
// Options grouped by the thing clicked for them; whatever has no target stays a button.
const targets = computed(() => {
	const map = new Map();
	for (const entry of labelledOptions.value) if (entry.target) map.set(entry.target, [...(map.get(entry.target) ?? []), entry]);
	return map;
});
const buttonOptions = computed(() => pickKey.value ? targets.value.get(pickKey.value) ?? [] : labelledOptions.value.filter(({ target }) => !target || kind.value === "setupLoyalty"));
const pickKey = ref(null);
function pick(key) {
	const entries = targets.value.get(key) ?? [];
	pickKey.value = null;
	if (entries.length === 1) return choose(entries[0].option);
	if (key.startsWith("card:")) return inspect(cards.value.get(entries[0].card));
	if (entries.length) pickKey.value = key;
}
const abilityIcon = (option) => option?.ability && icons["action-" + option.ability.ability.replace(/[A-Z]/g, (c) => "-" + c.toLowerCase())];
const cardOptions = computed(() => labelledOptions.value.filter(({ card }) => card === selectedCard.value?.id));
const disabled = computed(() => busy.value || !!pendingMove.value || reloadRequired.value || refreshNeeded.value);
const canKick = computed(() => participant.value && !practice.value && !gameOver.value && !replay.value &&
	!draft.value && !myTurn.value && kickoutRequired.value === 2 && actor.value !== init.pov);
const kickoutLabel = computed(() => init.kickoutVoteThreshold > 1 ? t("Vote to kick out") : t("Kick out"));
const statusLabels = {
	yourTurn: t("YOUR TURN"), gameOver: t("Game over"), replay: t("Replay"),
	waitingNext: t("Waiting for the next turn"),
};
function post(route, data = {}, method = "POST") {
	const seat = init.selectedSeat == null ? {} : { seat: init.selectedSeat };
	return sendJSON(init.urls[route], { gameID: init.gameID, ...seat, ...data }, method);
}

async function loadHistory() {
	historyLoading.value = true;
	historyError.value = "";
	const version = latestUpdate.value;
	try {
		const data = await post("history");
		check(data);
		if (version === latestUpdate.value) history.value = data.history;
	} catch (failure) {
		historyError.value = failure.message;
	} finally {
		if (version === latestUpdate.value) historyLoading.value = false;
	}
}

function discardDraft() {
	draft.value = null;
	view.value = committedView.value;
	inspector.value?.close();
}

async function startReplay(step, fromPage = false) {
	if (replay.value && !fromPage) return;
	error.value = "";
	try {
		const data = await post("replayData");
		check(data);
		discardDraft();
		if (!fromPage) liveHeld = { view: view.value, committedView: committedView.value, history: history.value };
		replay.value = true;
		replayState.value = createReplay(data, liveHeld, step ?? data.last);
		history.value = data.rows;
		panel.value = "history";
		showStep(replayState.value.step);
	} catch (failure) {
		error.value = failure.message;
	}
}

function showStep(to) {
	view.value = replayState.value.goTo(to);
	window.history.replaceState(null, "", replayLink(replayState.value.step));
}

function stopReplay() {
	const live = replayState.value?.stop();
	if (!live) return window.location.assign(showLink);
	replay.value = false;
	replayState.value = null;
	({ view: view.value, committedView: committedView.value, history: history.value } = live);
	liveHeld = null;
	panel.value = "";
	window.history.replaceState(null, "", showLink);
	poll();
}

function replayKey(event) {
	if (!replayState.value || event.target.closest?.("input, textarea")) return;
	if (event.key === "ArrowLeft") showStep(replayState.value.step - 1);
	else if (event.key === "ArrowRight") showStep(replayState.value.step + 1);
}

function switchSeat(event) {
	const seat = event.target.value;
	const url = new URL(window.location.href);
	if (seat === "") url.searchParams.delete("seat");
	else url.searchParams.set("seat", seat);
	window.location.assign(url);
}

function check(data) {
	if (data.error || data.errorMessage) throw new Error(data.error ?? data.errorMessage);
}

function applyChat(encoded) {
	if (encoded === chatData.value) return;
	try {
		messages.value = readChat(encoded, Number(init.gameCreationTimestamp));
		chatData.value = encoded;
	} catch (failure) {
		console.error("Could not read PPF chat", failure);
	}
}

function applyPosition(data) {
	if (data.gameData !== undefined) {
		const nextView = JSON.parse(data.gameData);
		const changed = String(data.latestUpdate) !== String(latestUpdate.value);
		if (changed) {
			confirmation.value = "";
			discardDraft();
		}
		committedView.value = nextView;
		if (!draft.value) view.value = nextView;
		latestUpdate.value = data.latestUpdate;
		if (changed && panel.value === "history") loadHistory();
		finished.value = data.finishedGame;
		missing.value = data.missingPlayers ?? missing.value;
	}
	rulesVersion.value = data.rulesVersion ?? rulesVersion.value;
	kickoutRequired.value = data.kickoutRequired ?? kickoutRequired.value;
	seconds.value = data.secondsToNextKickout ?? seconds.value;
}

async function poll() {
	if (polling || busy.value || pendingMove.value || replay.value || reloadRequired.value) return;
	polling = true;
	const gameAtRequest = gameRevision;
	const chatAtRequest = chatRevision;
	try {
		const data = await post("poll", { latestUpdate: latestUpdate.value });
		check(data);
		if (gameAtRequest !== gameRevision) return;
		connection.value = "online";
		if (data.gameDoesNotExist) {
			error.value = t("This game has been deleted.");
			reloadRequired.value = true;
			return;
		}
		applyPosition(data);
		if (refreshNeeded.value) {
			refreshNeeded.value = false;
			error.value = "";
		}
		if (!chatBusy && chatAtRequest === chatRevision && data.chatData !== undefined) {
			if (data.chatData !== chatData.value && panel.value !== "chat") chatNotification.value = true;
			applyChat(data.chatData);
		}
	} catch (failure) {
		connection.value = "offline";
		console.error("Could not refresh PPF", failure);
	} finally {
		polling = false;
	}
}

async function submitTurn(payload) {
	if (busy.value) return;
	busy.value = true;
	gameRevision += 1;
	error.value = "";
	message.value = "";
	let refresh = false;
	try {
		const data = await post("turn", payload);
		pendingMove.value = null;
		discardDraft();
		connection.value = "online";
		if (data.reload) reloadRequired.value = true;
		if (data.syncError) {
			error.value = t("The position changed. Loading the latest position.");
			refreshNeeded.value = true;
			refresh = true;
		} else {
			check(data);
			if (data.voteCast) {
				message.value = t("Kickout vote recorded. Waiting for the other players.");
			} else {
				applyPosition(data);
				if (payload.action === "loadRewind") panel.value = "";
			}
		}
	} catch (failure) {
		error.value = pendingMove.value
			? t("The move response was lost. Retry to confirm your choice.")
			: failure.message;
		refresh = !pendingMove.value;
	} finally {
		busy.value = false;
		if (refresh) poll();
	}
}

function commitDraft(payload = draft.value) {
	if (!payload || disabled.value) return;
	pendingMove.value = payload;
	submitTurn(payload);
}

async function choose(option) {
	if (disabled.value || !myTurn.value) return;
	inspector.value?.close();
	pickKey.value = null;
	const actionID = draft.value?.actionID ?? Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join("");
	const actions = [...(draft.value?.actions ?? []), option];
	const payload = makeMove(init.gameID, latestUpdate.value, rulesVersion.value, actions, actionID);
	busy.value = true;
	gameRevision += 1;
	error.value = "";
	let commitRequired = false;
	try {
		const data = await post("turn", { ...payload, action: "preview" });
		if (data.reload) reloadRequired.value = true;
		if (data.syncError) {
			discardDraft();
			refreshNeeded.value = true;
			error.value = t("The position changed. Loading the latest position.");
		} else {
			check(data);
			commitRequired = data.commitRequired || actions.length === 64;
			if (!commitRequired) {
				draft.value = payload;
				view.value = JSON.parse(data.gameData);
			}
		}
	} catch (failure) {
		error.value = failure.message;
	} finally {
		busy.value = false;
	}
	if (commitRequired) commitDraft(payload);
	if (refreshNeeded.value) poll();
}

function confirm(action) {
	confirmation.value = action;
	confirmedVersion.value = latestUpdate.value;
	confirmedActor.value = actor.value;
}

function performConfirmed() {
	const action = confirmation.value;
	confirmation.value = "";
	if (disabled.value || confirmedVersion.value !== latestUpdate.value || confirmedActor.value !== actor.value) return;
	const target = action === "kickout" ? { kickedSeat: actor.value, kickedName: playerName(actor.value) } : {};
	submitTurn({ action, latestUpdate: latestUpdate.value, ...target });
}

function rewind() {
	if (disabled.value || draft.value) return;
	submitTurn({ action: "loadRewind", latestUpdate: latestUpdate.value });
}

async function togglePanel(name) {
	panel.value = panel.value === name ? "" : name;
	if (name === "replay") return startReplay();
	if (panel.value === "history" && !replay.value) loadHistory();
	if (panel.value !== "chat") return;
	try {
		const revision = chatRevision;
		const data = await post("chatRead");
		check(data);
		if (revision === chatRevision && !chatBusy) {
			chatRevision += 1;
			applyChat(data.chatData);
		}
		chatNotification.value = false;
	} catch (failure) {
		error.value = failure.message;
	}
}

async function utilityRequest(kind, value) {
	if (kind === "chat") {
		chatRevision += 1;
		chatBusy = true;
		try {
			const previous = messages.value[0]?.[1] ?? Number(init.gameCreationTimestamp);
			const delta = Math.max(0, Math.round(Date.now() / 1000 - (previous > 1e12 ? previous / 1000 : previous)));
			const data = await post("chatSend", { action: "sendChatMessage", newEntry: [init.name, delta, value] });
			check(data);
			applyChat(data.chatData);
			chatNotification.value = false;
		} finally {
			chatRevision += 1;
			chatBusy = false;
		}
	} else if (kind === "notes") {
		const data = await post("notes", { notes: value });
		check(data);
		return t("Notes saved.");
	} else if (kind === "bug") {
		const data = await post("bug", { action: "bugentry", description: value, gameData: JSON.stringify(view.value) });
		check(data);
		return t("Bug report sent.");
	} else if (kind === "vote") {
		const data = await post("vote", { action: "castVote", topic: value, choice: !votes.value[value][init.name] });
		check(data);
		if (!data.voteChanged) throw new Error(t("The vote could not be saved."));
		votes.value[value] = JSON.parse(data.votesData);
		if (data.redirect_url) window.location.assign(data.redirect_url);
		return data.message ?? t("Vote saved.");
	}
}

function setZoom(value, fit) {
	zoom.value = Math.max(50, Math.min(200, value));
	if (fit) document.querySelector(".mapScroll")?.scrollTo(0, 0);
	if (!participant.value || !init.name || replay.value) return;
	clearTimeout(zoomTimer);
	zoomTimer = setTimeout(() => {
		const data = { action: "zoom", zoomLevel: String(zoom.value), playerNumber: init.pov, allPlayers: practice.value };
		zoomSave = zoomSave.then(async () => check(await post("zoom", data, "PUT"))).catch((failure) => {
			error.value = failure.message;
		});
	}, 400);
}

function inspect(card) {
	selectedCard.value = card;
	inspector.value.showModal();
}

function reloadGame() {
	window.location.reload();
}

applyChat(init.chatData ?? "");
const welcomeDate = Number(init.gameCreationTimestamp);
const chatMessages = computed(() => [...messages.value, ["WelcomeBot", welcomeDate > 1e12 ? welcomeDate / 1000 : welcomeDate, t("Welcome to the game!")]]);

onMounted(() => {
	const menu = document.getElementById("top");
	if (menu) {
		menuObserver = new ResizeObserver(() => document.documentElement.style.setProperty("--menu-height", menu.offsetHeight + "px"));
		menuObserver.observe(menu);
	}
	if (init.spoilerFree) startReplay(init.replayStep, true);
	else {
	poll();
	pollTimer = setInterval(poll, 5000);
	clockTimer = setInterval(() => {
		if (seconds.value > 0) seconds.value -= 1;
	}, 1000);
	}
	window.addEventListener("keydown", replayKey);
});
onBeforeUnmount(() => {
	menuObserver?.disconnect();
	clearInterval(pollTimer);
	clearInterval(clockTimer);
	clearTimeout(zoomTimer);
	window.removeEventListener("keydown", replayKey);
});
</script>

<template>
	<TopMenu :init="init" :actor="actor" :order="view?.turnOrder ?? []" :player-name="playerName"
		:phase="replay ? t('Replay') : gameOver ? t('Game over') : readable(view?.regime)" :panel="panel" :participant="participant && !replay"
		:finished="gameOver" :busy="disabled || !!draft" :has-notes="!!notes" :connection="connection"
		:replay-url="replay ? '' : replayLink(0)" :replaying="replay" @seat="switchSeat"
		:seconds="participant && !practice && !replay ? seconds : -1" :chat-notification="chatNotification" :zoom="zoom"
		@panel="togglePanel" @zoom="setZoom" />
	<GameStatusBanner :labels="statusLabels" :phase="view && !gameOver ? readable(view.regime) : ''"
		:action="title" :is-my-turn="myTurn" :is-game-over="gameOver" :is-replay="replay"
		:player="actor == null ? null : { name: playerName(actor), background: seatColours[actor] }">
		<template #phase><img v-if="icons['suit-' + view?.regime]" :src="icons['suit-' + view.regime]" alt="" class="phaseIcon" />{{ view ? readable(view.regime) : "" }}</template>
	</GameStatusBanner>
	<UtilityPanels :panel="panel" :name="init.name" :notes="notes" :messages="chatMessages" :player-names="init.playerNames"
		:events="history" :history-error="historyError" :history-loading="historyLoading" :replay-step="replayState?.step ?? null" @step="showStep"
		 :busy="disabled || !!draft" :practice="practice"
		:votes="votes" :locale="init.locale" :turn-error="error"
		:request="utilityRequest" :rewind="rewind" @notes="notes = $event" @close="panel = ''" />

	<main id="wholeMiddleArea" :class="{ waiting, slideRight: panel === 'history' || panel === 'chat' }">
		<div class="tableArea">
			<p v-if="error" class="errorText" role="alert">{{ error }}</p>
			<p v-if="message" class="notice" role="status">{{ message }}</p>
			<div v-if="reloadRequired || pendingMove" class="notice">
				<button v-if="reloadRequired" type="button" class="actionsLineButton" @click="reloadGame">{{ t("Reload game") }}</button>
				<button v-else type="button" class="actionsLineButton" :disabled="busy" @click="submitTurn(pendingMove)">{{ busy ? t("Saving…") : t("Retry move") }}</button>
			</div>
			<nav v-if="replayState" id="replayArea" :aria-label="t('Replay controls')">
				<button type="button" class="actionsLineButton" :disabled="replayState.step <= 0" @click="showStep(replayState.step - 1)">{{ t("Previous") }}</button>
				<input type="range" min="0" :max="replayState.last" :value="replayState.step" :aria-label="t('Replay step')"
					@input="showStep($event.target.value)" />
				<span>{{ replayState.step }} / {{ replayState.last }}</span>
				<button type="button" class="actionsLineButton" :disabled="replayState.step >= replayState.last" @click="showStep(replayState.step + 1)">{{ t("Next step") }}</button>
				<span v-if="replayState.rows[replayState.step]">{{ historyLabel(replayState.rows[replayState.step]) }}</span>
				<button type="button" class="actionsLineButton" @click="stopReplay">{{ t("Live game") }}</button>
			</nav>			<template v-if="view">
				<section v-if="myTurn || canKick || (participant && !practice && !replay && !gameOver) || (replay && offeredCard)"
					class="actionArea" :aria-label="t('Actions')">
					<template v-if="myTurn || (replay && offeredCard)">
						<h2>{{ title }}</h2>
						<div v-if="view.context" class="decisionDetail">
							<button v-if="offeredCard" type="button" class="actionsLineButton" @click="inspect(offeredCard)">{{ offeredCard.name }}</button>
							<span v-else-if="view.context.card != null">
								{{ cards.get(view.context.card)?.name ?? '#' + (view.context.card + 1) }}
							</span>
							<span v-if="view.context.location != null">{{ view.locations[view.context.location]?.name }}</span>
							<span v-if="kind === 'offerResponse'">{{ playerName(view.currentPlayer) }} · {{ view.context.rupees ?? 0 }} ₹</span>
							<span v-if="kind === 'discountResponse'">{{ playerName(view.currentPlayer) }} · {{ view.context.offered }} ₹</span>
							<span v-if="kind === 'playPay'">{{ t("Owed") }} · {{ view.context.owed.map((amount, seat) => amount ? playerName(seat) + ' ' + amount + ' ₹' : '').filter(Boolean).join(' / ') }}</span>
							<span v-if="view.context.defender">{{ empireName(view.context.defender) }}</span>
						</div>
						<div v-if="myTurn" :key="latestUpdate" class="choiceList">
							<span v-if="targets.size && !pickKey" class="targetHint">{{ t("Click a highlighted card, region, road or player.") }}</span>
							<button v-for="entry in buttonOptions" :key="entry.index" type="button" class="actionsLineButton"
								:disabled="disabled" @click="choose(entry.option)"><img v-if="abilityIcon(entry.option)" :src="abilityIcon(entry.option)" alt="" class="abilityIcon" />{{ entry.label }}</button>
							<button v-if="pickKey" type="button" class="actionsLineButton" @click="pickKey = null">{{ t("Cancel") }}</button>
						</div>
					</template>
					<div v-if="draft" class="gameUtilities">
						<span role="status">{{ t("Unsaved choices") }} · {{ draft.actions.length }}</span>
						<button type="button" class="actionsLineButton" :disabled="disabled" @click="commitDraft()">{{ t("Save choices") }}</button>
						<button type="button" class="actionsLineButton" :disabled="disabled" @click="discardDraft">{{ t("Discard choices") }}</button>
					</div>
					<div class="gameUtilities" v-if="participant && !practice && !replay && !draft && !gameOver">
						<button v-if="myTurn && !confirmation" type="button" class="actionsLineButton" :disabled="disabled" @click="confirm('resign')">{{ t("Resign") }}</button>
						<button v-if="canKick && !confirmation" type="button" class="actionsLineButton" :disabled="disabled" @click="confirm('kickout')">{{ kickoutLabel }} {{ playerName(actor) }}</button>
						<template v-if="confirmation">
							<span>{{ confirmation === "resign" ? t("Confirm resignation?") : kickoutLabel + ' ' + playerName(actor) + '?' }}</span>
							<button type="button" class="actionsLineButton" :disabled="disabled" @click="performConfirmed">{{ t("Confirm") }}</button>
							<button type="button" class="actionsLineButton" @click="confirmation = ''">{{ t("Cancel") }}</button>
						</template>
						<button type="button" class="actionsLineButton" :aria-expanded="panel === 'votes'" @click="togglePanel('votes')">{{ t("Votes") }}</button>
					</div>
				</section>
				<div class="boardAndMarket">
					<MarketArea :view="view" :targets="targets" @inspect="inspect" @pick="pick" />
					<BoardArea :view="view" :zoom="zoom" :player-name="playerName" :targets="targets" @pick="pick" />
				</div>
				<PlayerArea :view="view" :player-name="playerName" :missing="missing" :finished="gameOver" :spies="spies" :targets="targets" @inspect="inspect" @pick="pick" />
			</template>
			<p v-else class="errorText" role="alert">{{ t("The position could not be loaded.") }}</p>
		</div>
	</main>

	<dialog ref="inspector" class="cardInspector" :aria-label="selectedCard?.name">
		<form method="dialog"><button class="actionsLineButton" autofocus>{{ t("Close") }}</button></form>
		<template v-if="selectedCard">
			<img :src="cardArt(selectedCard)" :alt="selectedCard.name" />
			<div>
				<h2>{{ selectedCard.name }}</h2>
				<p v-if="selectedCard.location != null">{{ view.locations[selectedCard.location].name }} · {{ readable(selectedCard.mode) }} · {{ t("Rank") }} {{ selectedCard.rank }}</p>
				<p v-if="selectedCard.slots?.length">{{ selectedCard.slots.map(readable).join(' · ') }}</p>
				<p v-if="selectedCard.patriot">{{ t("Patriot") }} · {{ empireName(selectedCard.patriot) }}</p>
				<p v-if="selectedCard.prize">{{ t("Loyalty prize") }} · {{ empireName(selectedCard.prize) }}</p>
				<div v-if="cardOptions.length" class="choiceList">
					<button v-for="entry in cardOptions" :key="entry.index" type="button" class="actionsLineButton"
						:disabled="disabled" @click="choose(entry.option)"><img v-if="abilityIcon(entry.option)" :src="abilityIcon(entry.option)" alt="" class="abilityIcon" />{{ entry.label }}</button>
				</div>
			</div>
		</template>
	</dialog>

	<footer id="footer">
		<div class="content">
			<img :src="backURL" class="cover" alt="" />
			<p>{{ t("Pax Pamir, first edition · Cole Wehrle · Sierra Madre Games") }}</p>
			<p>{{ t("Online implementation by Online Board Gamers") }}<br />{{ t("Menu icons from") }} <a href="https://game-icons.net/">game-icons.net</a></p>
		</div>
	</footer>
</template>
