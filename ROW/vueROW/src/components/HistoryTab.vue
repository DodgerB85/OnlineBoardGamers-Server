<script setup>
/** History panel: compact visual rows, one per action, with the full text on hover. */
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue"
import { useI18n } from "vue-i18n"
import * as model from "../js/ROWmodel"
import * as view from "../js/ROWview"
import * as rf from "../js/ROWreference"
import { expandAction, expandHistoryAction } from "../js/ROWfuncs"
import { formatTimestamp } from "../js/ROWchat"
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
	return store.history.map((entry, index) => {
		const [event, playerIndex, delta, publicParams] = entry
		time += Number(delta) || 0
		const playerName = model.playerNameByIndex(playerIndex)
		const hidden = playerName ? store.hiddenHistory?.[playerName]?.find(([i]) => i === index) : null
		const params = hidden ? hidden[1] : publicParams
		const player = (store.state?.players ?? []).find((p) => p.name === playerName)
		const colour = player ? view.displayColour(player) : "red"
		const playerLabel = playerIndex === -1 ? t("row.history.admin") : view.displayName(playerName) || "?"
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
		const detail = event === rf.HIST_ADMIN_EDIT ? view.describeAdminChanges(params ?? []) : ""
		return {
			isTurnBreak: event === rf.HIST_END_TURN,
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
		}
	})
})
// Stored oldest first; show newest first by default like the sibling history tabs.
const orderedRows = computed(() => (oldestFirst.value ? rows.value : [...rows.value].reverse()))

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
				<button type="button" class="actionsLineButton" @click="oldestFirst = !oldestFirst">
					{{ oldestFirst ? t("row.history.newestFirst") : t("row.history.oldestFirst") }}
				</button>
				<button type="button" class="actionsLineButton" @click="close">{{ t("panels.close") }}</button>
			</div>
			<div class="historyList" role="list">
				<template v-for="(h, i) in orderedRows" :key="i">
					<div v-if="h.isTurnBreak" class="historyTurn" role="listitem" :aria-label="h.aria" :title="h.title">
						<span class="historyPlayer" :style="h.playerStyle">{{ h.playerLabel }}</span>
						<span class="historyTurnLabel">{{ h.label }}</span>
						<span class="historyTime" :title="h.timestamp">{{ h.shortTime }}</span>
					</div>
					<div v-else class="historyEntry" role="listitem" :aria-label="h.aria" :title="h.title">
						<span class="historyPlayer" :style="h.playerStyle">{{ h.playerLabel }}</span>
						<span class="historyParts">
							<template v-for="(part, j) in h.tokens" :key="j">
								<img v-if="part.img" :class="part.cls" :src="part.img" alt="" />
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
	width: min(450px, calc(100vw - 4px));
	max-height: calc(100vh - 60px);
	overflow-y: auto;
	box-sizing: border-box;
	margin: 0;
	background: #d4eafd;
	border: 2px solid black;
	padding: 6px;
	text-align: center;
	outline: none;
}
#historyTab:focus-visible { outline: 2px solid #177daf; outline-offset: -2px; }
.historyHeader { display: flex; align-items: center; flex-wrap: wrap; gap: 4px; }
.historyHeader h3 { margin: 0 auto 0 0; font-size: 15px; }
.historyHeader .actionsLineButton { min-height: 26px; padding: 2px 6px; font-size: 12px; margin: 0; }
.historyList { display: flex; flex-direction: column; gap: 3px; margin-top: 6px; text-align: left; }
.historyEntry {
	display: flex;
	align-items: center;
	gap: 4px;
	min-height: 24px;
	padding: 1px 4px;
	border: 1px solid #4d6f8b;
	border-radius: 3px;
	background: #eaf5ff;
}
.historyTurn {
	display: flex;
	align-items: center;
	gap: 4px;
	min-height: 20px;
	padding: 1px 4px;
	border-radius: 3px;
	background: #202020;
	color: #fff;
}
.historyTurn .historyPlayer { border-color: #fff; }
.historyTurnLabel { flex: 1; text-align: center; font-size: 11px; font-weight: bold; }
.historyTurn .historyTime { color: #cfcfcf; }
.historyPlayer {
	max-width: 92px;
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
	padding: 0 4px;
	border: 1px solid #222;
	border-radius: 3px;
	font-size: 10px;
	font-weight: bold;
	line-height: 15px;
}
.historyParts { display: flex; align-items: center; flex-wrap: wrap; gap: 2px; flex: 1; min-width: 0; }
.historyTime { margin-left: auto; font-size: 9px; color: #555; white-space: nowrap; }
.historyImg { height: 18px; width: auto; max-width: 30px; object-fit: contain; vertical-align: middle; }
.historyCardImg { height: 26px; width: auto; border: 1px solid #555; border-radius: 2px; object-fit: contain; vertical-align: middle; }
.historyTileImg { height: 22px; width: auto; border-radius: 2px; object-fit: contain; vertical-align: middle; }
.historyWorkerImg { height: 22px; width: auto; border-radius: 2px; object-fit: contain; vertical-align: middle; }
.historyText { font-size: 11px; line-height: 1; }
.historyCount { font-size: 12px; font-weight: bold; }
.historyArrow { font-size: 13px; font-weight: bold; color: #333; }
.historyCross { font-size: 12px; font-weight: bold; color: #a31515; }
.historyBranchlet { font-size: 15px; line-height: 1; color: #2e7d32; }
.historyActionLabel { font-size: 11px; font-weight: bold; }
.historyLoc {
	padding: 0 3px;
	border: 1px solid #5b7f9c;
	border-radius: 3px;
	background: #fff;
	font-size: 10px;
	font-weight: bold;
	line-height: 15px;
	white-space: nowrap;
}
.empty { color: #666; padding: 6px; text-align: center; }
.fade-enter-active, .fade-leave-active { transition: opacity 0.2s ease-in-out; }
.fade-enter-from, .fade-leave-to { opacity: 0; }
</style>
