<script setup>
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue"
import { useI18n } from "vue-i18n"
import * as rf from "../js/UNDreference.js"
import * as view from "../js/UNDview.js"
import * as replay from "../js/UNDreplay.js"
import { useModelStore } from "../stores/UNDstore.js"
import { usePersonalStore } from "../stores/UNDpersonal.js"
import PieceView from "./PieceView.vue"

const { t } = useI18n()
const store = useModelStore()
const personal = usePersonalStore()
const historyPanel = ref(null)
const oldestFirst = ref(false)
let previousFocus = null

const state = computed(() => {
	void store.version
	return store.game
})

function pad(value) {
	return String(value).padStart(2, "0")
}
function shortTime(seconds) {
	const raw = Number(seconds)
	if (!Number.isFinite(raw) || raw <= 0) return ""
	const date = new Date(raw * 1000)
	return `${pad(date.getDate())}/${pad(date.getMonth() + 1)} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}
function chipStyle(seat) {
	const colour = view.seatColour(seat)
	return { backgroundColor: colour, color: "white" }
}
function seatOfHistoryIndex(index) {
	const seat = store.history[index]?.[1]
	return Number.isInteger(seat) && seat >= 0 && seat <= 1 ? seat : -1
}
function playerLabelForIndex(index) {
	const seat = seatOfHistoryIndex(index)
	if (seat < 0) return t("und.history.admin")
	return view.historyName(view.seatName(seat)) || t("und.history.unknownPlayer")
}
function systemTokens(row) {
	const event = row[0]
	const params = row[3] ?? {}
	const tokens = []
	if (event === rf.HIST_END_TURN) return [{ kind: "text", text: t("und.history.endTurn") }]
	if (event === rf.HIST_END_PRETURN || event === rf.HIST_PRETURN_END) return [{ kind: "text", text: t("und.history.endPreturn") }]
	if (event === rf.HIST_RESOLVE_CASUALTY) {
		for (const unitId of params.units ?? []) tokens.push({ kind: "unit", id: unitId })
		if (!tokens.length) tokens.push({ kind: "text", text: t("und.history.resolveCasualty") })
		return tokens
	}
	if (event === rf.HIST_INIT_COMMIT) return [{ kind: "text", text: t("und.history.initCommit") }]
	if (event === rf.HIST_INIT_COMMIT_REVEAL) {
		tokens.push({ kind: "card", id: params.cardId }, { kind: "text", text: t("und.history.initCommitReveal", { card: view.cardName(params.cardId) }) })
		return tokens
	}
	if (event === rf.HIST_INIT_REVEAL) {
		tokens.push({ kind: "card", id: params.cardId }, { kind: "text", text: t("und.history.initReveal", { card: view.cardName(params.cardId) }) })
		return tokens
	}
	if (event === rf.HIST_RESIGN) return [{ kind: "text", text: t("und.history.resign") }]
	if (event === rf.HIST_KICKOUT) {
		const kickerSeat = params[0]
		if (Number.isInteger(kickerSeat) && kickerSeat >= 0) tokens.push({ kind: "chip", seat: kickerSeat }, { kind: "text", text: "→" })
		tokens.push({ kind: "text", text: t("und.history.kickout") })
		return tokens
	}
	if (event === rf.HIST_REWIND) return [{ kind: "text", text: t("und.history.rewind") }]
	if (event === rf.HIST_ADMIN_EDIT) return [{ kind: "text", text: t("und.history.admin") }]
	return tokens
}
function playTokens(row) {
	const params = row[3] ?? {}
	const tokens = []
	if (params.action === "HUNKER") {
		if (params.cardId) tokens.push({ kind: "card", id: params.cardId })
		tokens.push({ kind: "text", text: t("und.history.hunker", { card: view.cardName(params.cardId) }) })
		if (params.escaped) tokens.push({ kind: "text", text: "🏃" })
		return tokens
	}
	if (params.cardId) tokens.push({ kind: "card", id: params.cardId })
	tokens.push({ kind: "text", text: view.actionLabel(params.action) })
	if (params.action === "ATTACK" || params.action === "SUPPRESS") {
		if (params.targetUnitId) tokens.push({ kind: "unit", id: params.targetUnitId })
		for (const die of params.dice ?? []) tokens.push({ kind: "die", value: die })
		tokens.push({ kind: "text", text: params.hit ? t("und.history.hit") : t("und.history.miss") })
	}
	if (params.action === "BLAST") {
		for (const result of params.blastResults ?? []) {
			tokens.push({ kind: "unit", id: result.unitId })
			for (const die of result.dice ?? []) tokens.push({ kind: "die", value: die })
			tokens.push({ kind: "text", text: result.hit ? t("und.history.hit") : t("und.history.miss") })
		}
	}
	if (params.action === "BOLSTER" && Array.isArray(params.cards)) {
		for (const cardId of params.cards) tokens.push({ kind: "card", id: cardId })
	}
	if (params.action === "INSPIRE" && Array.isArray(params.cards)) {
		for (const cardId of params.cards) tokens.push({ kind: "card", id: cardId })
	}
	if (params.action === "COMMAND" || params.action === "RECON") {
		tokens.push({ kind: "text", text: t("und.history.drawHidden", { count: params.drawnCount ?? params.count ?? 0 }) })
	}
	if (params.action === "TARGET" && Number.isInteger(params.tileIndex) && state.value?.board?.tiles?.[params.tileIndex]) {
		const name = state.value.board.tiles[params.tileIndex].name
		tokens.push({ kind: "terrain", id: name })
	}
	if (params.path?.length) {
		const lastTile = state.value.board.tiles[params.path[params.path.length - 1]]
		if (lastTile) tokens.push({ kind: "terrain", id: lastTile.name })
	}
	return tokens
}
function rowTitle(row) {
	const event = row[0]
	const params = row[3] ?? {}
	if (event === rf.HIST_PLAY) {
		const label = params.action === "HUNKER" ? view.actionLabel("HUNKER") : view.actionLabel(params.action)
		return `${view.cardName(params.cardId)} — ${label}${params.action === "ATTACK" || params.action === "SUPPRESS" ? ` (${params.hit ? t("und.history.hit") : t("und.history.miss")})` : ""}`
	}
	const labels = {
		[rf.HIST_END_TURN]: t("und.history.endTurn"),
		[rf.HIST_END_PRETURN]: t("und.history.endPreturn"),
		[rf.HIST_PRETURN_END]: t("und.history.endPreturn"),
		[rf.HIST_INIT_COMMIT]: t("und.history.initCommit"),
		[rf.HIST_INIT_COMMIT_REVEAL]: t("und.history.initCommitReveal", { card: view.cardName(params.cardId) }),
		[rf.HIST_INIT_REVEAL]: t("und.history.initReveal", { card: view.cardName(params.cardId) }),
		[rf.HIST_RESOLVE_CASUALTY]: t("und.history.resolveCasualty"),
		[rf.HIST_RESIGN]: t("und.history.resign"),
		[rf.HIST_KICKOUT]: t("und.history.kickout"),
		[rf.HIST_REWIND]: t("und.history.rewind"),
		[rf.HIST_ADMIN_EDIT]: t("und.history.admin"),
	}
	return labels[event] ?? ""
}

const rows = computed(() => {
	void store.version
	void store.viewSettings.showReplay
	let elapsed = Number(personal.gameCreationTimestamp) || 0
	const out = []
	out.push({
		type: "welcome",
		label: t("und.history.welcome"),
		players: [0, 1].map((seat) => ({ seat, label: view.seatLabel(seat), style: chipStyle(seat) })),
	})
	for (let index = 0; index < store.history.length; index++) {
		const row = store.history[index]
		elapsed += Number(row[2]) || 0
		const event = row[0]
		const seat = Number.isInteger(row[1]) && row[1] >= 0 ? row[1] : -1
		const boundary = [rf.HIST_END_TURN, rf.HIST_END_PRETURN, rf.HIST_PRETURN_END].includes(event)
		const tokens = event === rf.HIST_PLAY ? playTokens(row) : systemTokens(row)
		const label = rowTitle(row)
		const timestamp = shortTime(elapsed)
		out.push({
			type: boundary ? "boundary" : "entry",
			index,
			event,
			seat,
			playerLabel: playerLabelForIndex(index),
			playerStyle: seat >= 0 ? chipStyle(seat) : {},
			tokens,
			label,
			title: label,
			aria: `${playerLabelForIndex(index)}: ${label}, ${timestamp}`,
			shortTime: timestamp,
		})
	}
	const ended = state.value?.phase === rf.PHASE.GAME_OVER || personal.finishedGame
	if (ended && view.winnerSeatOf(state.value) !== null) {
		const winner = view.winnerSeatOf(state.value)
		const points = [0, 1].map((s) => ({ seat: s, points: require_points(state.value, s) }))
		out.push({
			type: "boundary",
			isFinal: true,
			label: t("und.history.finalScores"),
			tokens: [
				{ kind: "chip", seat: winner, label: view.historyName(view.seatName(winner)) },
				{ kind: "text", text: `${points[winner].points} · ${view.winReasonText(state.value.winReason)}` },
			],
			aria: `${t("und.history.finalScores")}: ${view.seatLabel(winner)}`,
			shortTime: shortTime(elapsed),
		})
	}
	return out
})

function require_points(state, seat) {
	return view.pointsRows(state).find((row) => row.seat === seat)?.points ?? 0
}

const orderedRows = computed(() => (oldestFirst.value ? rows.value : [...rows.value].reverse()))

function seek(row) {
	if (row.type !== "entry") return
	if (store.viewSettings.showReplay) replay.goToReplayStep(replay.frameIndexForHistory(row.index))
}
function seekBoundary(row) {
	if (row.type === "boundary" && row.index !== undefined && store.viewSettings.showReplay) replay.goToReplayStep(replay.frameIndexForHistory(row.index))
}
function isCurrentRow(row) {
	if (!store.viewSettings.showReplay || row.index === undefined) return false
	return store.replayIndex === replay.frameIndexForHistory(row.index)
}
function findReplayPosition() {
	nextTick(() => historyPanel.value?.querySelector(".currentReplay")?.scrollIntoView({ block: "center" }))
}

watch(
	() => store.viewSettings.showHistory,
	(open) => {
		if (!open) return
		previousFocus = document.activeElement
		nextTick(() => historyPanel.value?.focus({ preventScroll: true }))
	},
	{ flush: "post" },
)
function close() {
	store.viewSettings.showHistory = false
	nextTick(() => {
		if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true })
	})
}
onBeforeUnmount(() => {
	previousFocus = null
})
</script>

<template>
	<transition name="fade">
		<div v-if="store.viewSettings.showHistory" id="historyTab" ref="historyPanel" tabindex="-1" role="region" :aria-label="t('topMenu.history')" @keydown.esc.stop.prevent="close">
			<div class="historyHeader">
				<h3>{{ t("topMenu.history") }}</h3>
				<div class="historyOrder">
					<label class="textLabel">{{ t("und.history.oldestFirst") }}</label>
					<label class="switch">
						<input type="checkbox" :checked="!oldestFirst" :aria-label="t('und.history.newestFirst')" @change="oldestFirst = !$event.target.checked" />
						<span class="slider round"></span>
					</label>
					<label class="textLabel">{{ t("und.history.newestFirst") }}</label>
				</div>
				<button type="button" class="actionsLineButton" @click="close">{{ t("panels.close") }}</button>
			</div>
			<p v-if="store.viewSettings.showReplay" class="replayHint">
				<span>{{ t("app.replayMode") }}</span>
				<button type="button" class="actionsLineButton" @click="findReplayPosition">{{ t("app.findCurrentReplay") }}</button>
			</p>
			<div class="historyList" role="list">
				<template v-for="(row, index) in orderedRows" :key="index">
					<div v-if="row.type === 'welcome'" class="historyTurn historyBoundary historyWelcome" :aria-label="row.label" :title="row.label">
						<span class="historyWelcomeTitle">{{ row.label }}</span>
						<span class="historyWelcomePlayers">
							<span v-for="player in row.players" :key="player.seat" class="historyWelcomePlayer" :style="player.style">{{ player.label }}</span>
						</span>
					</div>
					<div
						v-else-if="row.type === 'boundary'"
						class="historyTurn historyBoundary"
						:class="{ currentReplay: isCurrentRow(row), selectableReplay: store.viewSettings.showReplay && row.index !== undefined }"
						role="button"
						:tabindex="store.viewSettings.showReplay && row.index !== undefined ? 0 : undefined"
						:aria-label="row.aria"
						:title="row.title"
						@click="seekBoundary(row)"
						@keydown.enter.prevent="seekBoundary(row)"
						@keydown.space.prevent="seekBoundary(row)"
					>
						<span class="historyTurnLabel">{{ row.label }}</span>
						<span class="historyScores">
							<template v-for="(tok, ti) in row.tokens" :key="ti">
								<span v-if="tok.kind === 'text'" class="historyActionText">{{ tok.text }}</span>
								<span v-else-if="tok.kind === 'chip'" class="historyPlayer" :style="chipStyle(tok.seat)">{{ tok.label ?? view.historyName(view.seatName(tok.seat)) }}</span>
								<PieceView v-else-if="tok.kind === 'card'" class="histCard" kind="card" :id="tok.id" />
								<PieceView v-else-if="tok.kind === 'unit'" class="histUnit" kind="unit" :id="tok.id" />
							</template>
						</span>
						<span class="historyTime" :title="row.title">{{ row.shortTime }}</span>
					</div>
					<div
						v-else
						class="historyEntry"
						:class="{ currentReplay: isCurrentRow(row), selectableReplay: store.viewSettings.showReplay }"
						role="button"
						:tabindex="store.viewSettings.showReplay ? 0 : undefined"
						:aria-current="isCurrentRow(row) ? 'step' : undefined"
						:aria-label="row.aria"
						:title="row.title"
						@click="seek(row)"
						@keydown.enter.prevent="seek(row)"
						@keydown.space.prevent="seek(row)"
					>
						<span v-if="row.seat >= 0" class="historyPlayer" :style="row.playerStyle">{{ row.playerLabel }}</span>
						<span v-else class="historyPlayer adminChip">{{ row.playerLabel }}</span>
						<span class="historyParts">
							<template v-for="(tok, ti) in row.tokens" :key="ti">
								<PieceView v-if="tok.kind === 'card'" class="histCard" kind="card" :id="tok.id" />
								<PieceView v-else-if="tok.kind === 'unit'" class="histUnit" kind="unit" :id="tok.id" />
								<PieceView v-else-if="tok.kind === 'terrain'" class="histTile" kind="terrain" :id="tok.id" />
								<span v-else-if="tok.kind === 'chip'" class="historyPlayer" :style="chipStyle(tok.seat)">{{ view.historyName(view.seatName(tok.seat)) }}</span>
								<span v-else-if="tok.kind === 'die'" class="historyDie" :class="{ zero: tok.value === 0 }">{{ tok.value }}</span>
								<span v-else class="historyActionText">{{ tok.text }}</span>
							</template>
						</span>
						<span class="historyTime" :title="row.title">{{ row.shortTime }}</span>
					</div>
				</template>
				<div v-if="store.history.length === 0" class="empty">{{ t("und.history.empty") }}</div>
			</div>
		</div>
	</transition>
</template>

<style scoped>
#historyTab {
	position: fixed;
	left: 2px;
	top: var(--game-panel-top, 60px);
	z-index: 9999;
	width: min(500px, calc(100vw - 4px));
	max-height: calc(100vh - var(--game-panel-top, 60px));
	overflow-y: auto;
	box-sizing: border-box;
	margin: 0;
	background: #d4eafd;
	border: 2px solid black;
	padding: 8px;
	text-align: center;
	outline: none;
}
#historyTab:focus-visible { outline: 2px solid #177daf; outline-offset: -2px; }
.historyHeader { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; }
.historyHeader h3 { margin: 0 auto 0 0; font-size: 18px; }
.historyHeader .actionsLineButton { min-height: 30px; padding: 3px 8px; font-size: 13px; margin: 0; }
.historyOrder { display: flex; align-items: center; gap: 6px; font-size: 12px; }
.historyOrder .switch { position: relative; display: inline-block; width: 54px; height: 30px; }
.historyOrder .switch input { opacity: 0; width: 0; height: 0; }
.historyOrder .slider { position: absolute; inset: 0; cursor: pointer; background: #2196f3; transition: 0.3s; }
.historyOrder .slider:before { position: absolute; content: ""; height: 22px; width: 22px; left: 4px; bottom: 4px; background: white; transition: 0.3s; }
.historyOrder input:checked + .slider:before { transform: translateX(24px); }
.historyOrder input:focus-visible + .slider { outline: 2px solid #177daf; outline-offset: 2px; }
.historyOrder .slider.round { border-radius: 34px; }
.historyOrder .slider.round:before { border-radius: 50%; }
.historyList { display: flex; flex-direction: column; gap: 4px; margin-top: 8px; text-align: left; }
.historyEntry {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 5px;
	min-height: 40px;
	padding: 2px 6px;
	border: 1px solid #4d6f8b;
	border-radius: 3px;
	background: #eaf5ff;
}
.historyEntry.currentReplay,
.historyBoundary.currentReplay { box-shadow: inset 3px 0 #177daf; background: #d7ecff; }
.selectableReplay { cursor: pointer; }
.selectableReplay:hover { outline: 1px solid #177daf; }
.historyTurn { display: flex; align-items: center; gap: 6px; min-height: 28px; padding: 2px 6px; border-radius: 3px; background: #202020; color: #fff; }
.historyWelcome { flex-direction: column; justify-content: center; gap: 4px; padding: 6px; }
.historyWelcomeTitle { font-size: 14px; font-weight: bold; }
.historyWelcomePlayers { display: flex; flex-wrap: wrap; justify-content: center; gap: 6px; }
.historyWelcomePlayer { padding: 0 6px; border: 1px solid #fff; border-radius: 3px; font-size: 13px; font-weight: bold; line-height: 20px; }
.historyTurnLabel { flex: 1; text-align: center; font-size: 14px; font-weight: bold; }
.historyTurn .historyTime { color: #cfcfcf; }
.historyScores { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; }
.historyPlayer {
	max-width: 130px;
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
	padding: 0 6px;
	border: 1px solid #222;
	border-radius: 3px;
	font-size: 13px;
	font-weight: bold;
	line-height: 20px;
}
.adminChip { background: #555; color: #fff; }
.historyParts { display: flex; align-items: center; flex-wrap: wrap; gap: 3px; flex: 1; min-width: 0; }
.historyActionText { font-size: 13px; font-weight: bold; }
.histCard { width: 26px; aspect-ratio: 455 / 631; border-radius: 2px; overflow: hidden; flex: 0 0 auto; border: 1px solid #555; }
.histUnit { width: 26px; height: 26px; border-radius: 50%; overflow: hidden; flex: 0 0 auto; border: 1px solid #555; }
.histTile { width: 28px; height: 28px; border-radius: 2px; overflow: hidden; flex: 0 0 auto; border: 1px solid #555; }
.historyDie { display: inline-flex; align-items: center; justify-content: center; width: 18px; height: 18px; border: 1px solid #333; border-radius: 3px; background: #fff; font-size: 11px; font-weight: bold; color: #222; }
.historyDie.zero { background: #ffe7a8; border-color: #b37a00; }
.historyTime { margin-left: auto; font-size: 12px; color: #444; white-space: nowrap; }
.empty { color: #666; padding: 6px; text-align: center; }
.replayHint { display: flex; flex-wrap: wrap; justify-content: center; align-items: center; gap: 8px; margin: 6px 0 0; font-size: 14px; }
.replayHint .actionsLineButton { padding: 3px 8px; font-size: 13px; }
.fade-enter-active, .fade-leave-active { transition: opacity 0.2s ease-in-out; }
.fade-enter-from, .fade-leave-to { opacity: 0; }
</style>
