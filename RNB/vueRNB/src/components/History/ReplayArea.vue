<script setup>
import { computed, nextTick, ref } from "vue"
import * as replay from "./RNBreplay"
import * as IO from "../../backend/RNB_IO"
import HistoryEntry from "./HistoryEntry.vue"
import { useModelStore } from "../../stores/RNBstore.js"
import { usePersonalStore } from "../../stores/RNBpersonal.js"
import i18n from "../../i18n"

const store = useModelStore()
const personal = usePersonalStore()
const t = i18n.global.t

const spinoffSuccessText = ref("")
const spinoffErrorText = ref("")
const copyMessage = ref("")
const total = computed(() => Math.max(0, store.replayData.length - 1))
const myLastFrame = computed(() => replay.previousOwnReplayIndex())

function performStep(amount) {
	store.clearMessages()
	spinoffSuccessText.value = ""
	spinoffErrorText.value = ""
	replay.performStep(amount)
}

function backToMyLastMove() {
	if (myLastFrame.value === null) return
	store.clearHistoryHelpers()
	store.clearMessages()
	replay.goToReplayStep(myLastFrame.value)
}

function setReplayStep(event) {
	const index = Number(event.target.value)
	if (index === store.replayStep.index) return
	store.clearHistoryHelpers()
	store.clearMessages()
	replay.goToReplayStep(index)
}

async function localCopyGameToPracticeGame2() {
	spinoffSuccessText.value = ""
	spinoffErrorText.value = ""
	const result = await IO.copyGameToNewPracticeGame()
	if (result?.newID) {
		const url = `${window.location.origin}/RNB/${result.newID}/show/`
		spinoffSuccessText.value = `${t("replay.gameCreated")} <a href="${url}" target="_blank" rel="noopener">${url}</a>`
	} else {
		spinoffErrorText.value = t("replay.copyGameError")
	}
}

function copyToClipboard() {
	const textToCopy = `${window.location.origin}/RNB/${personal.gameID}/replay/${store.replayStep.index + 1}/`
	const textarea = document.createElement("textarea")
	textarea.value = textToCopy
	document.body.appendChild(textarea)
	textarea.select()
	document.execCommand("copy")
	document.body.removeChild(textarea)

	copyMessage.value = t("replay.copiedToClipboard", { url: textToCopy })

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
	<div v-if="store.viewSettings.showReplay && !store.viewSettings.generatingReplay" id="replayArea" :class="{ replayAtBottom: store.viewSettings.replayAtBottom }" :aria-label="$t('topMenu.replay')">
		<b>{{ $t("topMenu.replay") }}</b>
		<button v-if="personal.pov >= 0" class="actionsLineButton" :disabled="myLastFrame === null" @click="backToMyLastMove">{{ $t("replay.backToMyLastMove") }}</button>
		<button class="actionsLineButton" :disabled="store.replayStep.computedHistoryIndex === 0" @click="performStep(-99)">|&lt;</button>
		<button class="actionsLineButton" :disabled="store.replayStep.computedHistoryIndex === 0" @click="performStep(-9)">&lt;&lt;</button>
		<button class="actionsLineButton" :disabled="store.replayStep.computedHistoryIndex === 0" @click="performStep(-1)">&lt;</button>
		<input type="range" min="0" :max="total" :value="store.replayStep.index" :aria-label="$t('replay.stepAria')" @input="setReplayStep" />
		<span class="replayStepSpan">
			{{ store.replayStep.computedHistoryIndex + 1 }} / {{ store.computedHistory.length }}
			<template v-if="store.replayStep.subStep !== -1">{{ $t("replay.step", { current: store.replayStep.subStep + 1, total: store.replayStep.maxStep + 1 }) }}</template>
		</span>
		<button class="actionsLineButton" :disabled="store.replayStep.computedHistoryIndex === store.computedHistory.length - 1 && (store.replayStep.subStep === -1 || store.replayStep.subStep === store.replayStep.maxStep)" @click="performStep(1)">&gt;</button>
		<button class="actionsLineButton" :disabled="store.replayStep.computedHistoryIndex === store.computedHistory.length - 1 && (store.replayStep.subStep === -1 || store.replayStep.subStep === store.replayStep.maxStep)" @click="performStep(9)">&gt;&gt;</button>
		<button class="actionsLineButton" :disabled="store.replayStep.computedHistoryIndex === store.computedHistory.length - 1 && (store.replayStep.subStep === -1 || store.replayStep.subStep === store.replayStep.maxStep)" @click="performStep(99)">&gt;|</button>
		<button class="actionsLineButton" @click="store.viewSettings.showHistory = !store.viewSettings.showHistory">{{ $t("topMenu.history") }}</button>
		<template v-if="personal.name != undefined">
			<button class="actionsLineButton" @click="localCopyGameToPracticeGame2()">
				{{ $t("replay.copyGame") }}<br />{{ $t("replay.toNewGame") }}
			</button>
		</template>
		<button class="actionsLineButton" :aria-label="$t('replay.moveUi')" :title="$t('replay.moveUi')" @click="store.viewSettings.replayAtBottom = !store.viewSettings.replayAtBottom">{{ store.viewSettings.replayAtBottom ? "▲" : "▼" }}</button>
		<button id="copyURLbutton" class="actionsLineButton" @click="copyToClipboard">{{ $t("replay.copyUrl") }}</button>
		<button class="actionsLineButton" @click="replay.exitReplay()">{{ $t("replay.exitReplay") }}</button>
		<div id="popup" class="popup">{{ copyMessage }}</div>
		<div v-if="spinoffSuccessText !== ''" class="spinoffSuccessText" v-html="spinoffSuccessText"></div>
		<div v-if="spinoffErrorText !== ''" class="spinoffErrorText">{{ spinoffErrorText }}</div>
		<div v-if="store.computedHistory[store.replayStep.computedHistoryIndex]" class="replayActionLine">
			<div class="replaySummary">
			<HistoryEntry :entry="store.computedHistory[store.replayStep.computedHistoryIndex]" :entry_-i-d="-1" :singleStackEntryID="store.replayStep.subStep" />
			</div>
		</div>
	</div>
</template>

<style scoped>
.progress-bar { border-radius: 5px; width: 80%; margin: auto; background-color: #999; height: 30px; position: relative; }
.progress-bar div { border-radius: 5px; background-color: #1f1f85; height: 30px; width: 0%; }
.progress-bar span { position: absolute; top: 0; left: 0; display: block; width: 100%; text-align: center; color: #fff; margin-top: 5px; font-family: Verdana; }
.spinoffSuccessText, .spinoffErrorText { flex-basis: 100%; margin: 10px; padding: 10px; font-weight: bold; }
.spinoffSuccessText { color: darkgreen; background-color: lightblue; }
.spinoffErrorText { color: darkred; background-color: lightblue; }
.popup { position: fixed; z-index: 10000; background-color: #f7f7f7; padding: 10px; border-radius: 4px; box-shadow: 0 2px 4px rgba(0, 0, 0, 0.2); opacity: 0; transition: opacity 0.3s; }
#replayArea { position: sticky; top: 0; z-index: 9998; display: flex; flex-wrap: wrap; justify-content: center; align-items: center; gap: 8px; background: #d4eafd; border: 1px solid black; padding: 8px; margin: 10px 12px 0; text-align: center; font-size: 16px; font-weight: 400; max-width: calc(100vw - 24px); box-sizing: border-box; }
#replayArea.replayAtBottom { top: auto; bottom: 0; }
#replayArea input[type="range"] { width: min(300px, 35vw); }
.replayStepSpan { min-width: 140px; font-weight: bold; }
.replayActionLine { flex: 1 1 100%; width: 100%; max-width: 100%; display: flex; justify-content: center; min-width: 0; margin: 0; box-sizing: border-box; }
.replaySummary { display: block; width: fit-content; max-width: 100%; min-width: 0; padding: 2px 10px; border: 1px solid #9cc3dd; border-radius: 3px; background: #edf6fd; font-size: 14px; line-height: 22px; white-space: normal; overflow-wrap: anywhere; text-align: center; box-sizing: border-box; }
.replaySummary :deep(.log), .replaySummary :deep(.historyEntry), .replaySummary :deep(.historyGroup) { display: inline !important; margin: 0 !important; padding: 0 !important; border: 0 !important; background: transparent !important; background-image: none !important; font-size: inherit !important; line-height: inherit !important; white-space: normal !important; text-align: center; }
.replaySummary :deep(.log *), .replaySummary :deep(.historyEntry *), .replaySummary :deep(.historyGroup *) { display: inline !important; vertical-align: middle !important; margin: 0 !important; font-size: inherit !important; line-height: inherit !important; white-space: normal !important; }
.replaySummary :deep(.log [class*="mainEntryPlayer"]), .replaySummary :deep(.historyEntry .playerName), .replaySummary :deep(.log .historyPlayerName) { display: inline-block !important; padding: 1px 6px !important; margin: 0 2px !important; border-radius: 3px; line-height: 1.3 !important; }
.replaySummary :deep(.log br), .replaySummary :deep(.log .header), .replaySummary :deep(.log .historyTimestamp), .replaySummary :deep(.log .phaseHeading), .replaySummary :deep(.log .administrationDetails), .replaySummary :deep(.log .waterReplayControls), .replaySummary :deep(.log .actionImages), .replaySummary :deep(.log .balanceDetails), .replaySummary :deep(.log .nationAwardNotice), .replaySummary :deep(.log details), .replaySummary :deep(.log .replayPosition), .replaySummary > :deep(br), .replaySummary > :deep(span:first-child), .replaySummary :deep(.entry3Div) { display: none !important; }
.replaySummary :deep(.log svg) { display: none !important; }
.replaySummary :deep(.log .new_turn), .replaySummary :deep(.log .rewind), .replaySummary :deep(.log .administrationHeading) { display: inline-block !important; padding: 1px 8px !important; font-size: inherit !important; line-height: 1.4 !important; }
.replaySummary :deep(.log img), .replaySummary :deep(.historyEntry img) { display: inline-block !important; height: 18px !important; width: auto !important; max-width: 28px !important; margin: 0 2px !important; vertical-align: -4px !important; border: 0 !important; }
.actionsLineButton { margin: 0; width: fit-content; border: 2px solid green; border-radius: 5px; font-weight: bolder; cursor: pointer; }
.actionsLineButton:hover:enabled { background-color: lightgrey; }
.actionsLineButton:disabled { background-color: darkgray; cursor: default; }
@media (max-width: 1050px) { .actionsLineButton, #replayArea input { min-height: 44px; box-sizing: border-box; } }
</style>
