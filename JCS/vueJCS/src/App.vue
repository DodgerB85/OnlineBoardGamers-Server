<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import GameStatusBanner from "@common/GameStatusBanner.vue";
import TopMenu from "./components/TopMenu.vue";
import UtilityPanels from "./components/UtilityPanels.vue";
import BugReportForm from "../../../Lobby/static/Lobby/common/BugReportForm.vue";
import BoardArea from "./components/BoardArea.vue";
import GameOverPanel from "./components/GameOverPanel.vue";
import PlayerArea from "./components/PlayerArea.vue";
import TransferPanel from "./components/TransferPanel.vue";
import AmountPicker from "./components/AmountPicker.vue";
import Chooser from "./components/Chooser.vue";
import Dial from "./components/Dial.vue";
import VoteControl from "./components/VoteControl.vue";
import RollResult from "./components/RollResult.vue";
import { deregulationCard, lawCard, setupCard } from "./cardArt.js";
import { chipsFor, crownDecision, lawName, decisionHint, decisionTitle, describeOption, historyLabel, historyTargets, noteText, optionAmount, optionTarget, pickQuestion, policyName, readable, seatColours, shortOption, targetName, uniqueBy } from "./labels.js";
import StrategyControl from "./components/StrategyControl.vue";
import { makeMove, readChat, replayURL, sendJSON, t } from "./protocol.js";
import { previewTargetKeys } from "./preview.js";
import { createReplay } from "./replay.js";
import "./style.css";

const init = window.initData;
const parseVotes = (value) => {
	if (typeof value === "string") {
		try { value = JSON.parse(value); } catch { value = {}; }
	}
	return value && typeof value === "object" ? value : {};
};
const replay = ref(Boolean(init.spoilerFree));
const replayState = ref(null);
const replayLoading = ref(false);
const replayAtBottom = ref(false);
const replayCopyMessage = ref("");
let replayCopyTimer = null;
let liveHeld = null;
const view = ref(init.gameData ? JSON.parse(init.gameData) : null);
const committedView = ref(view.value);
const transferRequests = ref(init.transferRequests ?? []);
const draft = ref(null);
// The draft ends the turn (hands on or ends the game, nothing hidden shown): wait for End turn.
const endTurnReady = ref(false);
// The last choice rolls dice or draws: the server cannot preview it, so it waits for End turn unseen.
const revealPending = ref(false);
const history = ref(init.history ?? []);
const historyError = ref("");
const historyLoading = ref(false);
const currentReplayRow = computed(() => (replayState.value ? replayState.value.rows[replayState.value.step] : null));
const glowTargets = ref([]);
function rowForStep(rows, step) {
	return rows?.find((row) => row.step === step) ?? rows?.[step] ?? null;
}
function setGlowFromRow(row) {
	glowTargets.value = row ? historyTargets(row, view.value) : [];
}
function clearGlow() {
	glowTargets.value = [];
}
function previewHistory(step) {
	setGlowFromRow(rowForStep(history.value, step));
}
const replayLink = (step) => replayURL(init.urls.replay, step, init.selectedSeat);
const showLink = init.urls.show + (init.selectedSeat == null ? "" : "?seat=" + init.selectedSeat);
const latestUpdate = ref(init.latestUpdate);
const rulesVersion = ref(init.rulesVersion);
const finished = ref(init.finishedGame);
const missing = ref(init.missingPlayers);
const kickoutRequired = ref(init.kickoutRequired ?? 0);
const seconds = ref(init.secondsToNextKickout ?? -1);
const flexiData = ref(init.KickoutFlexiDataArray ?? []);
const kickoutVotes = ref(parseVotes(init.kickoutVotesData));
const kickoutThreshold = ref(Math.max(1, Number(init.kickoutVoteThreshold) || 1));
const flexiRemaining = ref(-1);
const KICKOUT_SOLO_DELAY_MS = 2 * 24 * 60 * 60 * 1000;
const FLEXI_BANK_SECONDS = 24 * 60 * 60;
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

let panelOpener = null;
watch(panel, async (next, previous) => {
	if (previous === "history" && next !== "history") clearGlow();
	if (next && !previous && document.activeElement instanceof HTMLElement) panelOpener = document.activeElement;
	if (next) {
		await nextTick();
		document.querySelector(".utility")?.focus();
	} else if (previous && panelOpener) {
		panelOpener.focus?.();
		panelOpener = null;
	}
});

const participant = computed(() => init.pov >= 0 && !missing.value.includes(init.name));
const practice = computed(() => participant.value && init.startingOptions.includes(102));
const gameOver = computed(() => finished.value || !!view.value?.over);
const actor = computed(() => view.value?.decision.seat ?? null);
const myTurn = computed(() => !gameOver.value && !replay.value && !!view.value?.options.length);
const waiting = computed(() => replay.value || (!gameOver.value && participant.value && !practice.value && !myTurn.value));
const kind = computed(() => view.value?.decision.kind);
const playerName = (seat) => (seat === view.value?.crown ? t("The Crown") : init.playerNames[seat] ?? `${t("Seat")} ${seat + 1}`);
// the Player Button holder answers some of the Crown's decisions
const forCrown = computed(() => view.value?.decision.proxy != null);
const title = computed(() => decisionTitle(kind.value, view.value, playerName) + (forCrown.value ? t(" (for the Crown)") : ""));
const label = (option) => describeOption(option, playerName, kind.value, view.value);
// Options with a board/card target are clicked there; the rest stay buttons. A target with several options asks which.
const targets = computed(() => {
	const map = new Map();
	if (!myTurn.value || endTurnReady.value) return map;
	for (const option of view.value.options) {
		const key = optionTarget(option, view.value);
		const text = label(option);
		if (key && !map.get(key)?.some((c) => c.label === text)) map.set(key, [...(map.get(key) ?? []), { option, label: text }]);
	}
	return map;
});
// Read-only targets for everyone else: the deciding seat's public options, never interactive.
const previewTargets = computed(() => previewTargetKeys(view.value, {
	myTurn: myTurn.value, gameOver: gameOver.value, replay: replay.value, endTurnReady: endTurnReady.value,
}));
// What is being decided: the Crown's own decision while players buy favors before it.
const topic = computed(() => crownDecision(view.value) ?? kind.value);
// Parliament: the law, its policy and the dial in a row above the board, only for the vote decisions.
const VOTE_KINDS = ["vote", "voteMore", "chooseLaw", "pickPolicy", "coalitionConsent", "newPm", "oldIdeas"];
const vote = computed(() => (VOTE_KINDS.includes(topic.value) && !gameOver.value ? view.value?.vote : null));
const showDial = computed(() => !!vote.value && (topic.value === "newPm" || vote.value.law != null));
const dialPosition = computed(() => {
	if (!view.value) return 0;
	if (["pickPolicy", "chooseLaw", "oldIdeas"].includes(topic.value)) return view.value.dial;
	if (topic.value === "newPm" && vote.value?.policy != null) return vote.value.policy;
	if (vote.value?.law != null && vote.value?.policy != null) return vote.value.policy;
	return view.value.dial;
});
const votedLaw = computed(() => vote.value && topic.value !== "chooseLaw" && (vote.value.law == null ? deregulationCard() : lawCard(vote.value.law))); // no law yet while one is chosen
// Laws to pick: the clickable options (Choose a law / old ideas), or the drawn laws when it is not my turn.
const drawn = computed(() => {
	if (topic.value !== "chooseLaw" && topic.value !== "oldIdeas") return [];
	const mine = [...targets.value.keys()].filter((key) => key.startsWith("law:")).map((key) => Number(key.slice(4)));
	return mine.length ? mine : vote.value?.drawn ?? [];
});
const favorCost = (key) => {
	const n = targets.value.get(key)?.[0]?.option.buyFavor?.cubes;
	return n == null ? "" : n === 1 ? t("1 cube") : t("%s cubes").replace("%s", n);
};
const peek = ref(null); // law art shown large on hover/focus, like the player-board card magnifier
const seatVote = (seat) => {
	const against = vote.value.against?.[seat] ?? 0;
	return against ? `${t("against")} ${against}` : (vote.value.for_votes ?? vote.value.forVotes)?.[seat] ? t("for") : "-";
};
const picked = ref(null);
const pickedAt = ref(null);
// Where the last click or Enter landed: a chooser opens there.
let lastAt = null;
const markAt = (event) => {
	if (event.type === "keydown" && !["Enter", " "].includes(event.key)) return;
	const rect = event.target.getBoundingClientRect?.();
	lastAt = event.detail && event.clientX ? { x: event.clientX, y: event.clientY } : rect && { x: rect.left + rect.width / 2, y: rect.top };
};
const isVote = (option) => kind.value === "vote" && typeof option === "object" && ("cast" in option || "coalition" in option);
const isStrategy = (option) => typeof option === "object" && "strategy" in option;
// The amount an option names, or the one it buys for the Crown.
const amountOf = optionAmount;
const isAmount = (option) => amountOf(option) != null;
// Many legal amounts (more than 4) are one stepper instead of a button each.
const amounts = computed(() => {
	const list = (view.value?.options ?? []).filter(isAmount).map(amountOf).sort((a, b) => a - b);
	return list.length > 4 ? list : [];
});
const amountOption = (n) => view.value.options.find((option) => amountOf(option) === n);
// Trade Place, second step: when the choices differ only by whose writer, the owner's player board is the target.
const ownerStep = computed(() => {
	const choices = picked.value && targets.value.get(picked.value);
	return choices?.length && choices.every(({ option }) => "place" in option) ? choices : null;
});
const shownTargets = computed(() => ownerStep.value
	? new Map(ownerStep.value.filter(({ option }) => option.place.owner !== 255).map((choice) => ["seat:" + choice.option.place.owner, [choice]]))
	: targets.value);
// The follow-ups of a clicked target, as chips in a bubble at the click (the Trade Place owner step uses the player boards instead).
const chooser = computed(() => {
	const choices = picked.value && !ownerStep.value && pickedAt.value && targets.value.get(picked.value);
	if (!choices) return null;
	const options = choices.map(({ option }) => option);
	return { chips: chipsFor(options, playerName, kind.value, view.value), question: pickQuestion(options, playerName, kind.value, view.value) ?? title.value };
});
const buttons = computed(() => {
	const options = ownerStep.value ? ownerStep.value.filter(({ option }) => option.place.owner === 255).map(({ option }) => option)
		: picked.value ? []
			: (view.value?.options ?? []).filter((option) => !optionTarget(option, view.value) && !isDraftCard(option));
	// Trade declaration: once regions are chosen, only Declare trade ends it (click a green region to drop it).
	return uniqueBy(kind.value === "tradeDeclare" && view.value.ctx.list.length ? options.filter((option) => option !== "no") : options, label);
});
const isDraftCard = (option) => kind.value === "setupDraft" && option != null && typeof option === "object" && "card" in option;
const draftCards = computed(() => (view.value?.options ?? []).filter(isDraftCard));
const latest = computed(() => (replay.value || !view.value ? {} : { rolls: view.value.lastRolls, notes: view.value.lastNotes?.map((note) => noteText(note, playerName)) }));
const short = (option) => shortOption(option, playerName, kind.value, view.value);
// The strip in engine order; the amount picker and the vote control each stand in, at the first of their options, for the many they replace.
const strip = computed(() => {
	const items = [], seen = new Set();
	for (const option of buttons.value) {
		const group = picked.value ? null : amounts.value.length && isAmount(option) ? "amount" : isVote(option) ? "vote" : isStrategy(option) ? "strategy" : null;
		if (!group) items.push({ option });
		else if (!seen.has(group)) { seen.add(group); items.push({ group }); }
	}
	return items;
});
const voteOptions = computed(() => (view.value?.options ?? []).filter(isVote));
const strategyOptions = computed(() => (view.value?.options ?? []).filter(isStrategy));
const zoneName = (zone) => label({ zone }).replace(/ sea$/, "");
const hint = computed(() => !myTurn.value ? "" : chooser.value ? chooser.value.question : ownerStep.value ? t("Click the player whose writer fills this order") : decisionHint(kind.value, view.value, [...shownTargets.value.keys()], playerName));
// Targets on the player boards sit below the map: the hint scrolls to them.
const hintScrolls = computed(() => [...shownTargets.value.keys()].some((key) => /^(seat|ent|firm):/.test(key) || (kind.value === "blackmailWindow" && key.startsWith("london:"))));
const scrollToTargets = () => document.querySelector(".playerSection .legalTarget")?.scrollIntoView({ behavior: "smooth", block: "center" });
function pick(key) {
	const choices = shownTargets.value.get(key) ?? [];
	if (choices.length === 1) choose(choices[0].option);
	else if (choices.length) { picked.value = key; pickedAt.value = lastAt ?? { x: window.innerWidth / 2, y: window.innerHeight / 3 }; }
}
watch(() => JSON.stringify(view.value?.options), () => { picked.value = null; }); // polling swaps in an equal position: keep the bubble
watch(endTurnReady, (ready) => { if (ready) picked.value = null; });
// Binding transfers: any seated player, at any time, also off turn.
const transfers = computed(() => (replay.value || gameOver.value ? [] : view.value?.transfers ?? []));
const requestOptions = computed(() => replay.value || gameOver.value ? [] : committedView.value?.requestOptions ?? []);
const visibleRequests = computed(() => replay.value || gameOver.value ? [] : transferRequests.value);
const requestGiver = (entry) => Object.values(entry.option)[0].from;
const isIncoming = (entry) => requestGiver(entry) === (init.selectedSeat ?? (practice.value ? committedView.value?.decision.seat : init.pov));
function negotiate(operation, optionOrEntry) {
	if (disabled.value || draft.value) return;
	const data = operation === "ask" ? { option: optionOrEntry } : { requestID: optionOrEntry.id };
	submitTurn({ action: "transferRequest", operation, ...data, latestUpdate: latestUpdate.value, rulesVersion: rulesVersion.value });
}
const seats = computed(() => view.value ? view.value.players.map((_, seat) => seat) : []);
const disabled = computed(() => busy.value || !!pendingMove.value || reloadRequired.value || refreshNeeded.value);
const kickoutTargetName = computed(() => (actor.value == null ? "" : playerName(actor.value)));
const myKickoutVote = computed(() => (init.name ? kickoutVotes.value[init.name] ?? null : null));
const ownVoteForTarget = computed(() => {
	const vote = myKickoutVote.value;
	return Array.isArray(vote) && vote[0] === kickoutTargetName.value ? vote : null;
});
const kickoutVotesForTarget = computed(() => Object.entries(kickoutVotes.value)
	.filter(([, vote]) => Array.isArray(vote) && vote[0] === kickoutTargetName.value));
const kickoutVoterNames = computed(() => kickoutVotesForTarget.value.map(([voter]) => voter).join(", "));
const canKickNow = computed(() => kickoutThreshold.value <= 1 ||
	(!!ownVoteForTarget.value && Date.now() - Number(ownVoteForTarget.value[1] || 0) >= KICKOUT_SOLO_DELAY_MS));
const kickoutVisible = computed(() => participant.value && !practice.value && !gameOver.value && !replay.value &&
	!draft.value && !myTurn.value && kickoutRequired.value > 0 && actor.value != null && actor.value !== init.pov);
const canKick = kickoutVisible;
const kickoutLabel = computed(() => kickoutThreshold.value > 1 ? t("Vote to kick out") : t("Kick out"));
function computeFlexiRemaining() {
	if (actor.value == null) return -1;
	const used = (flexiData.value ?? []).find((entry) => Array.isArray(entry) && entry[0] === kickoutTargetName.value)?.[1] ?? 0;
	return Math.max(0, FLEXI_BANK_SECONDS - Number(used || 0) + Number(seconds.value || 0));
}
function refreshFlexiRemaining() {
	const relevant = kickoutRequired.value === 1 && actor.value != null;
	flexiRemaining.value = relevant ? computeFlexiRemaining() : -1;
}
watch([kickoutRequired, actor, seconds, flexiData], refreshFlexiRemaining, { immediate: true });
const formatDuration = (total) => {
	const value = Math.max(0, Math.floor(Number(total) || 0));
	return `${String(Math.floor(value / 3600)).padStart(2, "0")}:${String(Math.floor((value % 3600) / 60)).padStart(2, "0")}:${String(value % 60).padStart(2, "0")}`;
};
const statusLabels = computed(() => ({
	turn: view.value?.turn ? t("Turn") + " " + view.value.turn : "",
	yourTurn: t("YOUR TURN"), gameOver: t("Game over"), replay: t("Replay"),
	waitingNext: t("Waiting for the next turn"),
}));
const closePanelOnEscape = (event) => {
	if (event.key === "Escape" && panel.value && !document.querySelector(".chooser, .transferPop, .spendPop")) panel.value = "";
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
		const data = await post("history"); // each row carries the bits of its position (before) that its label needs
		check(data);
		if (version === latestUpdate.value) history.value = data.history;
	} catch (failure) {
		historyError.value = failure.message;
	} finally {
		if (version === latestUpdate.value) historyLoading.value = false;
	}
}

// An unsaved draft is lost on reload; ask the browser to warn.
const warnUnload = (event) => event.preventDefault();
watch(draft, (value) => window[value ? "addEventListener" : "removeEventListener"]("beforeunload", warnUnload));

function discardDraft() {
	draft.value = null;
	endTurnReady.value = false;
	revealPending.value = false;
	view.value = committedView.value;
}

async function startReplay(step, fromPage = false) {
	if ((replay.value && !fromPage) || replayLoading.value) return;
	if (draft.value && !fromPage) {
		error.value = t("Finish or reset your current choices before opening Replay.");
		return;
	}
	error.value = "";
	replayLoading.value = true;
	try {
		const data = await post("replayData", init.spoilerFree && fromPage ? { maxStep: step ?? 0 } : {});
		check(data);
		if (data.reload) reloadRequired.value = true;
		discardDraft();
		if (!fromPage) liveHeld = { view: view.value, committedView: committedView.value, history: history.value };
		replay.value = true;
		replayState.value = createReplay(data, liveHeld, step ?? data.last);
		history.value = data.rows;
		panel.value = "history";
		showStep(replayState.value.step);
	} catch (failure) {
		error.value = failure.message;
	} finally {
		replayLoading.value = false;
	}
}

function showStep(to) {
	view.value = replayState.value.goTo(to);
	setGlowFromRow(rowForStep(replayState.value.rows, replayState.value.step));
	window.history.replaceState(null, "", replayLink(replayState.value.step));
}

function stopReplay() {
	const live = replayState.value?.stop();
	if (!live) return window.location.assign(showLink);
	replay.value = false;
	replayState.value = null;
	clearGlow();
	({ view: view.value, committedView: committedView.value, history: history.value } = live);
	liveHeld = null;
	panel.value = "";
	window.history.replaceState(null, "", showLink);
	poll();
}

function replayKey(event) {
	if (!replayState.value || replayLoading.value || event.ctrlKey || event.metaKey || event.altKey) return;
	if (event.target.closest?.("input, textarea, select, [contenteditable='true']")) return;
	if (event.key === "ArrowLeft") {
		event.preventDefault();
		showStep(replayState.value.step - 1);
	} else if (event.key === "ArrowRight") {
		event.preventDefault();
		showStep(replayState.value.step + 1);
	}
}

function replayActionText(row) {
	const full = historyLabel(row, playerName, view.value);
	if (row.seat == null) return full;
	const prefix = playerName(row.seat) + " ";
	return full.startsWith(prefix) ? full.slice(prefix.length) : full;
}

function stepReplay(amount) {
	const state = replayState.value;
	if (!state) return;
	if (amount === -99) showStep(0);
	else if (amount === 99) showStep(state.last);
	else if (amount === -9) showStep(state.step - 5);
	else if (amount === 9) showStep(state.step + 5);
	else showStep(state.step + amount);
}

function myLastReplayStep() {
	const state = replayState.value;
	if (!state || init.pov < 0) return null;
	const seat = init.selectedSeat ?? init.pov;
	let found = null;
	for (const row of state.rows) {
		if (row.seat === seat && row.step < state.step && (found === null || row.step > found)) found = row.step;
	}
	return found;
}

function toggleReplayHistory() {
	panel.value = panel.value === "history" ? "" : "history";
}

async function copyReplayUrl() {
	const state = replayState.value;
	if (!state) return;
	const url = window.location.origin + replayLink(state.step);
	try {
		await navigator.clipboard.writeText(url);
	} catch {
		const field = document.createElement("textarea");
		field.value = url;
		document.body.appendChild(field);
		field.select();
		document.execCommand("copy");
		document.body.removeChild(field);
	}
	replayCopyMessage.value = t("URL copied");
	clearTimeout(replayCopyTimer);
	replayCopyTimer = setTimeout(() => (replayCopyMessage.value = ""), 2000);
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
		console.error("Could not read JCS chat", failure);
	}
}

function applyPosition(data) {
	if (data.transferRequests !== undefined) transferRequests.value = data.transferRequests;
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
	if (data.KickoutFlexiDataArray !== undefined) flexiData.value = data.KickoutFlexiDataArray ?? [];
	if (data.kickoutVotesData !== undefined) kickoutVotes.value = parseVotes(data.kickoutVotesData);
	if (data.kickoutVoteThreshold !== undefined) kickoutThreshold.value = Math.max(1, Number(data.kickoutVoteThreshold) || 1);
}

async function poll() {
	if (polling || busy.value || pendingMove.value || replay.value || reloadRequired.value) return;
	polling = true;
	const gameAtRequest = gameRevision;
	const chatAtRequest = chatRevision;
	try {
		const data = await post("poll", { latestUpdate: latestUpdate.value });
		check(data);
		if (data.reload) reloadRequired.value = true;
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
		console.error("Could not refresh JCS", failure);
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
				if (data.votesData !== undefined) kickoutVotes.value = parseVotes(data.votesData);
				if (data.threshold !== undefined) kickoutThreshold.value = Math.max(1, Number(data.threshold) || 1);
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

function choose(option, transfer = false) {
	if (disabled.value || endTurnReady.value || !(myTurn.value || transfer)) return;
	picked.value = null; // the chooser bubble closes with the choice
	const actionID = draft.value?.actionID ?? Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join("");
	if (transfer) {
		// Binding transfers save immediately and do not enter the turn draft or End turn flow.
		const payload = makeMove(init.gameID, latestUpdate.value, rulesVersion.value, [option], actionID);
		pendingMove.value = payload;
		submitTurn(payload);
		return;
	}
	previewActions([...(draft.value?.actions ?? []), option], actionID);
}

// Undo one choice: preview the turn without it (none left = the saved position).
function undo() {
	if (disabled.value || !draft.value) return;
	const actions = draft.value.actions.slice(0, -1);
	if (actions.length) previewActions(actions, draft.value.actionID);
	else discardDraft();
}

async function previewActions(actions, actionID) {
	const payload = makeMove(init.gameID, latestUpdate.value, rulesVersion.value, actions, actionID);
	busy.value = true;
	gameRevision += 1;
	error.value = "";
	try {
		const data = await post("turn", { ...payload, action: "preview" });
		if (data.reload) reloadRequired.value = true;
		if (data.syncError) {
			discardDraft();
			refreshNeeded.value = true;
			error.value = t("The position changed. Loading the latest position.");
		} else {
			check(data);
			// Never end the turn here: a reveal (or the batch cap) waits for End turn like a handoff.
			draft.value = payload;
			revealPending.value = !!data.commitRequired || actions.length === 64;
			endTurnReady.value = revealPending.value || !!data.handoff;
			if (!revealPending.value) view.value = JSON.parse(data.gameData);
		}
	} catch (failure) {
		error.value = failure.message;
	} finally {
		busy.value = false;
	}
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
	if (name === "replay" && draft.value) {
		error.value = t("Finish or reset your current choices before opening Replay.");
		return;
	}
	if (name === "rewind" && (practice.value || (view.value?.config?.players === 1 && view.value?.crown != null))) return rewind();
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
	if (init.spoilerFree) startReplay(Math.max(0, (Number(init.replayStep) || 1) - 1), true);
	else {
	poll();
	pollTimer = setInterval(poll, 5000);
	if (!gameOver.value) {
		clockTimer = setInterval(() => {
			if (gameOver.value) { clearInterval(clockTimer); clockTimer = undefined; return; }
			if (seconds.value > 0) seconds.value -= 1;
			if (kickoutRequired.value === 1 && flexiRemaining.value > 0) flexiRemaining.value -= 1;
		}, 1000);
	}
	}
	window.addEventListener("keydown", replayKey);
	window.addEventListener("keydown", closePanelOnEscape);
	for (const type of ["click", "keydown"]) document.addEventListener(type, markAt, true);
});
onBeforeUnmount(() => {
	menuObserver?.disconnect();
	clearInterval(pollTimer);
	clearInterval(clockTimer);
	clearTimeout(zoomTimer);
	clearTimeout(replayCopyTimer);
	window.removeEventListener("keydown", replayKey);
	window.removeEventListener("keydown", closePanelOnEscape);
	for (const type of ["click", "keydown"]) document.removeEventListener(type, markAt, true);
});
</script>

<template>
	<TopMenu :init="init" :actor="actor" :order="seats" :player-name="playerName"
		:phase="replay ? t('Replay') : gameOver ? t('Game over') : readable(view?.phase)" :panel="panel" :participant="participant && !replay"
		:finished="gameOver" :busy="disabled || !!draft" :has-notes="!!notes" :connection="connection"
		:replay-url="replay ? '' : replayLink(0)" :replaying="replay" @seat="switchSeat"
		:seconds="participant && !practice && !replay ? seconds : -1"
		:flexi-seconds="participant && !practice && !replay ? flexiRemaining : -1" :kickout-required="participant && !practice && !replay ? kickoutRequired : 0"
		:chat-notification="chatNotification" :zoom="zoom" @panel="togglePanel" @zoom="setZoom" />
	<GameStatusBanner :labels="statusLabels" :phase="view && !gameOver ? readable(view.phase) : ''"
		:action="endTurnReady ? t('End your turn') : title" :is-my-turn="myTurn || endTurnReady" :is-game-over="gameOver" :is-replay="replay"
		:player="endTurnReady || actor == null ? null : { name: playerName(actor), background: seatColours[actor] }">
	</GameStatusBanner>
	<transition name="slideBug">
		<div id="bugReport" v-if="panel === 'bug'">
			<BugReportForm game-code="JCS" :game-id="init.gameID" :get-game-data="() => JSON.stringify(view)" @close="panel = ''" />
		</div>
	</transition>
	<UtilityPanels :view="view" :panel="panel" :name="init.name" :notes="notes" :messages="chatMessages" :player-names="init.playerNames"
		:events="history" :history-error="historyError" :history-loading="historyLoading" :replay-step="replayState?.step ?? null" @step="showStep" @preview="previewHistory"
		 :busy="disabled || !!draft" :practice="practice" :game-name="init.gameName" :missing="missing"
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
			<div v-if="replayLoading" class="progress-bar indeterminate" id="progressBarID" role="progressbar" aria-busy="true">
				<div id="pBarEl"></div><span id="pBarTextEl"></span>
			</div>
			<nav v-if="replayState && !replayLoading" id="replayArea" :class="{ replayAtBottom }" :aria-label="t('Replay controls')">
				<b>{{ t("Replay") }}</b>
				<button v-if="init.pov >= 0" type="button" class="actionsLineButton" :disabled="myLastReplayStep() === null" @click="showStep(myLastReplayStep())">{{ t("Back to my last move") }}</button>
				<button type="button" class="actionsLineButton" :disabled="replayState.step <= 0" :aria-label="t('First step')" :title="t('First step')" @click="stepReplay(-99)">|&lt;</button>
				<button type="button" class="actionsLineButton" :disabled="replayState.step <= 0" :aria-label="t('Back 5 steps')" :title="t('Back 5 steps')" @click="stepReplay(-9)">&lt;&lt;</button>
				<button type="button" class="actionsLineButton" :disabled="replayState.step <= 0" :aria-label="t('Previous step')" :title="t('Previous step')" @click="stepReplay(-1)">&lt;</button>
				<input type="range" min="0" :max="replayState.last" :value="replayState.step" :aria-label="t('Replay step')"
					@input="showStep($event.target.value)" />
				<span class="replayStepSpan">{{ replayState.step + 1 }} / {{ replayState.last + 1 }}</span>
				<button type="button" class="actionsLineButton" :disabled="replayState.step >= replayState.last" :aria-label="t('Next step')" :title="t('Next step')" @click="stepReplay(1)">&gt;</button>
				<button type="button" class="actionsLineButton" :disabled="replayState.step >= replayState.last" :aria-label="t('Forward 5 steps')" :title="t('Forward 5 steps')" @click="stepReplay(9)">&gt;&gt;</button>
				<button type="button" class="actionsLineButton" :disabled="replayState.step >= replayState.last" :aria-label="t('Last step')" :title="t('Last step')" @click="stepReplay(99)">&gt;|</button>
				<button type="button" class="actionsLineButton" @click="toggleReplayHistory">{{ t("History") }}</button>
				<button type="button" class="actionsLineButton" :aria-label="t('Move UI')" :title="t('Move UI')" @click="replayAtBottom = !replayAtBottom">{{ replayAtBottom ? "▲" : "▼" }}</button>
				<button id="copyURLbutton" type="button" class="actionsLineButton" @click="copyReplayUrl">{{ t("Copy URL to this move") }}</button>
				<button type="button" class="actionsLineButton" @click="stopReplay">{{ t("Exit Replay") }}</button>
				<span v-if="replayCopyMessage" class="replayCopyMessage" role="status">{{ replayCopyMessage }}</span>
				<div v-if="currentReplayRow" class="replayActionLine">
					<div class="replaySummary">
						<span v-if="currentReplayRow.seat != null" class="replayPlayerName" :style="{ backgroundColor: seatColours[currentReplayRow.seat] }">{{ playerName(currentReplayRow.seat) }}</span>
						<span>{{ replayActionText(currentReplayRow) }}</span>
					</div>
				</div>
			</nav>			<template v-if="view">
								<GameOverPanel v-if="view.over && !replay" :view="view" :player-name="playerName" :missing="missing" :game-id="init.gameID" />
				<section v-if="draft || myTurn || canKick || transfers.length || requestOptions.length || visibleRequests.length || latest.rolls?.length || latest.notes?.length || (participant && !practice && !replay && !gameOver)"
					class="actionArea" :aria-label="t('Actions')">
					<template v-if="myTurn && !endTurnReady">
						<div class="decision">
							<button v-if="hint && hintScrolls" type="button" class="actionHint scrolls" :title="t('Show the highlighted cards')" @click="scrollToTargets">{{ hint }} ↓</button>
							<p v-else-if="hint" class="actionHint">{{ hint }}</p>
							<div :key="latestUpdate" class="choiceList">
								<template v-for="(cardOpt, ci) in draftCards" :key="'draft' + ci">
									<button type="button" class="setupDraftCard" :disabled="disabled" :title="label(cardOpt)" :aria-label="label(cardOpt)" @click="choose(cardOpt)">
										<img :src="setupCard(cardOpt.card)" :alt="label(cardOpt)" />
									</button>
								</template>
								<template v-for="(item, index) in strip" :key="index">
									<AmountPicker v-if="item.group === 'amount'" :amounts="amounts" :disabled="disabled"
										:label="(n) => label(amountOption(n))" @choose="choose(amountOption($event))" />
									<StrategyControl v-else-if="item.group === 'strategy'" :options="strategyOptions" :label="label" :zone-name="zoneName" :disabled="disabled" @choose="choose($event)" />
									<VoteControl v-else-if="item.group === 'vote'" :options="voteOptions" :label="label" :short="short" :disabled="disabled" @choose="choose($event)" />
									<button v-else type="button" class="actionsLineButton" :disabled="disabled" :title="label(item.option)" :aria-label="label(item.option)" @click="choose(item.option)">{{ short(item.option).text }}</button>
								</template>
								<button v-if="picked && ownerStep" type="button" class="actionsLineButton" @click="picked = null">{{ t("Cancel") }}</button>
							</div>
						</div>
					</template>
					<div v-if="visibleRequests.length" class="transferRequests" :aria-label="t('Transfer requests')" aria-live="polite">
						<article v-for="entry in visibleRequests" :key="entry.id" class="transferRequest" :class="{ incoming: isIncoming(entry) }">
							<div class="transferRequestText">
								<b>{{ isIncoming(entry) ? playerName(entry.by) + ' ' + t("asks you") : t("Waiting for") + ' ' + playerName(requestGiver(entry)) }}</b>
								<span>{{ label(entry.option) }}</span>
							</div>
							<div class="transferRequestButtons">
								<template v-if="isIncoming(entry)">
									<button type="button" class="actionsLineButton" :disabled="disabled || !!draft" @click="negotiate('accept', entry)">{{ t("Give now") }}</button>
									<button type="button" class="actionsLineButton" :disabled="disabled || !!draft" @click="negotiate('decline', entry)">{{ t("Decline") }}</button>
								</template>
								<button v-else type="button" class="actionsLineButton" :disabled="disabled || !!draft" @click="negotiate('cancel', entry)">{{ t("Cancel request") }}</button>
							</div>
						</article>
						<p v-if="draft">{{ t("Finish or reset your current choices before responding to a request.") }}</p>
					</div>
					<div v-if="transfers.length || requestOptions.length || latest.rolls?.length || latest.notes?.length" class="transferTools">
						<TransferPanel v-if="transfers.length || requestOptions.length" :transfers="transfers" :request-options="requestOptions" :label="label" :player-name="playerName" :disabled="disabled" :request-disabled="!!draft" :crown="view.crown" @give="choose($event, true)" @ask="negotiate('ask', $event)" />
						<RollResult :rolls="latest.rolls" :notes="latest.notes" />
					</div>
				<div v-if="draft" class="gameUtilities turnControls">
						<span v-if="revealPending" role="status">{{ t("This choice rolls dice or draws. End turn to resolve it, or undo.") }}</span>
						<span v-else-if="endTurnReady" role="status">{{ t("Your turn is done. End turn to pass it on, or undo.") }}</span>
						<button type="button" class="actionsLineButton" :disabled="disabled" @click="undo">{{ t("Undo") }}</button>
						<button type="button" class="actionsLineButton" :disabled="disabled" @click="discardDraft">{{ t("Reset turn") }}</button>
						<button v-if="endTurnReady" type="button" class="actionsLineButton" :disabled="disabled" @click="commitDraft()">{{ t("End turn") }}</button>
					</div>
					<div class="gameUtilities" v-if="participant && !practice && !replay && !draft && !gameOver">
						<button v-if="myTurn && !confirmation" type="button" class="actionsLineButton" :disabled="disabled" @click="confirm('resign')">{{ t("Resign") }}</button>
						<div v-if="confirmation === 'resign'" class="resignConfirm" role="group" :aria-label="t('Confirm resignation')">
							<p>{{ t("Are you sure you want to resign?") }}</p>
							<p>{{ t("Resigning unbalances the game for the other players.") }}</p>
							<p>{{ t("Please carry on playing if you can.") }}</p>
							<p>{{ t("You can still compete for a better score.") }}</p>
							<button type="button" class="actionsLineButton" :disabled="disabled" @click="performConfirmed">{{ t("Confirm Resignation") }}</button>
							<button type="button" class="actionsLineButton" @click="confirmation = ''">{{ t("Carry on playing") }}</button>
						</div>
					</div>
					<div v-if="kickoutVisible" class="kickoutArea">
						<template v-if="kickoutRequired === 1">
							<p>{{ playerName(actor) }} {{ t("has used all their standard kickout time.") }}</p>
							<p v-if="flexiRemaining >= 0" :class="{ kickoutTimerBlink: flexiRemaining < 60 }">{{ t("Remaining flex-time:") }} {{ formatDuration(flexiRemaining) }}</p>
						</template>
						<template v-else>
							<p>{{ playerName(actor) }} {{ t("has timed out.") }}</p>
							<p>{{ t("Votes") }}: {{ kickoutVotesForTarget.length }}/{{ kickoutThreshold }}<template v-if="kickoutVoterNames"> · {{ kickoutVoterNames }}</template></p>
							<template v-if="confirmation === 'kickout'">
								<span>{{ kickoutLabel }} {{ playerName(actor) }}?</span>
								<button type="button" class="actionsLineButton" :disabled="disabled" @click="performConfirmed">{{ t("Confirm") }}</button>
								<button type="button" class="actionsLineButton" @click="confirmation = ''">{{ t("Cancel") }}</button>
							</template>
							<button v-else-if="canKickNow" type="button" class="actionsLineButton" :disabled="disabled" @click="confirm('kickout')">{{ t("Confirm kickout") }}</button>
							<button v-else-if="!ownVoteForTarget" type="button" class="actionsLineButton" :disabled="disabled" @click="confirm('kickout')">{{ kickoutLabel }} {{ playerName(actor) }}</button>
							<p v-else role="status">{{ t("You voted to kick out") }} {{ playerName(actor) }}. {{ t("Waiting for the other players.") }}</p>
						</template>
					</div>
				</section>
				<Chooser v-if="chooser" :chips="chooser.chips" :question="chooser.question" :at="pickedAt" :disabled="disabled" @choose="choose($event)" @close="picked = null" />
				<aside v-if="vote" class="votePanel" :aria-label="t('Parliament')">
					<span v-if="votedLaw" class="lawThumb" tabindex="0" :aria-label="vote.law == null ? t('Deregulation') : lawName(vote.law)"
						@mouseenter="peek = votedLaw" @mouseleave="peek = null" @focusin="peek = votedLaw" @focusout="peek = null">
						<img :src="votedLaw" alt="" />
					</span>
					<div v-if="votedLaw" class="voteInfo">
						<strong>{{ vote.law == null ? t("Deregulation") : lawName(vote.law) }}</strong>
						<div v-if="vote.policy != null">{{ t("Policy") }}: {{ policyName(vote.policy) }}</div>
						<div>{{ t("Support") }}: {{ vote.support }}</div>
						<div v-for="seat in seats" :key="seat"><span class="seatMarker" :style="{ background: seatColours[seat] }"></span>
							{{ playerName(seat) }}: {{ seatVote(seat) }}</div>
					</div>
					<Dial v-if="showDial" :position="dialPosition" :targets="shownTargets" :disabled="disabled" @pick="pick" @choose="choose($event)" />
					<div v-if="drawn.length" class="drawnLaws">
						<span v-for="law in drawn" :key="law" class="lawCard" @mouseenter="peek = lawCard(law)" @mouseleave="peek = null" @focusin="peek = lawCard(law)" @focusout="peek = null">
							<button type="button" :disabled="disabled || !targets.has('law:' + law)" :class="{ legalTarget: targets.has('law:' + law) }"
								:aria-label="targets.has('law:' + law) ? targetName(lawName(law), targets.get('law:' + law).map((c) => c.label)) : lawName(law)"
								@click="pick('law:' + law)"><img :src="lawCard(law)" :alt="lawName(law)" :title="lawName(law)" /><span v-if="favorCost('law:' + law)" class="favorCost">{{ favorCost('law:' + law) }}</span></button>
						</span>
					</div>
				</aside>
				<img v-if="peek" class="peek" :src="peek" alt="" />
				<div class="boardAndMarket">
					<BoardArea :view="view" :zoom="zoom" :player-name="playerName" :targets="shownTargets" :preview-targets="previewTargets" :disabled="disabled" :glow="glowTargets" @pick="pick" @choose="choose($event)" />
					<PlayerArea :view="view" :player-name="playerName" :missing="missing" :finished="gameOver" :targets="shownTargets" :preview-targets="previewTargets" :glow="glowTargets" :you="participant && !practice && !replay ? init.pov : -1" @pick="pick" />
				</div>
			</template>
			<p v-else class="errorText" role="alert">{{ t("The position could not be loaded.") }}</p>
		</div>
	</main>

	<footer id="footer">
		<div class="content">
			<img :src="init.iconBase + 'JCSbox.webp'" class="cover" alt="" />
			<p>{{ t("John Company: Second Edition is designed by Cole Wehrle and published by Wehrlegig Games, and is licensed under") }} <a href="https://creativecommons.org/licenses/by-nc-sa/4.0/" target="_blank" rel="noopener">CC BY-NC-SA 4.0</a></p>
			<p>{{ t("Online implementation by Online Board Gamers") }}<br />{{ t("Menu icons from") }} <a href="https://game-icons.net/">game-icons.net</a></p>
		</div>
	</footer>
</template>
