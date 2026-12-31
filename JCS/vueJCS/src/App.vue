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
import FirmPlanPanel from "./components/FirmPlanPanel.vue";
import KickoutPanel from "./components/KickoutPanel.vue";
import DealPanel from "./components/DealPanel.vue";
import BlackmailChoice from "./components/BlackmailChoice.vue";
import BlackmailPanel from "./components/BlackmailPanel.vue";
import ShownCards from "./components/ShownCards.vue";
import AmountPicker from "./components/AmountPicker.vue";
import Chooser from "./components/Chooser.vue";
import Dial from "./components/Dial.vue";
import AllocationForm from "./components/AllocationForm.vue";
import Consequences from "./components/Consequences.vue";
import Odds from "./components/Odds.vue";
import VoteForm from "./components/VoteForm.vue";
import RollResult from "./components/RollResult.vue";
import { deregulationCard, lawCard, setupCard } from "./cardArt.js";
import { chipsFor, crownDecision, enterpriseWorth, expected, familyPrice, setupGives, prizeText, decidingSeats, lawName, decisionHint, decisionTitle, describeOption, historyLabel, historyTargets, optionAmount, optionTarget, pickQuestion, policyName, readable, seatColours, shortOption, targetName, uniqueBy } from "./labels.js";
import StrategyControl from "./components/StrategyControl.vue";
import { heldBlackmail } from "./blackmail.js";
import { makeMove, readChat, replayURL, sendJSON, t } from "./protocol.js";
import { question, replayDraft } from "./keepDraft.js";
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
const deals = ref(init.deals ?? []);
const unreadMessages = ref({}); // private messages by sender; the first poll fills it
const privateCards = ref(init.privateCards ?? {});
const pausedSeat = ref(null); // sent once a paused player may be kicked out
const draft = ref(null);
// Choices to make again after the table changed: { actions, steps, actionID, question, stale, redo }.
const held = ref(null);
const draftSteps = ref([]); // how many actions each choice (or form) added to the draft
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
const seatKickouts = ref(init.seatKickouts ?? []);
const seconds = ref(init.secondsToNextKickout ?? -1);
const flexiData = ref(init.KickoutFlexiDataArray ?? []);
const kickoutVotes = ref(parseVotes(init.kickoutVotesData));
const kickoutThreshold = ref(Math.max(1, Number(init.kickoutVoteThreshold) || 1));
const flexiRemaining = ref(-1);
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
const actors = computed(() => {
	const seats = decidingSeats(endTurnReady.value ? committedView.value : view.value); // still mine until End turn
	return seats.length || view.value?.over || pausedSeat.value == null ? seats : [pausedSeat.value];
});
const actor = computed(() => actors.value[0] ?? null);
// Firm investments: every player plans at once and submits the whole plan with End turn.
const planning = computed(() => (replay.value || gameOver.value ? null : committedView.value?.firmPlanning ?? null));
const isPlanning = computed(() => !!planning.value?.waiting.includes(mySeat.value));
const planReady = computed(() => isPlanning.value && kind.value === "firmsAct");
const waitingNames = computed(() => (planning.value?.waiting ?? []).map(playerName).join(", "));
const failedSteps = computed(() => (replay.value || gameOver.value ? [] : committedView.value?.firm_failed ?? []));
const myTurn = computed(() => !gameOver.value && !replay.value && !!view.value?.options.length);
const waiting = computed(() => replay.value || (!gameOver.value && participant.value && !practice.value && !myTurn.value && !isPlanning.value));
const kind = computed(() => view.value?.decision.kind);
const playerName = (seat) => (seat === view.value?.crown ? t("The Crown") : init.playerNames[seat] ?? `${t("Seat")} ${seat + 1}`);
// the Player Button holder answers some of the Crown's decisions
const forCrown = computed(() => view.value?.decision.proxy != null);
// Another family's blackmail pause: the server hides whose it is.
const paused = computed(() => !gameOver.value && !myTurn.value && ["blackmailWindow", "blackmailCancel", "hirePreference"].includes(kind.value));
const secretPause = computed(() => {
	const next = view.value.nextSeat;
	return t("Waiting for a secret blackmail decision") + (next == null ? "" : " · " + (next === mySeat.value ? t("then it is your turn") : t("then it is %s's turn").replace("%s", playerName(next))));
});
const title = computed(() => paused.value ? (actor.value == null ? secretPause.value : t("has paused play")) : isPlanning.value && kind.value === "firmsAct" ? t("Plan firm actions in secret") : decisionTitle(kind.value, view.value, playerName) + (forCrown.value ? t(" (for the Crown)") : ""));
const label = (option) => describeOption(option, playerName, kind.value, view.value);
// Decisions answered on one form instead of the board or the strip: the ballot, the Chairman's allocation, and choices shown with their consequences.
const outlook = computed(() => (myTurn.value && !endTurnReady.value ? view.value.outlook ?? [] : []));
// Blackmail questions are answered on the cards themselves, until a card needs its target.
const blackmailChoice = computed(() => kind.value === "blackmailCancel" || (kind.value === "blackmailWindow" && view.value.bm_card == null));
function inForm(option) {
	if (blackmailChoice.value) return true;
	if (kind.value === "familyPick" && option.family) return true;
	if (kind.value === "vote") return option === "done" || ["cast", "coalition", "useVoter"].some((key) => option[key]);
	if (kind.value === "chairmanAllocate") return option === "takeDebt" || option.amount != null;
	return outlook.value.some((entry) => JSON.stringify(entry.option) === JSON.stringify(option));
}
// Options with a board/card target are clicked there; the rest stay buttons. A target with several options asks which.
const targets = computed(() => {
	const map = new Map();
	if (!myTurn.value || endTurnReady.value) return map;
	for (const option of view.value.options) {
		if (inForm(option)) continue;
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
const ballotShown = computed(() => !!vote.value && !!view.value.voteTable && ["vote", "voteMore", "coalitionConsent"].includes(topic.value));
// A new ballot for each saved vote or voter; an Undo keeps what was filled in.
const ballotKey = computed(() => { const { vote: at, decision } = committedView.value; return [at.law, at.support, decision.seat].join(); });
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
			: (view.value?.options ?? []).filter((option) => !optionTarget(option, view.value) && !isDraftCard(option) && !inForm(option));
	// Trade declaration: once regions are chosen, only Declare trade ends it (click a green region to drop it).
	return uniqueBy(kind.value === "tradeDeclare" && view.value.ctx.list.length ? options.filter((option) => option !== "no") : options, label);
});
const isDraftCard = (option) => kind.value === "setupDraft" && option != null && typeof option === "object" && "card" in option;
const draftCards = computed(() => (view.value?.options ?? []).filter(isDraftCard));
const latest = computed(() => (replay.value || !view.value ? [] : (view.value.lastResults ?? []).filter((note) => note.note !== "firmStepFailed" || note.seat !== mySeat.value)));
const short = (option) => shortOption(option, playerName, kind.value, view.value);
// The strip in engine order; the amount picker and the strategy control each stand in, at the first of their options, for the many they replace.
const strip = computed(() => {
	const items = [], seen = new Set();
	for (const option of buttons.value) {
		const group = picked.value ? null : amounts.value.length && isAmount(option) ? "amount" : isStrategy(option) ? "strategy" : null;
		if (!group) items.push({ option });
		else if (!seen.has(group)) { seen.add(group); items.push({ group }); }
	}
	return items;
});
const strategyOptions = computed(() => (view.value?.options ?? []).filter(isStrategy));
const zoneName = (zone) => label({ zone }).replace(/ sea$/, "");
const hint = computed(() => !myTurn.value || blackmailChoice.value ? "" : chooser.value ? chooser.value.question : ownerStep.value ? t("Click the player whose writer fills this order") : decisionHint(kind.value, view.value, [...shownTargets.value.keys()], playerName));
// When no highlighted target is on screen the hint scrolls to the first one.
const hintScrolls = ref(false);
const targetsOnScreen = () => [...document.querySelectorAll(".legalTarget, .chip[role=button]")];
function checkTargets() {
	const rects = targetsOnScreen().map((el) => el.getBoundingClientRect());
	hintScrolls.value = rects.length > 0 && !rects.some((r) => r.top >= 0 && r.top + Math.min(r.height, 40) <= window.innerHeight);
}
const scrollToTargets = () => targetsOnScreen()[0]?.scrollIntoView({ behavior: "smooth", block: "center" });
watch([shownTargets, latest], () => nextTick(checkTargets), { flush: "post" });
onMounted(() => { checkTargets(); window.addEventListener("scroll", checkTargets, { passive: true }); });
onBeforeUnmount(() => window.removeEventListener("scroll", checkTargets));
// What a click on a highlighted place does, printed on it where the picture alone does not say.
const LABELLED = ["administerChoose", "governChoose", "shipping", "crownFavor", "retire", "presOrder", "upkeepPay"];
const targetTexts = computed(() => new Map(LABELLED.includes(kind.value) ? [...shownTargets.value].map(([key, choices]) => [key, /^(order|chip):/.test(key) && kind.value === "crownFavor" ? favorCost(key) : choices.length > 1 ? `${choices.length} ${t("choices")}`
	: kind.value === "retire" ? prizeText(choices[0].option.retire.prize) : shortOption(choices[0].option, playerName, kind.value, view.value).text]) : []));
// The six family actions in fixed order with their prices; what cannot be taken stays, greyed out.
const familyChoices = computed(() => (myTurn.value && !endTurnReady.value && kind.value === "familyPick" ? ["writer", "officer", "luxury", "shipyard", "workshop", "share"] : []).map((family) => {
	const option = view.value.options.find((o) => o.family === family), price = familyPrice(family, view.value);
	return { option, text: shortOption({ family }, playerName, kind.value, view.value).text, why: option ? enterpriseWorth(family) : price > view.value.players[view.value.decision.seat].cash ? t("Not enough cash") : t("Not available now") };
}));
// Chairman election: all my remaining shares behind one candidate (a board click still gives a single share).
const supportChoices = computed(() => {
	if (!myTurn.value || endTurnReady.value || kind.value !== "chairmanSupport") return [];
	const { court, ctx, decision, options } = view.value, left = court.filter((seat) => seat === decision.seat).length - ctx.cur;
	return options.filter((o) => o.seat != null).map((option) => {
		const needed = Math.floor(court.length / 2) + 1 - ctx.amounts[option.seat], n = Math.min(left, needed); // the election ends at the majority
		return { options: Array(Math.max(0, n)).fill(option), text: `${playerName(option.seat)} · ${n} ${n === 1 ? t("vote") : t("votes")}${n === needed ? ` · ${t("elects")}` : ""}` };
	}).filter(({ options }) => options.length);
});
// What I have to spend, and the Company's state, beside the question.
const ledger = computed(() => {
	const v = view.value, seat = mySeat.value;
	if (!v || replay.value || gameOver.value) return [];
	return [participant.value && v.players[seat] && `${t("You")}: £${v.players[seat].cash}${v.crown != null ? ` · ${v.cubes[seat]} ${v.cubes[seat] === 1 ? t("promise cube") : t("promise cubes")}` : ""}`,
		`${t("Company")}: ${t("balance")} £${v.balance} · ${t("debt")} ${v.debt} · £${expected(v)} ${t("expected")}`].filter(Boolean);
});
function pick(key) {
	const choices = shownTargets.value.get(key) ?? [];
	if (choices.length === 1 && !choices[0].option.formFirm) choose(choices[0].option);
	else if (choices.length) { picked.value = key; pickedAt.value = lastAt ?? { x: window.innerWidth / 2, y: window.innerHeight / 3 }; }
}
watch(() => JSON.stringify(view.value?.options), () => { picked.value = null; }); // polling swaps in an equal position: keep the bubble
watch(endTurnReady, (ready) => { if (ready) picked.value = null; });
// Binding transfers: any seated player, at any time, also off turn.
const transfers = computed(() => (replay.value || gameOver.value ? [] : (isPlanning.value ? committedView : view).value?.transfers ?? []));
const requestOptions = computed(() => replay.value || gameOver.value ? [] : committedView.value?.requestOptions ?? []);
const visibleDeals = computed(() => replay.value || gameOver.value ? [] : deals.value);
const departedSeats = computed(() => init.playerNames.flatMap((name, seat) => (missing.value.includes(name) ? [seat] : [])));
// Offers leave the position and the turn draft alone; only accepting one changes the position. Returns an error text or "".
async function dealAct(operation, data) {
	if (disabled.value) return t("Please wait a moment and try again.");
	busy.value = true;
	gameRevision += 1;
	try {
		const reply = await post("turn", { action: "deal", operation, ...data, latestUpdate: latestUpdate.value, rulesVersion: rulesVersion.value });
		if (reply.reload) reloadRequired.value = true;
		if (reply.syncError) {
			refreshNeeded.value = true;
			return t("The position changed. Loading the latest position.");
		}
		check(reply);
		applyPosition(reply);
		return reply.dealError ?? "";
	} catch (failure) {
		refreshNeeded.value = !reloadRequired.value;
		return failure.message;
	} finally {
		busy.value = false;
		if (refreshNeeded.value) poll();
		else restoreDraft(true); // my own deal
	}
}
const privatePlayers = computed(() => (init.startingOptions.includes("privateChat") && participant.value && !practice.value && !replay.value && init.selectedSeat == null
	? init.playerNames.map((name, seat) => ({ name, seat })).filter(({ name }) => name && name !== init.name) : []));
async function loadPrivate(name, body) {
	const url = init.urls.privateChat.replace("USERNAME", encodeURIComponent(name));
	const data = await (body == null ? sendJSON(url, undefined, "GET") : sendJSON(url, { body }));
	check(data);
	unreadMessages.value = { ...unreadMessages.value, [name]: 0 };
	return data;
}
const mySeat = computed(() => init.selectedSeat ?? (practice.value ? committedView.value?.decision.seat : init.pov));
const live = computed(() => !replay.value && !gameOver.value);
const blackmailCards = computed(() => live.value ? heldBlackmail(committedView.value?.pauseMoments, privateCards.value.pauses) : []);
const unsetCards = computed(() => blackmailCards.value.filter((card) => card.unset).map((card) => card.id));
const cardsShownToMe = computed(() => live.value ? (privateCards.value.shown ?? []).filter((entry) => entry.to === mySeat.value) : []);
const cardsShownByMe = computed(() => (privateCards.value.shown ?? []).filter((entry) => entry.by === mySeat.value));
const otherPlayers = computed(() => seats.value.filter((seat) => seat !== mySeat.value && seat !== view.value.crown && !missing.value.includes(playerName(seat))));
// Saved at once, one after another, without touching the draft or blocking the next tick.
let cardSaves = 0;
let cardSave = Promise.resolve();
function blackmail(operation, data) {
	cardSaves += 1;
	gameRevision += 1;
	cardSave = cardSave.then(async () => {
		const result = await post("turn", { action: "blackmail", operation, ...data, latestUpdate: latestUpdate.value, rulesVersion: rulesVersion.value });
		if (result.reload) reloadRequired.value = true;
		if (result.syncError) throw new Error(t("The position changed. Please try again."));
		check(result);
		if (cardSaves === 1) applyPosition(result);
	}).catch((failure) => {
		error.value = failure.message;
	}).finally(() => {
		cardSaves -= 1;
		if (error.value) poll();
	});
}
function setPause(card, moments) {
	privateCards.value = { ...privateCards.value, pauses: { ...privateCards.value.pauses, [card]: moments } };
	blackmail("pause", { card, moments });
}
const seats = computed(() => view.value ? view.value.players.map((_, seat) => seat) : []);
const disabled = computed(() => busy.value || !!pendingMove.value || reloadRequired.value || refreshNeeded.value);
const lateSeats = computed(() => (participant.value && !practice.value && !gameOver.value && !replay.value && !draft.value && !myTurn.value && !isPlanning.value
	? seatKickouts.value.filter(([seat, level]) => level > 0 && seat !== init.pov) : []));
function flexiLeft(seat) {
	const used = (flexiData.value ?? []).find((entry) => Array.isArray(entry) && entry[0] === playerName(seat))?.[1] ?? 0;
	return Math.max(0, FLEXI_BANK_SECONDS - Number(used || 0) + Number(seconds.value || 0));
}
function refreshFlexiRemaining() {
	const relevant = kickoutRequired.value === 1 && actor.value != null;
	flexiRemaining.value = relevant ? flexiLeft(actor.value) : -1;
}
watch([kickoutRequired, actor, seconds, flexiData], refreshFlexiRemaining, { immediate: true });
const statusLabels = computed(() => ({
	turn: view.value?.turn ? t("Turn") + " " + view.value.turn : "",
	yourTurn: t("YOUR TURN"), gameOver: t("Game over"), replay: t("Replay"),
	waitingNext: paused.value ? title.value : t("Waiting for the next turn"), waitingFor: t("Waiting for") + " " + waitingNames.value,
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
watch(() => draft.value || held.value, (value) => window[value ? "addEventListener" : "removeEventListener"]("beforeunload", warnUnload));

function discardDraft() {
	draft.value = null;
	draftSteps.value = [];
	endTurnReady.value = false;
	revealPending.value = false;
	message.value = "";
	view.value = committedView.value;
}

function setDraft(payload, data, steps) {
	// Never end the turn here: a reveal (or the batch cap) waits for End turn like a handoff.
	draft.value = payload;
	draftSteps.value = steps;
	revealPending.value = !!data.commitRequired || payload.actions.length === 64;
	endTurnReady.value = revealPending.value || !!data.handoff;
	if (!revealPending.value) view.value = { ...JSON.parse(data.gameData), firmPlanning: committedView.value?.firmPlanning };
}

// The table changed under a draft: keep the choices that are still legal and say what happened.
async function restoreDraft(own = false) {
	if (!held.value?.actions || busy.value || refreshNeeded.value) return;
	const { actions, steps, actionID, question: asked, stale, redo } = held.value;
	busy.value = true;
	gameRevision += 1;
	const payload = (list) => makeMove(init.gameID, latestUpdate.value, rulesVersion.value, list, actionID);
	try {
		const { kept, data } = asked === question(committedView.value) && !finished.value
			? await replayDraft(actions, steps, (list) => post("turn", { ...payload(list), action: "preview" })) : { kept: [] };
		if (data?.syncError) {
			refreshNeeded.value = true;
			return;
		}
		held.value = null;
		const count = kept.reduce((sum, n) => sum + n, 0);
		if (count) setDraft(payload(actions.slice(0, count)), data, kept);
		if (revealPending.value && count > 1) { // the choice that waits for dice hides the board: show the one before it
			const shown = await post("turn", { ...payload(actions.slice(0, count - 1)), action: "preview" });
			if (shown.gameData !== undefined) view.value = JSON.parse(shown.gameData);
		}
		message.value = !count ? t("Something changed in the game and your unsaved choices no longer work. Please choose again.")
			: redo && count === actions.length ? t("Your plan is back. Change it, then end turn again.")
			: count < actions.length ? t("Something changed in the game: your last choices no longer work and were dropped.")
				: own && !stale ? "" : t("Something changed in the game. Your unsaved choices are kept.");
		if (stale && count) message.value += " " + t("Your turn was not saved yet: press End turn again.");
	} catch {
		refreshNeeded.value = true; // offline: the next successful poll tries again
	} finally {
		busy.value = false;
	}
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
	if (data.deals !== undefined) deals.value = data.deals;
	if (data.unreadMessages !== undefined) unreadMessages.value = data.unreadMessages;
	if (data.privateCards !== undefined) privateCards.value = data.privateCards;
	if (data.pausedSeat !== undefined) pausedSeat.value = data.pausedSeat;
	if (data.gameData !== undefined) {
		const nextView = JSON.parse(data.gameData);
		const changed = String(data.latestUpdate) !== String(latestUpdate.value);
		if (changed) {
			confirmation.value = "";
			if (draft.value) held.value = { stale: false, ...held.value, actions: draft.value.actions, steps: draftSteps.value, actionID: draft.value.actionID, question: question(committedView.value) };
			discardDraft();
		} else if (nextView.firmPlanning?.plan && draft.value) discardDraft(); // submitted in another tab
		committedView.value = nextView;
		view.value = draft.value ? { ...view.value, firmPlanning: nextView.firmPlanning } : nextView;
		latestUpdate.value = data.latestUpdate;
		if (changed && panel.value === "history") loadHistory();
		finished.value = data.finishedGame;
		missing.value = data.missingPlayers ?? missing.value;
	}
	rulesVersion.value = data.rulesVersion ?? rulesVersion.value;
	kickoutRequired.value = data.kickoutRequired ?? kickoutRequired.value;
	seatKickouts.value = data.seatKickouts ?? seatKickouts.value;
	seconds.value = data.secondsToNextKickout ?? seconds.value;
	if (data.KickoutFlexiDataArray !== undefined) flexiData.value = data.KickoutFlexiDataArray ?? [];
	if (data.kickoutVotesData !== undefined) kickoutVotes.value = parseVotes(data.kickoutVotesData);
	if (data.kickoutVoteThreshold !== undefined) kickoutThreshold.value = Math.max(1, Number(data.kickoutVoteThreshold) || 1);
}

async function poll() {
	if (polling || cardSaves || busy.value || pendingMove.value || replay.value || reloadRequired.value) return;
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
	restoreDraft();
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
		const mine = payload.actionID != null && payload.actionID === draft.value?.actionID;
		connection.value = "online";
		if (data.reload) reloadRequired.value = true;
		if (data.syncError) {
			error.value = t("The position changed. Loading the latest position.");
			if (mine) held.value = { stale: true };
			refreshNeeded.value = true;
			refresh = true;
		} else {
			if (mine) discardDraft();
			check(data);
			if (data.voteCast) {
				message.value = t("Kickout vote recorded. Waiting for the other players.");
				if (data.votesData !== undefined) kickoutVotes.value = parseVotes(data.votesData);
				if (data.threshold !== undefined) kickoutThreshold.value = Math.max(1, Number(data.threshold) || 1);
			} else {
				applyPosition(data);
				if (payload.action === "loadRewind") {
					panel.value = "";
					message.value = t("Went back to the previous saved position.");
				}
				if (data.firmPlan?.length) held.value = { actions: data.firmPlan, steps: data.firmPlan.map(() => 1), actionID: newActionID(), question: question(committedView.value), redo: true };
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
		else restoreDraft(true);
	}
}

const newActionID = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join("");

function submitPlan() {
	commitDraft({ ...makeMove(init.gameID, latestUpdate.value, rulesVersion.value, draft.value?.actions ?? [], draft.value?.actionID ?? newActionID()), action: "firmPlan" });
}

function redoPlan() {
	if (!disabled.value) submitTurn({ action: "redoFirmPlan", latestUpdate: latestUpdate.value, rulesVersion: rulesVersion.value });
}

function commitDraft(payload = draft.value) {
	if (!payload || disabled.value) return;
	pendingMove.value = payload;
	submitTurn(payload);
}

function choose(option, transfer = false) {
	if (disabled.value || endTurnReady.value || !(myTurn.value || transfer)) return;
	picked.value = null; // the chooser bubble closes with the choice
	// A trade that only exists in my unsaved turn joins that turn, and can be undone with it.
	if (transfer && draft.value && myTurn.value && !isPlanning.value && !savedTransfer(option)) transfer = false;
	if (transfer) {
		// Binding transfers save immediately and do not enter the turn draft or End turn flow.
		const payload = makeMove(init.gameID, latestUpdate.value, rulesVersion.value, [option], newActionID());
		pendingMove.value = payload;
		submitTurn(payload);
		return;
	}
	// Passing on a Crown favor needs no second click.
	if (kind.value === "crownFavor" && !draft.value && ["done", "skipFavors"].includes(option)) return commitDraft(makeMove(init.gameID, latestUpdate.value, rulesVersion.value, [option], newActionID()));
	submitChoices([option], draft.value?.actionID ?? newActionID());
}

// Whether the saved position offers this transfer too (amounts between 1 and the listed most are legal).
function savedTransfer(option) {
	const [[key, value]] = Object.entries(option);
	return (committedView.value?.transfers ?? []).some((saved) => (value.amount != null && saved[key]
		? saved[key].to === value.to && saved[key].amount >= value.amount : JSON.stringify(saved) === JSON.stringify(option)));
}

// Several answers from one form: previewed together, and undone together.
function submitChoices(options, actionID = draft.value?.actionID ?? newActionID()) {
	if (disabled.value || endTurnReady.value || !myTurn.value) return;
	previewActions([...(draft.value?.actions ?? []), ...options], actionID, [...draftSteps.value, options.length]);
}

// Undo one choice (or one form): preview the turn without it (none left = the saved position).
function undo() {
	if (disabled.value || !draft.value) return;
	const actions = draft.value.actions.slice(0, -draftSteps.value.at(-1));
	if (actions.length) previewActions(actions, draft.value.actionID, draftSteps.value.slice(0, -1));
	else discardDraft();
}

async function previewActions(actions, actionID, steps) {
	const payload = makeMove(init.gameID, latestUpdate.value, rulesVersion.value, actions, actionID);
	busy.value = true;
	gameRevision += 1;
	error.value = "";
	message.value = "";
	try {
		const data = await post("turn", { ...payload, action: "preview" });
		if (data.reload) reloadRequired.value = true;
		if (data.syncError) {
			[draft.value, draftSteps.value] = [payload, steps]; // kept: made again on the latest position
			refreshNeeded.value = true;
			error.value = t("The position changed. Loading the latest position.");
		} else {
			check(data);
			setDraft(payload, data, steps);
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
	submitTurn({ action, latestUpdate: latestUpdate.value });
}

function kickout(seat) {
	if (!disabled.value) submitTurn({ action: "kickout", latestUpdate: latestUpdate.value, kickedSeat: seat, kickedName: playerName(seat) });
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
	<TopMenu :init="init" :actors="actors" :order="seats" :player-name="playerName"
		:phase="replay ? t('Replay') : gameOver ? t('Game over') : readable(view?.phase)" :panel="panel" :participant="participant && !replay"
		:finished="gameOver" :busy="disabled || !!draft" :has-notes="!!notes" :connection="connection"
		:replay-url="replay ? '' : replayLink(0)" :replaying="replay" @seat="switchSeat"
		:seconds="participant && !practice && !replay ? seconds : -1"
		:flexi-seconds="participant && !practice && !replay ? flexiRemaining : -1" :kickout-required="participant && !practice && !replay ? kickoutRequired : 0"
		:chat-notification="chatNotification" :unread-messages="Object.values(unreadMessages).reduce((sum, n) => sum + n, 0)" :zoom="zoom" @panel="togglePanel" @zoom="setZoom" />
	<GameStatusBanner :labels="statusLabels" :phase="view && !gameOver ? readable(view.phase) : ''"
		:action="endTurnReady ? t('End your turn') : (paused && actor == null) || planning && !isPlanning ? '' : title" :is-my-turn="myTurn || endTurnReady || isPlanning" :is-game-over="gameOver" :is-replay="replay"
		:current-names="planning && !isPlanning ? waitingNames : ''"
		:player="endTurnReady || planning || actor == null ? null : { name: playerName(actor), background: seatColours[actor] }">
	</GameStatusBanner>
	<transition name="slideBug">
		<div id="bugReport" v-if="panel === 'bug'">
			<BugReportForm game-code="JCS" :game-id="init.gameID" :get-game-data="() => JSON.stringify(view)" @close="panel = ''" />
		</div>
	</transition>
	<UtilityPanels :view="view" :panel="panel" :name="init.name" :notes="notes" :messages="chatMessages" :player-names="init.playerNames"
		:events="history" :history-error="historyError" :history-loading="historyLoading" :replay-step="replayState?.step ?? null" @step="showStep" @preview="previewHistory" @replay-turn="replay ? showStep($event) : startReplay($event)"
		 :busy="disabled || !!draft" :practice="practice" :game-name="init.gameName" :missing="missing"
		:votes="votes" :locale="init.locale" :turn-error="error"
		:private-players="privatePlayers" :unread="unreadMessages" :load-private="loadPrivate" :request="utilityRequest" :rewind="rewind" @notes="notes = $event" @close="panel = ''" />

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
				<section v-if="draft || myTurn || planning || failedSteps.length || lateSeats.length || transfers.length || requestOptions.length || visibleDeals.length || latest.rolls?.length || latest.notes?.length || (participant && !practice && !replay && !gameOver)"
					class="actionArea" :aria-label="t('Actions')">
					<p v-if="ledger.length" class="ledger"><span v-for="line in ledger" :key="line">{{ line }}</span></p>
					<FirmPlanPanel v-if="participant && (planning || failedSteps.length)" :planning="planning" :draft="draft?.actions" :seat="mySeat"
						:failed="failedSteps" :view="view" :player-name="playerName" :disabled="disabled" @redo="redoPlan" />
					<template v-if="myTurn && !endTurnReady">
						<div class="decision">
							<button v-if="hint && hintScrolls" type="button" class="actionHint scrolls" :title="t('Show the highlighted cards')" @click="scrollToTargets">{{ hint }} ↓</button>
							<p v-else-if="hint" class="actionHint">{{ hint }}</p>
							<BlackmailChoice v-if="blackmailChoice" :view="view" :player-name="playerName" :disabled="disabled" @choose="choose" />
							<div v-if="familyChoices.length" class="choiceList">
								<button v-for="choice in familyChoices" :key="choice.text" type="button" class="actionsLineButton" :disabled="disabled || !choice.option" :title="choice.why" @click="choose(choice.option)">{{ choice.text }}</button>
							</div>
							<div v-if="supportChoices.length" class="choiceList">
								<button v-for="choice in supportChoices" :key="choice.text" type="button" class="actionsLineButton" :disabled="disabled" @click="submitChoices(choice.options)">{{ choice.text }}</button>
							</div>
							<Odds :view="view" :disabled="disabled" @choose="choose" />
							<AllocationForm v-if="kind === 'chairmanAllocate' && view.allocateOffices" :view="view" :player-name="playerName" :disabled="disabled" @submit="submitChoices" @debt="choose('takeDebt')" />
							<Consequences v-if="outlook.length" :view="view" :label="label" :player-name="playerName" :disabled="disabled" @choose="choose" />
							<div :key="latestUpdate" class="choiceList">
								<template v-for="(cardOpt, ci) in draftCards" :key="'draft' + ci">
									<button type="button" class="setupDraftCard" :disabled="disabled" :title="label(cardOpt)" :aria-label="label(cardOpt)" @click="choose(cardOpt)">
										<img :src="setupCard(cardOpt.card)" :alt="label(cardOpt)" /><span>{{ setupGives(cardOpt.card) }}</span>
									</button>
								</template>
								<template v-for="(item, index) in strip" :key="index">
									<AmountPicker v-if="item.group === 'amount'" :amounts="amounts" :disabled="disabled"
										:label="(n) => label(amountOption(n))" @choose="choose(amountOption($event))" />
									<StrategyControl v-else-if="item.group === 'strategy'" :options="strategyOptions" :label="label" :zone-name="zoneName" :disabled="disabled" @choose="choose($event)" />
									<button v-else type="button" class="actionsLineButton" :disabled="disabled" :title="label(item.option)" :aria-label="label(item.option)" @click="choose(item.option)">{{ short(item.option).text }}</button>
								</template>
								<button v-if="picked && ownerStep" type="button" class="actionsLineButton" @click="picked = null">{{ t("Cancel") }}</button>
							</div>
						</div>
					</template>
					<ShownCards v-if="cardsShownToMe.length" :entries="cardsShownToMe" :player-name="playerName" :disabled="reloadRequired" @dismiss="blackmail('dismiss', { shownID: $event })" />
					<div v-if="transfers.length" class="transferTools">
						<TransferPanel v-if="transfers.length" :transfers="transfers" :label="label" :player-name="playerName" :disabled="disabled" :crown="view.crown" @give="choose($event, true)" />
					</div>
					<RollResult :results="latest" :player-name="playerName" />
					<DealPanel v-if="transfers.length || requestOptions.length || visibleDeals.length" :deals="visibleDeals" :me="mySeat" :transfers="committedView.transfers ?? []" :request-options="requestOptions" :view="committedView"
						:departed="departedSeats" :player-name="playerName" :disabled="disabled" :act="dealAct" />
				<BlackmailPanel v-if="blackmailCards.length" :cards="blackmailCards" :shown="cardsShownByMe" :players="otherPlayers" :player-name="playerName"
					:disabled="reloadRequired || !!pendingMove" :pause-locked="!!draft" @pause="setPause" @show="(card, to) => blackmail('show', { card, to })" />
				<div v-if="draft || planReady" class="gameUtilities turnControls">
						<span v-if="revealPending" role="status">{{ t("End turn to continue: dice or cards come next, so you cannot undo after that.") }}</span>
						<span v-else-if="endTurnReady" role="status">{{ t("Your turn is done. End turn to pass it on, or undo.") }}</span>
						<button v-if="draft" type="button" class="actionsLineButton" :disabled="disabled" @click="undo">{{ t("Undo") }}</button>
						<button v-if="draft" type="button" class="actionsLineButton" :disabled="disabled" @click="discardDraft">{{ t("Reset turn") }}</button>
						<button v-if="planReady" type="button" class="actionsLineButton" :disabled="disabled" @click="submitPlan">{{ t("End turn") }}</button>
						<button v-else-if="endTurnReady" type="button" class="actionsLineButton" :disabled="disabled" @click="commitDraft()">{{ t("End turn") }}</button>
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
					<KickoutPanel v-for="[seat, level] in lateSeats" :key="latestUpdate + '-' + seat" :name="playerName(seat)" :level="level" :flexi="flexiLeft(seat)"
						:votes="kickoutVotes" :threshold="kickoutThreshold" :voter="init.name" :disabled="disabled" @kickout="kickout(seat)" />
				</section>
				<Chooser v-if="chooser" :chips="chooser.chips" :question="chooser.question" :at="pickedAt" :below="/^(london|firm|seat):/.test(picked)" :disabled="disabled" @choose="choose($event)" @close="picked = null" />
				<aside v-if="vote" class="votePanel" :class="{ ballot: ballotShown }" :aria-label="t('Parliament')">
					<span v-if="votedLaw" class="lawThumb" tabindex="0" :aria-label="vote.law == null ? t('Deregulation') : lawName(vote.law)"
						@mouseenter="peek = votedLaw" @mouseleave="peek = null" @focusin="peek = votedLaw" @focusout="peek = null">
						<img :src="votedLaw" alt="" />
					</span>
					<div v-if="votedLaw" class="voteInfo">
						<strong>{{ vote.law == null ? t("Deregulation") : lawName(vote.law) }}</strong>
						<div v-if="vote.policy != null">{{ t("Policy") }}: {{ policyName(vote.policy) }}</div>
						<div>{{ t("Support") }}: {{ vote.support }}</div>
						<div v-for="seat in ballotShown ? [] : seats" :key="seat"><span class="seatMarker" :style="{ background: seatColours[seat] }"></span>
							{{ playerName(seat) }}: {{ seatVote(seat) }}</div>
					</div>
					<VoteForm v-if="ballotShown" :key="ballotKey" :view="view" :player-name="playerName" :voting="kind === 'vote' && myTurn && !endTurnReady" :disabled="disabled" @submit="submitChoices" />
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
					<BoardArea :view="view" :zoom="zoom" :player-name="playerName" :targets="shownTargets" :preview-targets="previewTargets" :disabled="disabled" :glow="glowTargets" :texts="targetTexts" @pick="pick" @choose="choose($event)" />
					<PlayerArea :view="view" :player-name="playerName" :missing="missing" :finished="gameOver" :targets="shownTargets" :preview-targets="previewTargets" :glow="glowTargets" :you="participant && !practice && !replay ? init.pov : -1" :unset-cards="unsetCards" @pick="pick" />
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
