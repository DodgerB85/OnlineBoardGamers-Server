<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import GameStatusBanner from "@common/GameStatusBanner.vue";
import TopMenu from "./components/TopMenu.vue";
import UtilityPanels from "./components/UtilityPanels.vue";
import BoardArea from "./components/BoardArea.vue";
import GameCard from "./components/GameCard.vue";
import PlayerArea from "./components/PlayerArea.vue";
import { backURL, cardArt } from "./art.js";
import { cardIndex, decisionTitle, describeOption, empireName, optionCard, readable, seatColours } from "./labels.js";
import { makeMove, readChat, sendJSON, t } from "./protocol.js";
import "./style.css";

const init = window.initData;
const replay = Boolean(init.spoilerFree);
const view = ref(!replay && init.gameData ? JSON.parse(init.gameData) : null);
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
const panel = ref("");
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
const myTurn = computed(() => !gameOver.value && !replay && !!view.value?.options.length);
const waiting = computed(() => !gameOver.value && (replay || (participant.value && !practice.value && !myTurn.value)));
const kind = computed(() => view.value?.decision.kind);
const title = computed(() => decisionTitle(kind.value));
const cards = computed(() => view.value ? cardIndex(view.value) : new Map());
const spies = computed(() => new Map(view.value?.spies.map((entry) => [entry.card, entry])));
const offeredCard = computed(() => {
	const id = view.value?.context?.card;
	if (kind.value !== "offerResponse" || id == null) return null;
	return cards.value.get(id) ?? { id, number: id + 1, name: t("Offered card") + " #" + (id + 1) };
});
const playerName = (seat) => init.playerNames[seat] ?? `${t("Seat")} ${seat + 1}`;
const labelledOptions = computed(() => myTurn.value ? view.value.options.map((option, index) => ({
	option,
	index,
	card: optionCard(option, view.value),
	label: describeOption(option, view.value, playerName, cards.value),
})) : []);
const cardOptions = computed(() => labelledOptions.value.filter(({ card }) => card === selectedCard.value?.id));
const disabled = computed(() => busy.value || !!pendingMove.value || reloadRequired.value || refreshNeeded.value);
const canKick = computed(() => participant.value && !practice.value && !gameOver.value && !replay &&
	!myTurn.value && kickoutRequired.value === 2 && actor.value !== init.pov);
const kickoutLabel = computed(() => init.kickoutVoteThreshold > 1 ? t("Vote to kick out") : t("Kick out"));
const statusLabels = {
	yourTurn: t("YOUR TURN"), gameOver: t("Game over"), replay: t("Replay"),
	waitingNext: t("Waiting for the next turn"),
};
const events = computed(() => (view.value?.events ?? []).map((event) => {
	if (event === "setup") return { text: t("Game started"), system: true };
	if (event === "final topple") return { text: t("Final Topple"), system: true };
	const cardMatch = /^(purchase|play) (\d+)$/.exec(event);
	if (cardMatch) {
		const card = cards.value.get(Number(cardMatch[2]))?.name ?? `#${Number(cardMatch[2]) + 1}`;
		return { text: `${cardMatch[1] === "purchase" ? t("Purchased") : t("Played")} · ${card}` };
	}
	return { text: readable(event) };
}));

function post(route, data = {}, method = "POST") {
	return sendJSON(init.urls[route], { gameID: init.gameID, ...data }, method);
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
		if (String(data.latestUpdate) !== String(latestUpdate.value)) {
			confirmation.value = "";
			inspector.value?.close();
		}
		view.value = nextView;
		latestUpdate.value = data.latestUpdate;
		finished.value = data.finishedGame;
		missing.value = data.missingPlayers ?? missing.value;
	}
	rulesVersion.value = data.rulesVersion ?? rulesVersion.value;
	kickoutRequired.value = data.kickoutRequired ?? kickoutRequired.value;
	seconds.value = data.secondsToNextKickout ?? seconds.value;
}

async function poll() {
	if (polling || busy.value || pendingMove.value || !init.name || replay || reloadRequired.value) return;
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

function choose(option) {
	if (disabled.value || !myTurn.value) return;
	inspector.value?.close();
	const actionID = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join("");
	pendingMove.value = makeMove(init.gameID, latestUpdate.value, rulesVersion.value, option, actionID);
	submitTurn(pendingMove.value);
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
	if (disabled.value) return;
	submitTurn({ action: "loadRewind", latestUpdate: latestUpdate.value });
}

async function togglePanel(name) {
	panel.value = panel.value === name ? "" : name;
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
	if (!participant.value || !init.name || replay) return;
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
	if (!init.name || replay) return;
	poll();
	pollTimer = setInterval(poll, 5000);
	clockTimer = setInterval(() => {
		if (seconds.value > 0) seconds.value -= 1;
	}, 1000);
});
onBeforeUnmount(() => {
	menuObserver?.disconnect();
	clearInterval(pollTimer);
	clearInterval(clockTimer);
	clearTimeout(zoomTimer);
});
</script>

<template>
	<TopMenu :init="init" :actor="actor" :order="view?.turnOrder ?? []" :player-name="playerName"
		:phase="replay ? t('Replay') : gameOver ? t('Game over') : readable(view?.regime)" :panel="panel" :participant="participant && !replay"
		:finished="gameOver" :busy="disabled" :has-notes="!!notes" :connection="connection"
		:seconds="participant && !practice && !replay ? seconds : -1" :chat-notification="chatNotification" :zoom="zoom"
		@panel="togglePanel" @zoom="setZoom" />
	<GameStatusBanner :labels="statusLabels" :phase="view && !gameOver ? readable(view.regime) : ''"
		:action="title" :is-my-turn="myTurn" :is-game-over="gameOver" :is-replay="replay"
		:player="actor == null ? null : { name: playerName(actor), background: seatColours[actor] }" />
	<UtilityPanels :panel="panel" :name="init.name" :notes="notes" :messages="chatMessages" :player-names="init.playerNames"
		:events="events" :busy="disabled" :practice="practice" :votes="votes" :locale="init.locale" :turn-error="error"
		:request="utilityRequest" :rewind="rewind" @notes="notes = $event" @close="panel = ''" />

	<main id="wholeMiddleArea" :class="{ waiting, slideRight: panel === 'history' || panel === 'chat' }">
		<div class="tableArea">
			<p v-if="error" class="errorText" role="alert">{{ error }}</p>
			<p v-if="message" class="notice" role="status">{{ message }}</p>
			<div v-if="reloadRequired || pendingMove" class="notice">
				<button v-if="reloadRequired" type="button" class="actionsLineButton" @click="reloadGame">{{ t("Reload game") }}</button>
				<button v-else type="button" class="actionsLineButton" :disabled="busy" @click="submitTurn(pendingMove)">{{ busy ? t("Saving…") : t("Retry move") }}</button>
			</div>
			<p v-if="replay" class="notice">
				{{ t("Replay is unavailable.") }} <a :href="init.urls.show">{{ t("Open the current position") }}</a>
			</p>
			<template v-else-if="view">
				<section v-if="myTurn || canKick || (participant && !practice && !replay)" class="actionArea" :aria-label="t('Actions')">
					<template v-if="myTurn">
						<h2>{{ title }}</h2>
						<p v-if="kind === 'setupLoyalty'" class="decisionDetail">{{ t("Later players can see loyalty choices during setup.") }}</p>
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
						<div :key="latestUpdate" class="choiceList">
							<button v-for="entry in labelledOptions" :key="entry.index" type="button" class="actionsLineButton"
								:disabled="disabled" @click="choose(entry.option)">{{ entry.label }}</button>
						</div>
					</template>
					<div class="gameUtilities" v-if="participant && !practice">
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
					<BoardArea :view="view" :zoom="zoom" :player-name="playerName" />
					<section aria-labelledby="marketTitle" class="marketSection">
						<h2 id="marketTitle">{{ t("Market") }}</h2>
						<div class="supply">
							<span>{{ t("Deck") }} · {{ view.deck }}</span><span>{{ t("Topples left") }} · {{ view.topplesLeft }}</span>
							<span>{{ t("Discard") }} · {{ view.discard }}</span>
							<span v-if="view.flags.badal">{{ t("Badal bank") }} · {{ view.badalBank }}</span>
							<span v-if="view.lastSupremacy">{{ t("Last supremacy") }} · {{ empireName(view.lastSupremacy) }}</span>
						</div>
						<div class="marketGrid">
							<template v-for="(row, rowIndex) in view.market" :key="rowIndex">
								<div v-for="(slot, col) in row" :key="col" class="marketSlot">
									<template v-if="slot">
										<GameCard :card="slot.card" @inspect="inspect" />
										<div class="slotInfo">
											<span :title="t('Price')">{{ slot.cost }} ₹</span>
											<span v-if="slot.rupees" :title="t('Rupees on card')">+{{ slot.rupees }} ₹</span>
										</div>
										<div v-if="slot.blocked" class="slotInfo">{{ t("Blocked") }}</div>
									</template>
									<div v-else class="emptySlot" :aria-label="t('Empty market slot')">–</div>
								</div>
							</template>
						</div>
					</section>
				</div>
				<PlayerArea :view="view" :player-name="playerName" :missing="missing" :finished="gameOver" :spies="spies" @inspect="inspect" />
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
						:disabled="disabled" @click="choose(entry.option)">{{ entry.label }}</button>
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
