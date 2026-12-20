<script setup>
/** History panel: compact visual rows, one per action, with the full text on hover. */
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue"
import { useI18n } from "vue-i18n"
import * as model from "../js/ROWmodel"
import * as view from "../js/ROWview"
import * as rf from "../js/ROWreference"
import { expandAction, expandHistoryAction } from "../js/ROWfuncs"
import { formatTimestamp } from "../js/ROWchat"
import * as replay from "../js/ROWreplay"
import { highlightHistoryEntry } from "../js/ROWhistory"
import { useModelStore } from "../stores/ROWstore.js"
import { usePersonalStore } from "../stores/ROWpersonal.js"

const { t } = useI18n()
const store = useModelStore()
const personal = usePersonalStore()
const historyPanel = ref(null)
const oldestFirst = ref(false)
let previousFocus = null

const rows = computed(() => {
	store.version
	let time = Number(personal.gameCreationTimestamp) || 0
	const out = []
	const startTime = formatTimestamp(time)
	const startLabel = t("row.history.startOfGame")
	out.push({
		isBoundary: true,
		historyIndex: -1,
		playerLabel: "",
		playerStyle: {},
		label: startLabel,
		tokens: [],
		title: `${startLabel} — ${startTime}`,
		aria: `${startLabel}${startTime ? `, ${startTime}` : ""}`,
		timestamp: startTime,
		shortTime: startTime ? `${startTime.slice(0, 5)} ${startTime.slice(11, 16)}` : "",
	})
	for (let index = 0; index < store.history.length; index++) {
		const entry = store.history[index]
		const [event, playerIndex, delta, publicParams] = entry
		time += Number(delta) || 0
		const playerName = model.playerNameByIndex(playerIndex)
		const hidden = playerName ? store.hiddenHistory?.[playerName]?.find(([i]) => i === index) : null
		const params = hidden ? hidden[1] : publicParams
		const player = (store.state?.players ?? []).find((p) => p.name === playerName)
		const colour = player ? view.displayColour(player) : "red"
		const playerLabel = playerIndex === -1 ? t("row.history.admin") : view.historyName(playerName) || t("row.history.unknownPlayer")
		const eventName = rf.historyEventName(event)
		const actionType = rf.actionTypeByCode(event)
		const action = actionType ? expandHistoryAction(event, params?.[0]) : null
		const followups = action
			? (params ?? [])
					.slice(1)
					.map((payload) => payload && expandAction(payload))
					.filter(Boolean)
			: []
		const tokens = action
			? [...view.historyActionTokens(action, colour), ...followups.flatMap((followup) => view.historyActionTokens(followup, colour))]
			: []
		if (!actionType) {
			const icon = event === rf.HIST_ADMIN_EDIT ? "icon-notebook" : event === rf.HIST_KICKOUT || event === rf.HIST_RESIGN ? "icon-danger" : "icon-rewind"
			tokens.push({ img: view.getImage(icon), cls: "historyImg" }, { text: view.humanizeAction(eventName), cls: "historyActionLabel" })
		}
		const timestamp = formatTimestamp(time)
		const label = view.humanizeAction(eventName)
		let detail = ""
		if (event === rf.HIST_ADMIN_EDIT) detail = view.describeAdminChanges(params ?? [])
		else if (action?.steps?.length) detail = [action.from, ...action.steps].filter(Boolean).map(view.locationLabel).join(" → ")
		else if (action?.location) detail = view.locationLabel(action.location)
		else if (action?.city) detail = view.locationLabel(action.city)
		else if (action?.town) detail = view.locationLabel(action.town)
		out.push({
			isTurnBreak: event === rf.HIST_END_TURN,
			historyIndex: index,
			playerLabel,
			playerStyle: {
				backgroundColor: colour,
				color: colour === "yellow" || colour === "white" ? "black" : "white",
			},
			label,
			tokens: tokens.filter(Boolean),
			title: detail ? `${label}: ${detail}` : `${label} — ${timestamp}`,
			aria: `${playerLabel}: ${label}${detail ? `, ${detail}` : ""}${timestamp ? `, ${timestamp}` : ""}`,
			timestamp,
			shortTime: timestamp ? `${timestamp.slice(0, 5)} ${timestamp.slice(11, 16)}` : "",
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
			tokens: [],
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
	const ordered = oldestFirst.value ? rows.value : [...rows.value].reverse()
	const currentHistory = store.viewSettings.showReplay ? replay.currentFrameHistoryIndex() : -1
	return ordered.map((row) => ({ ...row, current: store.viewSettings.showReplay && row.historyIndex === currentHistory }))
})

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
					<div v-if="h.isBoundary" class="historyTurn historyBoundary" :aria-label="h.aria" :title="h.title">
						<span class="historyTurnLabel">{{ h.label }}</span>
						<span class="historyTime" :title="h.timestamp">{{ h.shortTime }}</span>
					</div>
					<div v-else-if="h.isTurnBreak" class="historyTurn" :class="{ currentReplay: h.current, selectableReplay: true }" role="button" tabindex="0" :aria-current="h.current ? 'step' : undefined" :aria-label="h.aria" :title="h.title" @click="seek(h)" @keydown.enter.prevent="seek(h)" @keydown.space.prevent="seek(h)">
						<span class="historyPlayer" :style="h.playerStyle">{{ h.playerLabel }}</span>
						<span class="historyTurnLabel">{{ h.label }}</span>
						<span class="historyTime" :title="h.timestamp">{{ h.shortTime }}</span>
					</div>
					<div v-else class="historyEntry" :class="{ currentReplay: h.current, selectableReplay: true }" role="button" tabindex="0" :aria-current="h.current ? 'step' : undefined" :aria-label="h.aria" :title="h.title" @click="seek(h)" @keydown.enter.prevent="seek(h)" @keydown.space.prevent="seek(h)">
						<span class="historyPlayer" :style="h.playerStyle">{{ h.playerLabel }}</span>
						<span class="historyParts">
							<template v-for="(part, j) in h.tokens" :key="j">
								<img v-if="part.img" :class="part.cls" :src="part.img" alt="" />
								<span v-else-if="part.disc" class="historyDisc" :style="{ backgroundColor: part.colour }"></span>
								<span v-else :class="part.cls">{{ part.text }}</span>
							</template>
							<span v-if="h.tokens.length === 0" class="historyActionLabel">{{ h.label }}</span>
						</span>
						<span class="historyTime" :title="h.timestamp">{{ h.shortTime }}</span>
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
	top: 60px;
	z-index: 9999;
	width: min(500px, calc(100vw - 4px));
	max-height: calc(100vh - 60px);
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
	align-items: center;
	gap: 6px;
	min-height: 40px;
	padding: 2px 6px;
	border: 1px solid #4d6f8b;
	border-radius: 3px;
	background: #eaf5ff;
}
.historyTurn {
	display: flex;
	align-items: center;
	gap: 6px;
	min-height: 28px;
	padding: 2px 6px;
	border-radius: 3px;
	background: #202020;
	color: #fff;
}
.historyTurn .historyPlayer { border-color: #fff; }
.historyTurnLabel { flex: 1; text-align: center; font-size: 14px; font-weight: bold; }
.historyTurn .historyTime { color: #cfcfcf; }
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
.historyParts { display: flex; align-items: center; flex-wrap: wrap; gap: 4px; flex: 1; min-width: 0; }
.historyTime { margin-left: auto; font-size: 12px; color: #444; white-space: nowrap; }
.historyImg { height: 26px; width: auto; max-width: 42px; object-fit: contain; vertical-align: middle; }
.historyCardImg { height: 44px; width: auto; border: 1px solid #555; border-radius: 2px; object-fit: contain; vertical-align: middle; }
.historyTileImg { height: 38px; width: auto; border-radius: 2px; object-fit: contain; vertical-align: middle; }
.historyWorkerImg { height: 36px; width: auto; border-radius: 2px; object-fit: contain; vertical-align: middle; }
.historyLocationImg { height: 40px; width: auto; max-width: 62px; border-radius: 2px; object-fit: contain; vertical-align: middle; }
.historyDisc {
	width: 26px;
	height: 26px;
	flex: none;
	border: 2px solid #222;
	border-radius: 50%;
	box-sizing: border-box;
	box-shadow: inset 0 0 0 3px rgba(255, 255, 255, 0.55);
}
.historyText { font-size: 14px; line-height: 1; }
.historyCount { font-size: 16px; font-weight: bold; }
.historyArrow { font-size: 22px; font-weight: bold; color: #333; }
.historyCross { font-size: 18px; font-weight: bold; color: #a31515; }
.historyBranchlet { font-size: 22px; line-height: 1; color: #2e7d32; }
.historyActionLabel { font-size: 14px; font-weight: bold; }
.historyLoc {
	padding: 0 6px;
	border: 1px solid #5b7f9c;
	border-radius: 3px;
	background: #fff;
	font-size: 13px;
	font-weight: bold;
	line-height: 21px;
	white-space: nowrap;
}
.empty { color: #666; padding: 6px; text-align: center; }
.replayHint { display: flex; flex-wrap: wrap; justify-content: center; align-items: center; gap: 8px; margin: 6px 0 0; font-size: 14px; }
.replayHint .actionsLineButton { padding: 3px 8px; font-size: 13px; }
.selectableReplay { cursor: pointer; }
.selectableReplay:hover { outline: 1px solid #177daf; }
.currentReplay { box-shadow: inset 3px 0 #177daf; background: #e5f3ff; }
.fade-enter-active, .fade-leave-active { transition: opacity 0.2s ease-in-out; }
.fade-enter-from, .fade-leave-to { opacity: 0; }
</style>
