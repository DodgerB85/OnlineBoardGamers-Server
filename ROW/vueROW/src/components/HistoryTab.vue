<script setup>
/** History panel: one compact row per player turn, an icon segment per action, full text on hover. */
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue"
import { useI18n } from "vue-i18n"
import * as model from "../js/ROWmodel"
import * as view from "../js/ROWview"
import * as rf from "../js/ROWreference"
import { expandAction, expandHistoryAction } from "../js/ROWfuncs"
import { formatTimestamp } from "../js/ROWchat"
import * as replay from "../js/ROWreplay"
import { groupTurns, highlightHistoryEntry, undoneIndexes } from "../js/ROWhistory"
import { useModelStore } from "../stores/ROWstore.js"
import HistoryTokens from "./HistoryTokens.vue"
import { usePersonalStore } from "../stores/ROWpersonal.js"

const { t } = useI18n()
const store = useModelStore()
const personal = usePersonalStore()
const historyPanel = ref(null)
const oldestFirst = ref(false)
const showRaw = computed(() => personal.name === "admin" && !store.viewSettings.showReplay)
let previousFocus = null

const rawEntry = (entry) => JSON.stringify(entry)

const chipStyle = (colour) => ({ backgroundColor: colour, color: colour === "yellow" || colour === "white" ? "black" : "white" })
const seatColour = (name) => {
	const player = (store.state?.players ?? []).find((p) => p.name === name)
	return player ? view.displayColour(player) : "red"
}

const rows = computed(() => {
	store.version
	let time = Number(personal.gameCreationTimestamp) || 0
	const out = []
	const welcomeLabel = t("row.history.welcome")
	const welcomePlayers = (store.state?.players ?? []).map((player) => ({
		name: player.name,
		label: view.displayName(player.name),
		style: chipStyle(view.displayColour(player)),
	}))
	const welcomeNames = welcomePlayers.map((player) => player.label).join(", ")
	out.push({
		isBoundary: true,
		isWelcome: true,
		historyIndex: -1,
		playerLabel: "",
		playerStyle: {},
		label: welcomeLabel,
		players: welcomePlayers,
		tokens: [],
		title: welcomeNames ? `${welcomeLabel}: ${welcomeNames}` : welcomeLabel,
		aria: welcomeNames ? `${welcomeLabel}: ${welcomeNames}` : welcomeLabel,
		timestamp: "",
		shortTime: "",
	})
	const items = []
	for (let index = 0; index < store.history.length; index++) {
		const entry = store.history[index]
		const [event, playerIndex, delta, publicParams, gain] = entry
		time += Number(delta) || 0
		const playerName = model.playerNameByIndex(playerIndex)
		const hidden = playerName ? store.hiddenHistory?.[playerName]?.find(([i]) => i === index) : null
		const params = hidden ? hidden[1] : publicParams
		const colour = seatColour(playerName)
		let playerLabel = playerIndex === -1 ? t("row.history.admin") : view.historyName(playerName) || t("row.history.unknownPlayer")
		let playerStyle = chipStyle(colour)
		const eventName = rf.historyEventName(event)
		const actionType = rf.actionTypeByCode(event)
		const action = actionType ? expandHistoryAction(event, params?.[0]) : null
		const followups = action
			? (params ?? [])
					.slice(1)
					.map((payload) => payload && expandAction(payload))
					.filter(Boolean)
			: []
		const tokens = action ? view.historyActionTokens(action, colour) : []
		// Auto follow-up actions are nested after the main action's tokens.
		const nested = followups.map((followup) => view.historyActionTokens(followup, colour)).filter((list) => list.length)
		const deltaTokens = view.historyDeltaTokens(gain, { dollars: !view.historyShowsIncome(action) })
		// A turn of nothing but END_TURN (e.g. after an undo) still needs a clickable mark.
		if (event === rf.HIST_END_TURN) tokens.push({ text: "⏭", cls: "historyArrow" })
		else if (!actionType) {
			const icon = event === rf.HIST_SKIP ? "icon-stop" : event === rf.HIST_ADMIN_EDIT ? "icon-notebook" : event === rf.HIST_KICKOUT || event === rf.HIST_RESIGN ? "icon-danger" : "icon-rewind"
			tokens.push({ img: view.getImage(icon), cls: "historyImg" })
			const kicker = event === rf.HIST_KICKOUT && params?.[0] >= 0 ? model.playerNameByIndex(params[0]) : null
			if (kicker) {
				// Kicker chip first, then ⚠ → the player who was kicked out.
				tokens.push({ text: "→", cls: "historyArrow" }, { chip: playerLabel, style: playerStyle })
				playerLabel = view.historyName(kicker)
				playerStyle = chipStyle(seatColour(kicker))
			} else if (event !== rf.HIST_SKIP) tokens.push({ text: view.humanizeAction(eventName), cls: "historyActionLabel" })
		}
		const timestamp = formatTimestamp(time)
		const label = view.humanizeAction(eventName)
		let detail = ""
		if (event === rf.HIST_ADMIN_EDIT) detail = view.describeAdminChanges(params ?? [])
		else if (action?.steps?.length) {
			detail = [action.from, ...action.steps].filter(Boolean).map(view.locationLabel).join(" → ")
			const fees = Object.entries(action.playerFees ?? {}).map(([player, fee]) => t("row.map.playerFee", { fee, player: view.historyName(player) }))
			if (action.bankFees) fees.push(t("row.map.playerFee", { fee: action.bankFees, player: t("row.history.bank") }))
			if (fees.length) detail += ` (${fees.join(", ")})`
		}
		else if (action?.location) detail = view.locationLabel(action.location)
		else if (action?.city) detail = view.locationLabel(action.city)
		else if (action?.town) detail = view.locationLabel(action.town)
		items.push({
			historyIndex: index,
			playerLabel,
			playerStyle,
			label,
			tokens: tokens.filter(Boolean),
			nested,
			deltaTokens,
			isEndTurn: event === rf.HIST_END_TURN,
			title: detail ? `${label}: ${detail}` : `${label} — ${timestamp}`,
			aria: `${playerLabel}: ${label}${detail ? `, ${detail}` : ""}${timestamp ? `, ${timestamp}` : ""}`,
			timestamp,
			shortTime: timestamp ? `${timestamp.slice(0, 5)} ${timestamp.slice(11, 16)}` : "",
			raw: rawEntry(entry),
		})
	}
	for (const group of groupTurns(store.history, undoneIndexes(store.history))) {
		const members = group.indexes.map((i) => items[i])
		const last = members[members.length - 1]
		const rawLines = members.map((member) => member.raw).filter(Boolean)
		if (group.system) {
			out.push({ ...last, isSystem: true, indexes: group.indexes, rawLines })
			continue
		}
		out.push({
			isTurn: true,
			indexes: group.indexes,
			playerLabel: members[0].playerLabel,
			playerStyle: members[0].playerStyle,
			segments: members.filter((m) => !m.isEndTurn || members.length === 1),
			timestamp: last.timestamp,
			shortTime: last.shortTime,
			rawLines,
		})
	}
	if (store.game?.isEnded()) {
		const finalTime = formatTimestamp(time)
		const ranking = store.game.ranking?.() ?? []
		const scores = ranking.map((name) => `${view.historyName(name)} ${store.game.getScore(name)}`).join(", ")
		const finalLabel = t("row.history.finalScores")
		out.push({
			isBoundary: true,
			historyIndex: -1,
			playerLabel: "",
			playerStyle: {},
			label: finalLabel,
			tokens: ranking.flatMap((name) => [{ chip: view.historyName(name), style: chipStyle(seatColour(name)) }, { text: store.game.getScore(name), cls: "historyCount" }]),
			title: scores ? `${finalLabel}: ${scores} — ${finalTime}` : `${finalLabel} — ${finalTime}`,
			aria: scores ? `${finalLabel}: ${scores}` : finalLabel,
			timestamp: finalTime,
			shortTime: finalTime ? `${finalTime.slice(0, 5)} ${finalTime.slice(11, 16)}` : "",
		})
	}
	return out
})
// Stored oldest first; show newest first by default like the sibling history tabs.
const orderedRows = computed(() => {
	return oldestFirst.value ? rows.value : [...rows.value].reverse()
})
const currentHistory = computed(() => (store.viewSettings.showReplay ? replay.currentFrameHistoryIndex() : -1))
const isCurrent = (...indexes) => indexes.includes(currentHistory.value)

function seek(row) {
	if (store.viewSettings.showReplay) replay.goToReplayStep(replay.frameIndexForHistory(row.historyIndex))
	else highlightHistoryEntry(row.historyIndex)
}

function findReplayPosition() {
	historyPanel.value?.querySelector(".currentReplay")?.scrollIntoView({ block: "center" })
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
	store.clearHistoryHighlights()
	nextTick(() => {
		if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true })
	})
}

onBeforeUnmount(() => {
	previousFocus = null
	store.clearHistoryHighlights()
})
</script>

<template>
	<transition name="fade">
		<div
			v-if="store.viewSettings.showHistory"
			id="historyTab"
			ref="historyPanel"
			tabindex="-1"
			role="region"
			:aria-label="t('topMenu.history')"
			@keydown.esc.stop.prevent="close"
		>
			<div class="historyHeader">
				<h3>{{ t("topMenu.history") }}</h3>
				<div class="historyOrder">
					<label class="textLabel">{{ t("row.history.oldestFirst") }}</label>
					<label class="switch">
						<input type="checkbox" :checked="!oldestFirst" :aria-label="t('row.history.newestFirst')" @change="oldestFirst = !$event.target.checked" />
						<span class="slider round"></span>
					</label>
					<label class="textLabel">{{ t("row.history.newestFirst") }}</label>
				</div>
				<button type="button" class="actionsLineButton" @click="close">{{ t("panels.close") }}</button>
			</div>
			<p v-if="store.viewSettings.showReplay" class="replayHint">
				<span>{{ t("app.replayMode") }}</span>
				<button type="button" class="actionsLineButton" @click="findReplayPosition">{{ t("app.findCurrentReplay") }}</button>
			</p>
			<div class="historyList" role="list">
				<template v-for="(h, i) in orderedRows" :key="i">
					<div v-if="h.isBoundary" class="historyTurn historyBoundary" :class="{ historyWelcome: h.isWelcome }" :aria-label="h.aria" :title="h.title">
						<template v-if="h.isWelcome">
							<span class="historyWelcomeTitle">{{ h.label }}</span>
							<span class="historyWelcomePlayers">
								<span v-for="player in h.players" :key="player.name" class="historyWelcomePlayer" :style="player.style">{{ player.label }}</span>
							</span>
						</template>
						<template v-else>
							<span class="historyTurnLabel">{{ h.label }}</span>
							<span v-if="h.tokens.length" class="historyScores"><HistoryTokens :tokens="h.tokens" /></span>
							<span class="historyTime" :title="h.timestamp">{{ h.shortTime }}</span>
						</template>
					</div>
					<div v-else-if="h.isSystem" class="historyEntry" :class="{ currentReplay: isCurrent(...h.indexes), selectableReplay: true }" role="button" tabindex="0" :aria-current="isCurrent(...h.indexes) ? 'step' : undefined" :aria-label="h.aria" :title="h.title" @click="seek(h)" @keydown.enter.prevent="seek(h)" @keydown.space.prevent="seek(h)">
						<span class="historyPlayer" :style="h.playerStyle">{{ h.playerLabel }}</span>
						<span class="historyParts"><HistoryTokens :tokens="h.tokens" /></span>
						<span class="historyTime" :title="h.timestamp">{{ h.shortTime }}</span>
						<div v-if="showRaw" class="entry3Div"><div v-for="(raw, k) in h.rawLines" :key="k">{{ raw }}</div></div>
					</div>
					<div v-else class="historyEntry" :class="{ currentReplay: isCurrent(...h.indexes) }">
						<span class="historyPlayer" :style="h.playerStyle">{{ h.playerLabel }}</span>
						<span class="historyParts">
							<span
								v-for="seg in h.segments"
								:key="seg.historyIndex"
								class="historySegment selectableReplay"
								:class="{ currentReplay: isCurrent(seg.historyIndex) }"
								role="button"
								tabindex="0"
								:aria-current="isCurrent(seg.historyIndex) ? 'step' : undefined"
								:aria-label="seg.aria"
								:title="seg.title"
								@click="seek(seg)"
								@keydown.enter.prevent="seek(seg)"
								@keydown.space.prevent="seek(seg)"
							>
								<HistoryTokens :tokens="seg.tokens" />
								<span v-if="seg.tokens.length === 0 && seg.nested.length === 0 && seg.deltaTokens.length === 0" class="historyActionLabel">{{ seg.label }}</span>
								<span v-for="(list, k) in seg.nested" :key="k" class="historyNested"><HistoryTokens :tokens="list" /></span>
								<HistoryTokens :tokens="seg.deltaTokens" />
							</span>
						</span>
						<span class="historyTime" :title="h.timestamp">{{ h.shortTime }}</span>
						<div v-if="showRaw" class="entry3Div"><div v-for="(raw, k) in h.rawLines" :key="k">{{ raw }}</div></div>
					</div>
				</template>
				<div v-if="store.history.length === 0" class="empty">{{ t("row.history.empty") }}</div>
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
.historyOrder { display: flex; align-items: center; gap: 6px; font-size: 13px; }
.historyOrder .switch { position: relative; display: inline-block; width: 60px; height: 34px; }
.historyOrder .switch input { opacity: 0; width: 0; height: 0; }
.historyOrder .slider { position: absolute; inset: 0; cursor: pointer; background: #2196f3; transition: 0.4s; }
.historyOrder .slider:before { position: absolute; content: ""; height: 26px; width: 26px; left: 4px; bottom: 4px; background: white; transition: 0.4s; }
.historyOrder input:checked + .slider:before { transform: translateX(26px); }
.historyOrder input:focus-visible + .slider { outline: 2px solid #177daf; outline-offset: 2px; }
.historyOrder .slider.round { border-radius: 34px; }
.historyOrder .slider.round:before { border-radius: 50%; }
.historyList { display: flex; flex-direction: column; gap: 4px; margin-top: 8px; text-align: left; }
.historyEntry {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 6px;
	min-height: 32px;
	padding: 2px 6px;
	border: 1px solid #4d6f8b;
	border-radius: 3px;
	background: #eaf5ff;
}
.historyTurn { display: flex; align-items: center; gap: 6px; min-height: 28px; padding: 2px 6px; border-radius: 3px; background: #202020; color: #fff; }
.historyWelcome { flex-direction: column; justify-content: center; gap: 4px; padding: 6px; }
.historyWelcomeTitle { font-size: 14px; font-weight: bold; }
.historyWelcomePlayers { display: flex; flex-wrap: wrap; justify-content: center; gap: 6px; }
.historyWelcomePlayer { padding: 0 6px; border: 1px solid #fff; border-radius: 3px; font-size: 13px; font-weight: bold; line-height: 20px; }
.historyTurnLabel { flex: 1; text-align: center; font-size: 14px; font-weight: bold; }
.historyTurn .historyTime { color: #cfcfcf; }
.historyScores { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; }
.historyTurn .historyPlayer { border-color: #fff; }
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
.historyParts { display: flex; align-items: center; flex-wrap: wrap; gap: 2px 0; flex: 1; min-width: 0; }
.historySegment { display: inline-flex; align-items: center; flex-wrap: wrap; gap: 3px; padding: 0 5px; border-left: 1px solid #9cb6cc; }
.historySegment:first-child { border-left: 0; }
.historyNested { display: inline-flex; align-items: center; gap: 3px; margin-left: 2px; padding-left: 4px; border-left: 2px dotted #4d6f8b; opacity: 0.85; }
.entry3Div { flex-basis: 100%; width: 100%; margin-top: 2px; font-family: monospace; font-size: 11px; line-height: 1.25; color: #333; white-space: pre-wrap; overflow-wrap: anywhere; text-align: left; }
.historyTime { margin-left: auto; font-size: 12px; color: #444; white-space: nowrap; }
.empty { color: #666; padding: 6px; text-align: center; }
.replayHint { display: flex; flex-wrap: wrap; justify-content: center; align-items: center; gap: 8px; margin: 6px 0 0; font-size: 14px; }
.replayHint .actionsLineButton { padding: 3px 8px; font-size: 13px; }
.selectableReplay { cursor: pointer; }
.selectableReplay:hover { outline: 1px solid #177daf; }
.currentReplay { box-shadow: inset 3px 0 #177daf; background: #e5f3ff; }
.fade-enter-active, .fade-leave-active { transition: opacity 0.2s ease-in-out; }
.fade-enter-from, .fade-leave-to { opacity: 0; }
</style>
