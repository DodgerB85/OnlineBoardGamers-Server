<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import aiWorkerSource from "./ai.worker.js?raw";
import GameCard from "./components/GameCard.vue";
import GameStatusBanner from "@common/GameStatusBanner.vue";
import TopMenu from "./components/TopMenu.vue";
import UtilityPanels from "./components/UtilityPanels.vue";
import BugReportForm from "../../../Lobby/static/Lobby/common/BugReportForm.vue";
import BoardArea from "./components/BoardArea.vue";
import MarketArea from "./components/MarketArea.vue";
import PlayerArea from "./components/PlayerArea.vue";
import ExpansionArea from "./components/ExpansionArea.vue";
import BattleGroupChoice from "./components/BattleGroupChoice.vue";
import GameOverPanel from "./components/GameOverPanel.vue";
import TurnNudge from "./components/TurnNudge.vue";
import { backURL, icons } from "./art.js";
import { cardIndex, contextCard, decisionTitle, describeOption, empireColours, endsTurn, empireName, empires, historyLabel, historyName, historyTargets, pickTargets, playSlots, readable, seatColours } from "./labels.js";
import { makeMove, readChat, replayURL, sendJSON, t, tf } from "./protocol.js";
import { createReplay, previousOwnTurnStep } from "./replay.js";
import { readableTextColour } from "@common/statusBannerLabels.js";
import { broadcastChatUpdate, broadcastGameUpdate, startWebSocket, stopWebSocket } from "./backend/PPFwebsocket.js";
import "./style.css";

const init = window.initData;
const [mapLayout, unitArtChoice] = init.preferredPPFoptions || [0, 0];
const cardMap = mapLayout === 1;
const unitArt = ["icons", "cards", "physical"][unitArtChoice] ?? "icons";
const replay = ref(Boolean(init.spoilerFree));
const replayState = ref(null);
const replayLoading = ref(false);
const replayAtBottom = ref(false);
const replayCopyMessage = ref("");
let replayCopyTimer = null;
let liveHeld = null;
const view = ref(init.gameData ? JSON.parse(init.gameData) : null);
const committedView = ref(view.value);
const draft = ref(null);
const pendingChoiceLabel = ref("");
const pendingEndsTurn = ref(false);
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
const missing = ref(init.missingPlayers ?? []);
const kickoutRequired = ref(Number(init.kickoutRequired) || 0);
const seconds = ref(init.secondsToNextKickout ?? -1);
const parseVotes = (value) => {
	if (!value) return {};
	if (typeof value !== "string") return value;
	try {
		return JSON.parse(value) || {};
	} catch {
		return {};
	}
};
const flexiData = ref(init.KickoutFlexiDataArray ?? []);
const kickoutVotes = ref(parseVotes(init.kickoutVotesData));
const kickoutThreshold = ref(Math.max(1, Number(init.kickoutVoteThreshold) || 1));
const FLEXI_BANK_SECONDS = 24 * 60 * 60;
const KICKOUT_SOLO_DELAY_MS = 2 * 24 * 60 * 60 * 1000;
const flexiRemaining = ref(-1);
const nowMs = ref(Date.now());
const resignConfirm = ref(false);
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
const connection = ref("offline");
const busy = ref(false);
const pendingMove = ref(null);
const reloadRequired = ref(false);
const refreshNeeded = ref(false);
const message = ref("");
const error = ref("");
const peek = ref(null);
const choices = ref(null);
const footerBox = ref(init.iconBase + "PPFbox.jpg");
let fallbackTimer;
let clockTimer;
let menuObserver;
let polling = false;
let gameRevision = 0;
let chatRevision = 0;
let chatBusy = false;
let zoomTimer;
let zoomSave = Promise.resolve();

watch(panel, (next, previous) => {
	if (previous === "history" && next !== "history") clearGlow();
});

const participant = computed(() => init.pov >= 0 && !missing.value.includes(init.name));
const practice = computed(() => participant.value && init.startingOptions.includes(102));
const gameOver = computed(() => finished.value || !!view.value?.over);
const actor = computed(() => view.value?.decision.player);
const myTurn = computed(() => !gameOver.value && !replay.value && !!view.value?.options.length);
const waiting = computed(() => replay.value || (!gameOver.value && participant.value && !practice.value && !myTurn.value && !pendingChoiceLabel.value));
const kind = computed(() => view.value?.decision.kind);
const title = computed(() => !pendingChoiceLabel.value ? decisionTitle(kind.value, view.value?.context)
	: pendingEndsTurn.value ? t("End your turn?") : t("Confirm your choice"));
const cards = computed(() => view.value ? cardIndex(view.value) : new Map());
const detailCard = computed(() => view.value ? contextCard(view.value) : null);
const spies = computed(() => new Map(view.value?.spies.map((entry) => [entry.card, entry])));
const rupees = computed(() => new Map(view.value?.market.flat().filter(Boolean).map((slot) => [slot.card.id, slot.rupees])));
const offeredCard = computed(() => kind.value === "handSaleResponse" ? view.value.context?.offeredCard : null);
const BOT_NAME = "PaxBot"; // a resigned or kicked seat plays on under this name; history keeps the real one
const realName = (seat) => init.playerNames[seat] ?? `${t("Seat")} ${seat + 1}`;
const playerName = (seat) => missing.value.includes(realName(seat)) ? BOT_NAME : realName(seat);
const departedSeats = computed(() => {
	const seats = new Set();
	for (const seat of missing.value) {
		const index = init.playerNames.indexOf(seat);
		if (index >= 0) seats.add(index);
	}
	return seats;
});
const historySeatName = (seat) => historyName(seat, init.playerNames, [...departedSeats.value]);
const startLiveUpdates = () => {
	if (init.spoilerFree || init.startingOptions?.includes(102) || !init.gameID) return;
	startWebSocket({
		gameID: init.gameID,
		getLatest: () => latestUpdate.value,
		onConnection: (state) => { connection.value = state; },
		onNewer: () => poll(),
		onChat: () => poll(),
	});
};
const directRewind = computed(() => practice.value || !!init.aiSeats?.length);
const kickoutTargetName = computed(() => actor.value == null ? "" : realName(actor.value));
const myKickoutVote = computed(() => init.name ? kickoutVotes.value[init.name] ?? null : null);
const ownVoteForTarget = computed(() => {
	const vote = myKickoutVote.value;
	return Array.isArray(vote) && vote[0] === kickoutTargetName.value ? vote : null;
});
const kickoutVotesForTarget = computed(() => Object.entries(kickoutVotes.value)
	.filter(([, vote]) => Array.isArray(vote) && vote[0] === kickoutTargetName.value));
const kickoutVoterNames = computed(() => kickoutVotesForTarget.value.map(([voter]) => voter).join(", "));
const canKickNow = computed(() => kickoutThreshold.value <= 1 ||
	(!!ownVoteForTarget.value && nowMs.value - Number(ownVoteForTarget.value[1] || 0) >= KICKOUT_SOLO_DELAY_MS));
const kickoutVisible = computed(() => participant.value && !practice.value && !gameOver.value && !replay.value &&
	!draft.value && kickoutRequired.value > 0 && actor.value != null && actor.value !== init.pov &&
	!(init.aiSeats ?? []).includes(actor.value));
function computeFlexiRemaining(seat) {
	if (seat == null) return -1;
	const used = (flexiData.value ?? []).find((entry) => Array.isArray(entry) && entry[0] === realName(seat))?.[1] ?? 0;
	return Math.max(0, FLEXI_BANK_SECONDS - Number(used || 0) + Number(seconds.value || 0));
}
function refreshFlexiRemaining() {
	const relevant = kickoutRequired.value === 1 && actor.value != null && !(init.aiSeats ?? []).includes(actor.value);
	flexiRemaining.value = relevant ? computeFlexiRemaining(actor.value) : -1;
}
watch([kickoutRequired, actor, seconds, flexiData], refreshFlexiRemaining, { immediate: true });
const formatDuration = (total) => {
	const value = Math.max(0, Math.floor(Number(total) || 0));
	return `${String(Math.floor(value / 3600)).padStart(2, "0")}:${String(Math.floor((value % 3600) / 60)).padStart(2, "0")}:${String(value % 60).padStart(2, "0")}`;
};
const labelledOptions = computed(() => {
	if (!myTurn.value || pendingChoiceLabel.value) return [];
	return view.value.options.flatMap((option, index) => {
		const picks = pickTargets(option, view.value);
		return (picks.length ? picks : [{}]).map(({ target, follow }, part) => ({
			option,
			follow,
			index: `${index}.${part}`,
			target,
			label: describeOption(follow ?? option, view.value, playerName, cards.value, true),
		}));
	});
});
// Options grouped by the thing clicked for them; whatever has no target stays a button.
const targets = computed(() => {
	const map = new Map();
	for (const entry of labelledOptions.value) if (entry.target) map.set(entry.target, [...(map.get(entry.target) ?? []), entry]);
	return map;
});
const buttonOptions = computed(() => pickKey.value ? [] : labelledOptions.value.filter(({ option, target }) => !target && !option.side && !option.step));
const pickKey = ref(null);
// "Light what you name": say so when every highlighted target is below the visible page
const targetsBelow = ref(false);
function checkFold() {
	const tops = [...document.querySelectorAll(".legal, .legalTarget")].map((el) => el.getBoundingClientRect().top);
	targetsBelow.value = tops.length > 0 && tops.every((top) => top >= window.innerHeight);
}
const foldObserver = new ResizeObserver(checkFold); // images loading push targets down
onMounted(() => {
	window.addEventListener("scroll", checkFold, { passive: true });
	foldObserver.observe(document.body);
});
onBeforeUnmount(() => {
	window.removeEventListener("scroll", checkFold);
	foldObserver.disconnect();
});
const pickAt = ref({ x: 0, y: 0 });
let pickAnchor = null;
// The follow-up choices float by the clicked card, so the page never jumps up to the action strip.
const pickAll = computed(() => pickKey.value === "amounts" ? labelledOptions.value.filter(({ target }) => !target)
	: pickKey.value ? targets.value.get(pickKey.value) ?? [] : []);
// The turn menu's unavailable printed actions, as { card: { ability: reason } }.
const blocked = computed(() => {
	const map = {};
	if (myTurn.value && !pendingChoiceLabel.value) for (const [card, ability, reason] of view.value.blockedAbilities ?? []) (map[card] ??= {})[ability] = reason;
	return map;
});
const movingSpy = computed(() => myTurn.value && kind.value === "travelStep"
	? { card: view.value.context.card, zone: view.value.context.zone, seat: actor.value } : null);
// A hand card's play options become drop slots at the ends of the tableau; the popover keeps the rest.
// A bribed card has only its side left to choose, so its slots show at once.
const pickSlots = computed(() => playSlots(pickKey.value
	? pickAll.value
	: labelledOptions.value.filter(({ option }) => option.side)));
const placing = computed(() => labelledOptions.value.some(({ option }) => option.side));
watch([targets, placing], () => nextTick(checkFold));
const pickEntries = computed(() => pickAll.value.filter(({ option }) => !option.play && !option.battleGroup));
const pickStyle = computed(() => ({ left: Math.max(190, Math.min(window.innerWidth - 190, pickAt.value.x)) + "px", top: pickAt.value.y + "px" }));
const anchorAt = (rect) => rect ? { x: rect.left + rect.width / 2, y: rect.top } : { x: window.innerWidth / 2, y: window.innerHeight / 3 };
async function pick(key) {
	if (disabled.value) return;
	pickAnchor = document.activeElement;
	const rect = (document.querySelector(`[data-target="${key}"]`) ?? pickAnchor)?.getBoundingClientRect();
	const entries = targets.value.get(key) ?? [];
	pickKey.value = null;
	pickAt.value = anchorAt(rect);
	// the only way to use a bought Capability is still named in a bubble before committing
	if (entries.length === 1 && (typeof entries[0].option !== "string" || kind.value !== "expansionPurchase")) return act(entries[0]);
	if (entries.length) openPick(key);
}
async function openPick(key) {
	pickKey.value = key;
	await nextTick();
	pickAt.value.y = Math.max(pickAt.value.y, (choices.value?.offsetHeight ?? 0) + 16);
	choices.value?.querySelector("button")?.focus({ preventScroll: true });
}
// Cancelling a menu that opened by itself takes back the choice that led to it.
function cancelPick() {
	if (pickKey.value === autoKey.value && draft.value) undo();
	else {
		pickKey.value = null;
		pickAnchor?.focus({ preventScroll: true });
	}
}
function act(entry) {
	choose(entry.option, entry.follow);
}
const battleGroupPick = computed(() => pickAll.value.some(({ option }) => option.battleGroup));
// When every answer belongs to one place (amounts to tax a player, a battle group), its menu opens there on its own,
// so nobody has to click the same thing twice.
const autoKey = computed(() => {
	if (!myTurn.value || pendingChoiceLabel.value || kind.value === "turn") return null;
	if (kind.value === "handSalePrice") return "amounts";
	const [key] = targets.value.keys();
	return targets.value.size === 1 && targets.value.get(key).length > 1 && labelledOptions.value.every(({ option, target }) => target || option === "no") ? key : null;
});
watch(() => autoKey.value && JSON.stringify([autoKey.value, kind.value, view.value.context]), async (now) => {
	if (!now) return;
	const key = autoKey.value;
	await nextTick();
	const anchor = document.querySelector(`[data-target="${key}"]`);
	const box = anchor?.getBoundingClientRect();
	if (box && (box.top < 120 || box.bottom > window.innerHeight)) anchor.scrollIntoView({ block: "center" }); // the popover is fixed, so bring its place on screen first
	pickAt.value = anchorAt(anchor?.getBoundingClientRect());
	openPick(key);
}, { immediate: true }); // also for a decision already pending at page load
const wazirIcons = { 55: "action-campaign", 56: "suit-economic", 57: "suit-military", 58: "action-travel", 59: "suit-political", 60: "suit-intelligence" };
// Icons that lead an option's label: the ability, the wazir's mode, the piece, the empire it belongs to.
function optionIcons(option) {
	const placement = option === "yes" && view.value.context?.kind === "placement";
	const { ability, wazir, placeUnit, removeUnit } = placement ? { placeUnit: view.value.context.source } : option ?? {};
	if (ability) return [icons["action-" + ability.ability.replace(/[A-Z]/g, (c) => "-" + c.toLowerCase())]];
	if (wazir) return wazir.action === 0 ? [] : [icons[wazirIcons[cards.value.get(wazir.card)?.expansionAsset]]];
	const [[piece, unit]] = Object.entries(placeUnit ?? removeUnit ?? { none: null });
	return [icons["piece-" + piece], icons["faction-" + unit?.empire]].filter(Boolean);
}
const disabled = computed(() => busy.value || !!pendingMove.value || reloadRequired.value || refreshNeeded.value);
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
	clickStarts.value = [];
	pendingChoiceLabel.value = "";
	view.value = committedView.value;
	pickKey.value = null;
	peek.value = null;
}

async function startReplay(step, fromPage = false) {
	if ((replay.value && !fromPage) || replayLoading.value) return;
	error.value = "";
	replayLoading.value = true;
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

function stepReplay(amount) {
	const state = replayState.value;
	if (!state) return;
	if (amount === -99) showStep(0);
	else if (amount === 99) showStep(state.last);
	else if (amount === -9) showStep(state.step - 5);
	else if (amount === 9) showStep(state.step + 5);
	else showStep(state.step + amount);
}

function myLastReplayTurn() {
	const state = replayState.value;
	if (!state || init.pov < 0) return null;
	const seat = init.selectedSeat ?? init.pov;
	return previousOwnTurnStep(state.views, seat, state.step);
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
		console.error("Could not read PPF chat", failure);
	}
}

function applyPosition(data) {
	if (data.gameData !== undefined) {
		const nextView = JSON.parse(data.gameData);
		const changed = String(data.latestUpdate) !== String(latestUpdate.value);
		// Loyalty picks are simultaneous: another seat's pick must not cost this seat its own.
		const keepLoyalty = changed && draft.value && kind.value === "setupLoyalty" && nextView.options.length;
		if (keepLoyalty) draft.value = { ...draft.value, latestUpdate: data.latestUpdate };
		else if (changed) {
			resignConfirm.value = false;
			discardDraft();
		}
		committedView.value = nextView;
		if (!draft.value || keepLoyalty) view.value = nextView;
		latestUpdate.value = data.latestUpdate;
		if (changed && panel.value === "history") loadHistory();
		finished.value = data.finishedGame;
		missing.value = data.missingPlayers ?? missing.value;
	}
	rulesVersion.value = data.rulesVersion ?? rulesVersion.value;
	kickoutRequired.value = Number(data.kickoutRequired ?? 0);
	seconds.value = data.secondsToNextKickout ?? seconds.value;
	if (data.KickoutFlexiDataArray !== undefined) flexiData.value = data.KickoutFlexiDataArray ?? [];
	if (data.kickoutVotesData !== undefined) kickoutVotes.value = parseVotes(data.kickoutVotesData);
	if (data.kickoutVoteThreshold !== undefined) kickoutThreshold.value = Math.max(1, Number(data.kickoutVoteThreshold) || 1);
	refreshFlexiRemaining();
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
		console.error("Could not refresh PPF", failure);
	} finally {
		polling = false;
	}
}

async function submitTurn(payload) {
	if (busy.value) return false;
	busy.value = true;
	gameRevision += 1;
	error.value = "";
	message.value = "";
	let refresh = false;
	let resend = false;
	let success = false;
	const previousVersion = latestUpdate.value;
	try {
		const data = await post("turn", payload);
		if (data.reload) reloadRequired.value = true;
		if (data.syncError) {
			pendingMove.value = null;
			// Another seat picked first; the refresh keeps this pick and it is sent again.
			resend = kind.value === "setupLoyalty" && !!draft.value;
			if (!resend) discardDraft();
			error.value = t("The position changed. Loading the latest position.");
			refreshNeeded.value = true;
			refresh = true;
		} else {
			check(data);
			success = true;
			pendingMove.value = null;
			discardDraft();
			if (data.voteCast) {
				message.value = t("Kickout vote recorded. Waiting for the other players.");
				if (data.votesData !== undefined) kickoutVotes.value = parseVotes(data.votesData);
				if (data.threshold !== undefined) kickoutThreshold.value = Math.max(1, Number(data.threshold) || 1);
			} else {
				applyPosition(data);
				if (String(latestUpdate.value) !== String(previousVersion)) broadcastGameUpdate(init.gameID, latestUpdate.value);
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
	}
	if (refresh) await poll();
	if (resend && draft.value && !refreshNeeded.value) commitDraft();
	return success;
}

// AI seats are played by the browser of a human in the game: fetch the saved
// game, search in a worker, submit the choice. One try per position version.
let aiWorker;
let aiTried = null;
function searchAi(job) {
	// A Blob worker runs on the page's origin, also when the dev server serves the source.
	aiWorker ||= new Worker(URL.createObjectURL(new Blob([aiWorkerSource], { type: "text/javascript" })), { type: "module" });
	return new Promise((resolve, reject) => {
		aiWorker.onmessage = ({ data }) => (data.error ? reject(new Error(data.error)) : resolve(data.move));
		const absolute = (path) => new URL(path, location.href).href;
		aiWorker.postMessage({ ...job, glue: absolute(job.glue), wasm: absolute(job.wasm), weights: absolute(job.weights) });
	});
}

async function playAi() {
	if (!init.canPlayAi || !init.aiSeats?.length || gameOver.value || replay.value || document.hidden) return;
	if (!init.aiSeats.includes(actor.value) && kind.value !== "setupLoyalty") return;
	const version = latestUpdate.value;
	if (aiTried === version) return;
	aiTried = version;
	try {
		const position = await post("turn", { action: "aiPosition", latestUpdate: version });
		if (position.syncError) return;
		check(position);
		const move = await searchAi({ ...init.ai, config: position.config, log: position.log, seat: position.seat, seed: Date.now() });
		if (version !== latestUpdate.value) return;
		const data = await post("turn", {
			action: "aiMove", latestUpdate: version, rulesVersion: rulesVersion.value,
			actionID: `ai-${version}-${position.seat}`, move,
		});
		if (data.syncError) return poll();
		check(data);
		const previousVersion = latestUpdate.value;
		applyPosition(data);
		if (String(latestUpdate.value) !== String(previousVersion)) broadcastGameUpdate(init.gameID, latestUpdate.value);
	} catch (failure) {
		console.error("PPF AI failed", failure);
		error.value = init.aiError;
	}
}
watch(latestUpdate, playAi);

function commitDraft(payload = draft.value) {
	if (!payload || disabled.value) return;
	pendingMove.value = payload;
	submitTurn(payload);
}

// How many actions the draft held before each click, so Undo takes back a whole click.
const clickStarts = ref([]);
async function choose(option, follow) {
	if (disabled.value || !myTurn.value || pendingChoiceLabel.value) return;
	pickKey.value = null;
	peek.value = null;
	const actionID = draft.value?.actionID ?? Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join("");
	const actions = [...(draft.value?.actions ?? []), option];
	if (!await previewActions(actions, actionID, option === "done" && kind.value === "turn")) return;
	clickStarts.value.push(actions.length - 1);
	if (pendingChoiceLabel.value) return;
	// Send the answer this click already gave, or the only amount or placement there is.
	const { options } = view.value;
	const forced = options.length === 1 && ((options[0].amount != null && kind.value !== "handSalePrice") || (options[0] === "yes" && view.value.context?.kind === "placement"));
	const next = follow ? options.find((other) => JSON.stringify(other) === JSON.stringify(follow))
		: forced ? options[0] : null;
	if (next) await previewActions([...actions, next], actionID);
}

async function undo() {
	if (disabled.value || !draft.value) return;
	pickKey.value = null;
	const actions = draft.value.actions.slice(0, clickStarts.value.at(-1) ?? -1);
	if (!actions.length) discardDraft();
	else if (await previewActions(actions, draft.value.actionID)) clickStarts.value.pop();
}

async function previewActions(actions, actionID, endingTurn = false) {
	const payload = makeMove(init.gameID, latestUpdate.value, rulesVersion.value, actions, actionID);
	busy.value = true;
	gameRevision += 1;
	error.value = "";
	let shouldCommit = false;
	let shown = false;
	try {
		const data = await post("turn", { ...payload, action: "preview" });
		if (data.reload) reloadRequired.value = true;
		if (data.syncError) {
			discardDraft();
			refreshNeeded.value = true;
			error.value = t("The position changed. Loading the latest position.");
		} else {
			check(data);
			const mustConfirm = !!data.commitRequired || actions.length === 64;
			pendingChoiceLabel.value = mustConfirm ? describeOption(actions.at(-1), view.value, playerName, cards.value) : "";
			const before = view.value;
			draft.value = payload;
			// At a turn's end the server shows the last action before its cards are drawn.
			if (data.gameData) view.value = JSON.parse(data.gameData);
			pendingEndsTurn.value = mustConfirm && endsTurn(before, view.value);
			shouldCommit = mustConfirm && endingTurn;
			shown = true;
		}
	} catch (failure) {
		error.value = failure.message;
	} finally {
		busy.value = false;
	}
	if (shouldCommit) commitDraft(payload);
	if (refreshNeeded.value) poll();
	return shown;
}

async function resignGame() {
	if (disabled.value) return;
	const saved = await submitTurn({ action: "resign", latestUpdate: latestUpdate.value });
	if (saved) resignConfirm.value = false;
}

function kickout() {
	if (disabled.value || actor.value == null) return;
	submitTurn({
		action: "kickout",
		latestUpdate: latestUpdate.value,
		kickedSeat: actor.value,
		kickedName: realName(actor.value),
	});
}

function rewind() {
	if (disabled.value || draft.value) return;
	submitTurn({ action: "loadRewind", latestUpdate: latestUpdate.value });
}

async function togglePanel(name) {
	if (name === "rewind") {
		if (directRewind.value) {
			panel.value = "";
			rewind();
			return;
		}
		panel.value = panel.value === "rewind" ? "" : "rewind";
		return;
	}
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
			broadcastChatUpdate(init.gameID);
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
	if (init.spoilerFree) {
		startReplay(Math.max(0, (Number(init.replayStep) || 1) - 1), true);
	} else {
		poll();
		startLiveUpdates();
		fallbackTimer = setInterval(poll, 30000);
		if (!gameOver.value) {
			clockTimer = setInterval(() => {
				if (gameOver.value) { clearInterval(clockTimer); clockTimer = undefined; return; }
				nowMs.value = Date.now();
				if (seconds.value > 0) seconds.value -= 1;
				if (kickoutRequired.value === 1 && flexiRemaining.value > 0) flexiRemaining.value -= 1;
			}, 1000);
		}
	}
	window.addEventListener("keydown", replayKey);
	document.addEventListener("visibilitychange", playAi);
	playAi();
});
onBeforeUnmount(() => {
	menuObserver?.disconnect();
	stopWebSocket();
	clearInterval(fallbackTimer);
	clearInterval(clockTimer);
	clearTimeout(zoomTimer);
	clearTimeout(replayCopyTimer);
	window.removeEventListener("keydown", replayKey);
	document.removeEventListener("visibilitychange", playAi);
	aiWorker?.terminate();
});
</script>

<template>
	<TopMenu :init="init" :actor="actor" :order="view?.turnOrder ?? []" :player-name="playerName"
		:phase="replay ? t('Replay') : gameOver ? t('Game over') : readable(view?.regime)" :panel="panel" :participant="participant && !replay"
		:finished="gameOver" :busy="disabled || !!draft" :has-notes="!!notes" :connection="connection"
		:replay-url="replay ? '' : replayLink(0)" :replaying="replay" @seat="switchSeat"
		:seconds="participant && !practice && !replay ? seconds : -1" :chat-notification="chatNotification" :zoom="zoom"
		:flexi-seconds="participant && !practice && !replay ? flexiRemaining : -1"
		:kickout-required="participant && !practice && !replay ? kickoutRequired : 0"
		@panel="togglePanel" @zoom="setZoom" />
	<GameStatusBanner :labels="statusLabels" :phase="view && !gameOver ? readable(view.regime) : ''"
		:action="title" :is-my-turn="myTurn || !!pendingChoiceLabel" :is-game-over="gameOver" :is-replay="replay"
		:player="actor == null ? null : { name: playerName(actor), background: seatColours[actor] }">
		<template #phase><img v-if="icons['suit-' + view?.regime]" :src="icons['suit-' + view.regime]" alt="" class="phaseIcon" />{{ view ? readable(view.regime) : "" }}</template>
	</GameStatusBanner>
	<transition name="slideBug">
		<div id="bugReport" v-if="panel === 'bug'">
			<BugReportForm game-code="PPF" :game-id="init.gameID" :get-game-data="() => JSON.stringify(view)" @close="panel = ''" />
		</div>
	</transition>
	<UtilityPanels :view="view" :panel="panel" :name="init.name" :notes="notes" :messages="chatMessages" :player-names="init.playerNames"
		:events="history" :history-error="historyError" :history-loading="historyLoading" :replay-step="replayState?.step ?? null" @step="replay ? showStep($event) : startReplay($event)" @preview="previewHistory" @peek="peek = $event"
		 :busy="disabled || !!draft" :practice="practice" :finished="gameOver" :game-name="init.gameName" :icon-base="init.iconBase"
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
				<button v-if="init.pov >= 0" type="button" class="actionsLineButton" :disabled="myLastReplayTurn() === null" @click="showStep(myLastReplayTurn())">{{ t("Back to my last turn") }}</button>
				<button type="button" class="actionsLineButton" :disabled="replayState.step <= 0" @click="stepReplay(-99)">|&lt;</button>
				<button type="button" class="actionsLineButton" :disabled="replayState.step <= 0" @click="stepReplay(-9)">&lt;&lt;</button>
				<button type="button" class="actionsLineButton" :disabled="replayState.step <= 0" @click="stepReplay(-1)">&lt;</button>
				<input type="range" min="0" :max="replayState.last" :value="replayState.step" :aria-label="t('Replay step')"
					@input="showStep($event.target.value)" />
				<span class="replayStepSpan">{{ replayState.step + 1 }} / {{ replayState.last + 1 }}</span>
				<button type="button" class="actionsLineButton" :disabled="replayState.step >= replayState.last" @click="stepReplay(1)">&gt;</button>
				<button type="button" class="actionsLineButton" :disabled="replayState.step >= replayState.last" @click="stepReplay(9)">&gt;&gt;</button>
				<button type="button" class="actionsLineButton" :disabled="replayState.step >= replayState.last" @click="stepReplay(99)">&gt;|</button>
				<button type="button" class="actionsLineButton" @click="toggleReplayHistory">{{ t("History") }}</button>
				<button type="button" class="actionsLineButton" :aria-label="t('Move UI')" :title="t('Move UI')" @click="replayAtBottom = !replayAtBottom">{{ replayAtBottom ? "▲" : "▼" }}</button>
				<button id="copyURLbutton" type="button" class="actionsLineButton" @click="copyReplayUrl">{{ t("Copy URL to this move") }}</button>
				<button type="button" class="actionsLineButton" @click="stopReplay">{{ t("Exit Replay") }}</button>
				<span v-if="replayCopyMessage" class="replayCopyMessage" role="status">{{ replayCopyMessage }}</span>
				<div v-if="currentReplayRow" class="replayActionLine">
					<div class="replaySummary">
						<span v-if="currentReplayRow.seat != null && currentReplayRow.seat >= 0 && currentReplayRow.seat < seatColours.length" class="replayPlayerName"
							:style="{ backgroundColor: seatColours[currentReplayRow.seat], color: readableTextColour(seatColours[currentReplayRow.seat]) }">{{ historySeatName(currentReplayRow.seat) }}</span>
						<span v-else-if="currentReplayRow.seat != null" class="replayPlayerName">{{ historySeatName(currentReplayRow.seat) }}</span>
						<span>{{ historyLabel(currentReplayRow, view, historySeatName) }}</span>
					</div>
				</div>
			</nav>			<template v-if="view">
				<section v-if="resignConfirm || myTurn || pendingChoiceLabel || kickoutVisible || (participant && !practice && !replay && !gameOver) || (replay && offeredCard)"
					class="actionArea" :aria-label="t('Actions')">
					<div v-if="resignConfirm" class="resignConfirm">
						<p>{{ t("Are you sure you want to resign?") }}</p>
						<p>{{ t("Resigning will unbalance the game for the remaining players.") }}</p>
						<p>{{ t("Please carry on playing if that is at all possible.") }}</p>
						<p>{{ t("Even if you think you can't win, you can still compete for a better score.") }}</p>
						<img :src="backURL" class="resignImg" alt="" />
						<div>
							<button type="button" class="actionsLineButton" :disabled="disabled" @click="resignConfirm = false">{{ t("Carry on playing") }}</button>
							<button type="button" class="actionsLineButton" :disabled="disabled" @click="resignGame">{{ t("Confirm Resignation") }}</button>
						</div>
					</div>
					<template v-else>
					<template v-if="myTurn || (replay && offeredCard)">
						<h2>{{ title }}</h2>
						<div v-if="view.context" class="decisionDetail">
							<button v-if="offeredCard" type="button" class="actionsLineButton"
								@mouseenter="peek = offeredCard" @mouseleave="peek = null" @focus="peek = offeredCard" @blur="peek = null">{{ offeredCard.name }}</button>
							<div v-else-if="kind === 'expansionPurchase' && cards.get(detailCard)" class="purchasedCard">
								<GameCard :card="cards.get(detailCard)" :legal="targets.has('card:' + detailCard)" @peek="peek = $event" @pick="pick" />
							</div>
							<span v-else-if="detailCard != null">
								{{ cards.get(detailCard)?.name ?? '#' + (detailCard + 1) }}
							</span>
							<span v-if="view.context.location != null">{{ view.locations[view.context.location]?.name }}</span>
							<span v-if="view.context.remaining != null">{{ t("Remaining") }} · {{ view.context.remaining }}</span>
							<span v-if="view.context.steps != null">{{ t("Travel remaining") }} · {{ view.context.steps }}</span>
							<span v-if="view.context.rank != null">{{ t("Effective rank") }} · {{ view.context.rank }}</span>
							<span v-if="kind === 'handSaleResponse'">{{ playerName(view.currentPlayer) }} · {{ view.context.price ?? 0 }} ₹</span>
							<span v-if="kind === 'discountResponse'">{{ playerName(view.currentPlayer) }} · {{ view.context.offered }} ₹</span>
							<span v-if="kind === 'playPay'">{{ t("1 ₹ for each tribe in the card's region, to its owner") }} · {{ view.context.owed.map((amount, seat) => amount ? playerName(seat) + ' ' + amount + ' ₹' : '').filter(Boolean).join(' / ') }}</span>
							<span v-if="view.context.defender">{{ empireName(view.context.defender) }}</span>
						</div>
						<div v-if="myTurn && !pendingChoiceLabel" :key="latestUpdate" class="choiceList">
							<span v-if="(targets.size || placing) && !pickKey" class="targetHint">{{ kind === "playPay" ? (buttonOptions.some(({ option }) => option === "done") ? t("Pay in full, or click a player to offer them less.") : t("You cannot afford the full price. Click a player to offer them less.")) : placing ? t("Click a highlighted end of your tableau.") : kind === "turn" ? t("Click something highlighted. Hover over a dimmed action to see why you cannot use it.") : t("Click what is highlighted.") }}{{ targetsBelow ? " " + t("Scroll down: the highlighted targets are below.") : "" }}</span>
							<button v-for="entry in buttonOptions" :key="entry.index" type="button" class="actionsLineButton"
								:disabled="disabled" @click="choose(entry.option)"><img v-for="src in optionIcons(entry.option)" :key="src" :src="src" alt="" class="abilityIcon" />{{ entry.label }}</button>
						</div>
					</template>
					<h2 v-if="pendingChoiceLabel && !myTurn">{{ title }}</h2>
					<div v-if="draft" class="gameUtilities">
						<template v-if="pendingChoiceLabel">
							<span role="status">{{ t("Last action") }} · {{ pendingChoiceLabel }}</span>
							<button type="button" class="actionsLineButton" :disabled="disabled" @click="commitDraft()">{{ pendingEndsTurn ? t("End turn") : t("Confirm choice") }}</button>
						</template>
						<button type="button" class="actionsLineButton" :disabled="disabled" @click="undo">{{ t("Undo") }}</button>
						<button type="button" class="actionsLineButton" :disabled="disabled" @click="discardDraft">{{ t("Reset turn") }}</button>
					</div>
					<div class="gameUtilities" v-if="participant && !practice && !replay && !draft && !gameOver && myTurn">
						<button type="button" class="actionsLineButton" :disabled="disabled" @click="resignConfirm = true">{{ t("Resign") }}</button>
					</div>
					<div v-if="kickoutVisible" class="kickoutArea">
						<template v-if="kickoutRequired === 1">
							<p>{{ tf("{0} has used all their standard kickout time.", kickoutTargetName) }}</p>
							<p v-if="flexiRemaining >= 0" :class="{ kickoutTimerBlink: flexiRemaining < 60 }">{{ t("Remaining flex-time:") }} {{ formatDuration(flexiRemaining) }}</p>
						</template>
						<template v-else>
							<p>{{ tf("{0} has timed out.", kickoutTargetName) }}</p>
							<p>{{ tf("Votes: {0}/{1}", kickoutVotesForTarget.length, kickoutThreshold) }}<template v-if="kickoutVoterNames"> · {{ kickoutVoterNames }}</template></p>
							<button v-if="canKickNow" type="button" class="actionsLineButton" :disabled="disabled" @click="kickout">{{ t("Confirm kickout") }}</button>
							<button v-else-if="!ownVoteForTarget" type="button" class="actionsLineButton" :disabled="disabled" @click="kickout">{{ t("Vote to kick out") }}</button>
							<p v-else role="status">{{ tf("You voted to kick out {0}. Waiting for the other players.", kickoutTargetName) }}</p>
						</template>
					</div>
					<TurnNudge v-if="participant && !practice && !replay && !gameOver" :game-id="init.gameID" :latest-update="latestUpdate" />
					</template>
				</section>
				<GameOverPanel v-if="gameOver" :view="view" :player-name="realName" :missing="missing" :game-id="init.gameID" />
				<div class="boardAndMarket">
					<MarketArea :view="view" :targets="targets" :glow="glowTargets" :player-name="playerName" @peek="peek = $event" @pick="pick" />
					<BoardArea :view="view" :zoom="zoom" :card-map="cardMap" :unit-art="unitArt" :player-name="playerName" :targets="targets" :glow="glowTargets" @pick="pick" />
				</div>
				<ExpansionArea :view="view" :cards="cards" :player-name="playerName" :targets="targets" :glow="glowTargets" @peek="peek = $event" @pick="pick" />
				<PlayerArea :view="view" :unit-art="unitArt" :player-name="playerName" :spies="spies" :targets="targets" :glow="glowTargets" :blocked="blocked" :moving-spy="movingSpy" :slots="pickSlots"
					:pending-loyalty="kind === 'setupLoyalty' && pendingChoiceLabel ? draft.actions.at(-1).loyalty : ''" :busy="disabled" @confirm="commitDraft()" @undo="undo" @peek="peek = $event" @pick="pick" @slot="choose" />
			</template>
			<p v-else class="errorText" role="alert">{{ t("The position could not be loaded.") }}</p>
		</div>
		<div v-if="pickAll.length" ref="choices" class="pickChoices" role="group" :style="pickStyle" :aria-label="t('Choose an action')" @keydown.esc.stop="cancelPick">
			<span v-if="pickKey === autoKey" class="pickHint">{{ title }}</span>
			<BattleGroupChoice v-if="battleGroupPick" :key="pickKey" :entries="pickAll" :disabled="disabled" :unit-art="unitArt"
				:army-colour="empireColours[empires.indexOf(view.players[view.decision.player].loyalty)]" :tribe-colour="seatColours[view.decision.player]" @choose="choose" />
			<span v-if="!battleGroupPick && pickEntries.length < pickAll.length" class="pickHint">{{ t("Select a location") }}</span>
			<button v-for="entry in pickEntries" :key="entry.index" type="button" class="actionsLineButton" :disabled="disabled" @click="act(entry)"><img v-for="src in optionIcons(entry.option)" :key="src" :src="src" alt="" class="abilityIcon" />{{ entry.label }}</button>
			<button type="button" class="actionsLineButton" @click="cancelPick">{{ t("Cancel") }}</button>
		</div>
	</main>

	<div v-if="peek" class="cardPeek"><GameCard :card="peek" :spies="spies.get(peek.id)" :rupees="rupees.get(peek.id)" :player-name="playerName" :unit-art="unitArt" /></div>

	<footer id="footer">
		<div class="content">
			<img :src="footerBox" class="cover" :alt="t('Pax Pamir box art')" @error="footerBox = backURL" />
			<p>{{ t("Pax Pamir: First Edition is designed by Cole Wehrle and published by Sierra Madre Games, and is licensed under") }} <a href="https://creativecommons.org/licenses/by-nc-sa/4.0/" target="_blank" rel="noopener">CC BY-NC-SA 4.0</a></p>
			<p>{{ t("Online implementation by Online Board Gamers") }}</p>
			<p>{{ t("Menu icons from") }} <a href="https://game-icons.net/" target="_blank" rel="noopener">game-icons.net</a></p>
		</div>
	</footer>
</template>
