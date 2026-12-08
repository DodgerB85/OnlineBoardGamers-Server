<script setup>
/** History panel: boxed action cards with player, time and details. */
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue"
import { useI18n } from "vue-i18n"
import * as model from "../js/ROWmodel"
import * as view from "../js/ROWview"
import * as rf from "../js/ROWreference"
import { expandHistoryAction } from "../js/ROWfuncs"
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
		const colour = player ? view.displayColour(player) : "#777"
		const eventName = rf.historyEventName(event)
		const action = rf.actionTypeByCode(event) ? expandHistoryAction(event, params?.[0]) : null
		return {
			playerLabel: playerIndex === -1 ? t("row.history.admin") : view.displayName(playerName),
			playerStyle: {
				backgroundColor: colour,
				color: colour === "yellow" || colour === "white" ? "black" : "white",
			},
			label: view.humanizeAction(eventName),
			detail: event === rf.HIST_ADMIN_EDIT
				? view.describeAdminChanges(params ?? [])
				: action && Object.keys(action).length > 1 ? model.actionParams(action).join(" · ") : "",
			timestamp: formatTimestamp(time),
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
			<div class="historyList">
				<div v-for="(h, i) in orderedRows" :key="i" class="historyEntry">
					<div class="historyMeta">
						<span class="historyPlayer" :style="h.playerStyle">{{ h.playerLabel }}</span>
						<span class="historyDate">{{ h.timestamp }}</span>
					</div>
					<div class="historyAction">{{ h.label }}</div>
					<div v-if="h.detail" class="historyDetail">{{ h.detail }}</div>
				</div>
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
	padding: 8px;
	text-align: center;
	outline: none;
}
#historyTab:focus-visible { outline: 2px solid #177daf; outline-offset: -2px; }
.historyHeader { display: flex; align-items: center; flex-wrap: wrap; gap: 4px; }
.historyHeader h3 { margin: 0 auto 0 0; font-size: 16px; }
.historyHeader .actionsLineButton { margin: 0; }
.historyList { display: flex; flex-direction: column; gap: 5px; margin-top: 8px; text-align: left; }
.historyEntry { border: 1px solid #333; border-radius: 3px; padding: 4px 6px; background: #d4eafd; }
.historyMeta { display: flex; align-items: center; gap: 6px; }
.historyPlayer { padding: 0 4px; border: 1px solid #333; border-radius: 3px; font-size: 12px; font-weight: bold; }
.historyDate { margin-left: auto; font-size: 0.72em; font-style: italic; color: #333; }
.historyAction { margin-top: 2px; font-size: 13px; font-weight: bold; }
.historyDetail { margin-top: 2px; font-size: 12px; color: #444; white-space: pre-wrap; }
.empty { color: #666; padding: 6px; text-align: center; }
.fade-enter-active, .fade-leave-active { transition: opacity 0.2s ease-in-out; }
.fade-enter-from, .fade-leave-to { opacity: 0; }
</style>
