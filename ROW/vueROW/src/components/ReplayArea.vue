<script setup>
/** Client-side replay bar: step through recorded frames, copy a point, then exit. */
import { computed, nextTick, onMounted, onBeforeUnmount, ref } from "vue"
import { useI18n } from "vue-i18n"
import * as replay from "../js/ROWreplay"
import * as rf from "../js/ROWreference"
import * as model from "../js/ROWmodel"
import * as view from "../js/ROWview"
import { expandAction, expandHistoryAction } from "../js/ROWfuncs"
import HistoryTokens from "./HistoryTokens.vue"
import { useModelStore } from "../stores/ROWstore.js"
import { usePersonalStore } from "../stores/ROWpersonal.js"

const { t } = useI18n()
const store = useModelStore()
const personal = usePersonalStore()

const copyMessage = ref("")
const myPlayerName = computed(() => globalThis.window?.initData?.playerNames?.[personal.pov] || personal.name)
const myLastFrame = computed(() => {
	if (!store.replayHistoryOnly) return replay.previousOwnTurnIndex(store.replayFrames, myPlayerName.value, store.replayIndex)
	for (let index = store.replayIndex - 1; index >= 0; index--) {
		if (store.history[index]?.[1] === personal.pov) return index
	}
	return null
})
const total = computed(() => Math.max(0, store.replayFrames.length - 1))
const currentHistoryEntry = computed(() => {
	const index = replay.currentFrameHistoryIndex()
	return index >= 0 ? store.history[index] : null
})
const currentActionItem = computed(() => {
	const entry = currentHistoryEntry.value
	if (!entry) return null
	const [event, playerIndex, , publicParams] = entry
	const playerName = model.playerNameByIndex(playerIndex)
	const playerLabel = playerIndex === -1 ? t("row.history.admin") : view.historyName(playerName) || t("row.history.unknownPlayer")
	const player = (store.state?.players ?? []).find((p) => p.name === playerName)
	const colour = player ? view.displayColour(player) : "red"
	const playerStyle = { backgroundColor: colour, color: colour === "yellow" || colour === "white" ? "black" : "white" }
	const eventName = rf.historyEventName(event)
	const actionType = rf.actionTypeByCode(event)
	const params = publicParams ?? []
	if (event === rf.HIST_ADMIN_EDIT) return { playerLabel, playerStyle, text: view.describeAdminChanges(params) }
	const action = actionType ? expandHistoryAction(event, params[0]) : null
	if (!action) return { playerLabel, playerStyle, text: view.humanizeAction(eventName) }
	const followups = params.slice(1).map((payload) => payload && expandAction(payload)).filter(Boolean)
	const tokens = [...view.historyActionTokens(action, colour), ...followups.flatMap((followup) => view.historyActionTokens(followup, colour)), ...view.historyDeltaTokens(entry[4], { dollars: !view.historyShowsIncome(action) })]
	return { playerLabel, playerStyle, tokens, text: tokens.length ? "" : view.humanizeAction(eventName) }
})

onMounted(() => window.addEventListener("keydown", replayKey))
onBeforeUnmount(() => window.removeEventListener("keydown", replayKey))

function replayKey(event) {
	if (!store.viewSettings.showReplay || store.viewSettings.generatingReplay || event.ctrlKey || event.metaKey || event.altKey) return
	const target = event.target
	if (target instanceof HTMLElement && (target.closest("input, textarea, select, [contenteditable='true']") || target.isContentEditable)) return
	if (event.key === "ArrowLeft") {
		event.preventDefault()
		stepBy(-1)
	} else if (event.key === "ArrowRight") {
		event.preventDefault()
		stepBy(1)
	}
}

function stepBy(amount) {
	if (amount === -99) replay.goToReplayStep(0)
	else if (amount === 99) replay.goToReplayStep(total.value)
	else if (amount === -9) replay.goToReplayStep(store.replayIndex - 5)
	else if (amount === 9) replay.goToReplayStep(store.replayIndex + 5)
	else replay.goToReplayStep(store.replayIndex + amount)
}

function backToMyLastMove() {
	if (myLastFrame.value !== null) replay.goToReplayStep(myLastFrame.value)
}

function copyToClipboard() {
	const textToCopy = `${window.location.origin}/ROW/${personal.gameID}/replay/${store.replayIndex + 1}/`
	const textarea = document.createElement("textarea")
	textarea.value = textToCopy
	document.body.appendChild(textarea)
	textarea.select()
	document.execCommand("copy")
	document.body.removeChild(textarea)

	copyMessage.value = t("app.copiedToClipboard", { url: textToCopy })

	nextTick(() => {
		const button = document.getElementById("copyURLbutton")
		const popup = document.getElementById("popup")
		clearTimeout(popup.fadeTimeout)
		popup.style.opacity = "1"
		popup.style.display = "block"

		const buttonRect = button.getBoundingClientRect()
		const popupRect = popup.getBoundingClientRect()
		const below = buttonRect.bottom + 10
		const offsetTop = below + popupRect.height <= window.innerHeight ? below : buttonRect.top - popupRect.height - 10
		const offsetLeft = Math.max(10, Math.min(window.innerWidth - popupRect.width - 10, buttonRect.left + (buttonRect.width - popupRect.width) / 2))

		popup.style.top = offsetTop + "px"
		popup.style.left = offsetLeft + "px"

		popup.fadeTimeout = setTimeout(() => {
			popup.style.opacity = "0"
			setTimeout(() => {
				popup.style.display = "none"
			}, 300)
		}, 2000)
	})
}
</script>

<template>
	<div v-if="store.viewSettings.generatingReplay" class="progress-bar" id="progressBarID" role="progressbar" :aria-valuenow="store.viewSettings.replayProgress">
		<div id="pBarEl" :style="{ width: store.viewSettings.replayProgress + '%' }"></div>
		<span id="pBarTextEl">{{ store.viewSettings.replayProgress }}%</span>
	</div>
	<div v-if="store.viewSettings.showReplay && !store.viewSettings.generatingReplay" id="replayArea" :class="{ replayAtBottom: store.viewSettings.replayAtBottom }" :aria-label="t('topMenu.replay')">
		<b>{{ t("topMenu.replay") }}</b>
		<span v-if="store.replayHistoryOnly">{{ t("row.historyReplayCurrentBoard") }}</span>
		<button v-if="personal.pov >= 0" class="actionsLineButton" :disabled="myLastFrame === null" @click="backToMyLastMove">{{ t("app.backToMyLastTurn") }}</button>
		<button class="actionsLineButton" :disabled="store.replayIndex <= 0" @click="stepBy(-99)">|&lt;</button>
		<button class="actionsLineButton" :disabled="store.replayIndex <= 0" @click="stepBy(-9)">&lt;&lt;</button>
		<button class="actionsLineButton" :disabled="store.replayIndex <= 0" @click="stepBy(-1)">&lt;</button>
		<input type="range" min="0" :max="total" :value="store.replayIndex" :aria-label="t('app.replayStep')" @input="replay.goToReplayStep($event.target.value)" />
		<span class="replayStepSpan">{{ t("app.frame", { current: store.replayIndex + 1, total: store.replayFrames.length }) }}</span>
		<button class="actionsLineButton" :disabled="store.replayIndex >= total" @click="stepBy(1)">&gt;</button>
		<button class="actionsLineButton" :disabled="store.replayIndex >= total" @click="stepBy(9)">&gt;&gt;</button>
		<button class="actionsLineButton" :disabled="store.replayIndex >= total" @click="stepBy(99)">&gt;|</button>
		<button class="actionsLineButton" @click="store.viewSettings.showHistory = !store.viewSettings.showHistory">{{ t("topMenu.history") }}</button>
		<button class="actionsLineButton" :aria-label="t('app.moveUi')" :title="t('app.moveUi')" @click="store.viewSettings.replayAtBottom = !store.viewSettings.replayAtBottom">{{ store.viewSettings.replayAtBottom ? "▲" : "▼" }}</button>
		<button v-if="!store.replayHistoryOnly" id="copyURLbutton" class="actionsLineButton" @click="copyToClipboard">{{ t("app.copyUrl") }}</button>
		<button class="actionsLineButton" @click="replay.exitReplay()">{{ t("app.exitReplay") }}</button>
		<div id="popup" class="popup">{{ copyMessage }}</div>
		<div v-if="currentActionItem" class="replayActionLine">
			<div class="replaySummary">
				<span class="historyPlayer" :style="currentActionItem.playerStyle">{{ currentActionItem.playerLabel }}</span>
				<span class="replayActionText"><HistoryTokens v-if="currentActionItem.tokens" :tokens="currentActionItem.tokens" />{{ currentActionItem.text }}</span>
			</div>
		</div>
	</div>
</template>

<style scoped>
.progress-bar { border-radius: 5px; width: 80%; margin: auto; background-color: #999; height: 30px; position: relative; }
.progress-bar div { border-radius: 5px; background-color: #1f1f85; height: 30px; width: 0%; }
.progress-bar span { position: absolute; top: 0; left: 0; display: block; width: 100%; text-align: center; color: #fff; margin-top: 5px; font-family: Verdana; }
#replayArea { position: sticky; top: 0; z-index: 9998; display: flex; flex-wrap: wrap; justify-content: center; align-items: center; gap: 8px; background: #d4eafd; border: 1px solid black; padding: 8px; margin: 10px 12px 0; text-align: center; font-size: 16px; font-weight: 400; max-width: calc(100vw - 24px); box-sizing: border-box; }
#replayArea.replayAtBottom { top: auto; bottom: 0; }
#replayArea input[type="range"] { width: min(300px, 35vw); }
.replayStepSpan { min-width: 120px; font-weight: bold; }
.replayActionLine { flex: 1 1 100%; width: 100%; max-width: 100%; display: flex; justify-content: center; min-width: 0; margin: 0; box-sizing: border-box; }
.replaySummary { display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 4px 6px; width: fit-content; max-width: 100%; min-width: 0; padding: 2px 10px; border: 1px solid #9cc3dd; border-radius: 3px; background: #edf6fd; font-size: 14px; line-height: 22px; white-space: normal; overflow-wrap: anywhere; text-align: center; box-sizing: border-box; }
.historyPlayer { flex: 0 0 auto; max-width: 130px; overflow: hidden; text-overflow: ellipsis; padding: 0 6px; border: 1px solid #222; border-radius: 3px; font-size: 13px; font-weight: bold; line-height: 20px; white-space: nowrap; }
.replayActionText { min-width: 0; max-width: 100%; white-space: normal; overflow-wrap: anywhere; text-align: center; }
.actionsLineButton { margin: 0; border: 2px solid green; border-radius: 5px; font-weight: bolder; padding: 4px 8px; cursor: pointer; }
.actionsLineButton:hover:enabled { background-color: lightgrey; }
.actionsLineButton:disabled { background-color: darkgray; cursor: default; }
.popup { position: fixed; z-index: 10000; background-color: #f7f7f7; padding: 10px; border-radius: 4px; box-shadow: 0 2px 4px rgba(0, 0, 0, 0.2); opacity: 0; transition: opacity 0.3s; }
</style>
