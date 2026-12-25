<script setup>
import { computed, nextTick, ref } from "vue"
import { useI18n } from "vue-i18n"
import * as rf from "../js/INDreference"
import * as IO from "../backend/IND_IO"
import * as replay from "../js/INDreplay"
import HistoryEntry from "./HistoryEntry.vue"
import { useModelStore } from "../stores/INDstore.js"
import { usePersonalStore } from "../stores/INDpersonal.js"

const { t } = useI18n()
const store = useModelStore()
const personal = usePersonalStore()

const spinoffSuccessText = ref("")
const spinoffErrorText = ref("")
const copyMessage = ref("")
const total = computed(() => Math.max(0, store.replayData.length - 1))
const myLastStep = computed(() => {
	if (personal.pov < 0) return null
	for (let index = store.replayStep - 1; index >= 0; index--) {
		if (store.computedHistory[index]?.[1] === personal.pov) return index
	}
	return null
})

function performStep(amount) {
	store.clearMessages()
	spinoffSuccessText.value = ""
	spinoffErrorText.value = ""
	replay.performStep(amount)
}

function backToMyLastMove() {
	if (myLastStep.value === null) return
	store.clearMessages()
	replay.goToReplayStep(myLastStep.value)
}

async function localCopyGameToPracticeGame() {
	if (store.hiddenMoney && store.actualGameState.finishedGame !== rf.PHASE_GAME_OVER) {
		spinoffErrorText.value = t("replay.cannotCopyHidden")
		return
	}
	if (store.gameflow.phase === rf.PHASE_NEW_ERA && store.actualGameState.era === rf.ERA_A) {
		spinoffErrorText.value = t("replay.cannotCopyBeforeCities")
		return
	}
	let copyStep = 0
	if (store.replayStep === store.replayData.length - 1) {
		if (store.computedHistory[store.computedHistory.length - 1][0] === rf.HIST_GAME_END) {
			spinoffErrorText.value = t("replay.stepBackBeforeCopy")
			return
		}
		copyStep = store.replayStep + 1
	} else {
		copyStep = store.replayStep + 1
		const allowedSpinoffPoints = [rf.HIST_ADD_CITY, rf.HIST_TURN_ORDER_BID, rf.HIST_PASS_MERGER, rf.HIST_MERGER_WITHOUT_BIDDING, rf.HIST_MERGER_BIDDING, rf.HIST_ACQUIRE_COMPANY, rf.HIST_RND, rf.HIST_OPERATE_SHIPPING, rf.HIST_OPERATE_LAND, rf.HIST_SKIP_OPERATE_LAND, rf.HIST_OPERATE_LAND_PAID_EXPANSION_ONLY, rf.HIST_MANUAL_CITY_GROWTH, rf.HIST_MERGER_REMOVE_SIAP_FAJI_TERRS]
		while (copyStep > 0 && copyStep < store.computedHistory.length && !allowedSpinoffPoints.includes(store.computedHistory[copyStep][0])) copyStep--
	}

	const result = await IO.copyGameToNewPracticeGame(copyStep)
	if (result.response) spinoffSuccessText.value = t("replay.gameCreated") + ' <a href="/IND/' + String(result.newID) + '/show/" target="_blank"/>' + t("replay.here") + "</a>"
	else spinoffErrorText.value = t("replay.errorCreating")
}

function copyToClipboard() {
	const textToCopy = `${window.location.origin}/IND/${personal.gameID}/replay/${store.replayStep + 1}/`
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
	<div v-if="store.topMenuViews.generatingReplay" class="progress-bar" id="progressBarID" role="progressbar" :aria-valuenow="store.topMenuViews.replayProgress">
		<div id="pBarEl" :style="{ width: store.topMenuViews.replayProgress + '%' }"></div>
		<span id="pBarTextEl">{{ store.topMenuViews.replayProgress }}%</span>
	</div>
	<div v-if="store.topMenuViews.showReplay && !store.topMenuViews.generatingReplay" id="replayArea" :class="{ replayAtBottom: store.topMenuViews.replayAtBottom }" :aria-label="$t('topMenu.replay')">
		<b>{{ $t("topMenu.replay") }}</b>
		<button v-if="personal.pov >= 0" class="actionsLineButton" :disabled="myLastStep === null" @click="backToMyLastMove">{{ $t("replay.backToMyLastMove") }}</button>
		<button class="actionsLineButton" :disabled="store.replayStep <= 0" @click="performStep(-99)">|&lt;</button>
		<button class="actionsLineButton" :disabled="store.replayStep <= 0" @click="performStep(-9)">&lt;&lt;</button>
		<button class="actionsLineButton" :disabled="store.replayStep <= 0" @click="performStep(-1)">&lt;</button>
		<input type="range" min="0" :max="total" :value="store.replayStep" :aria-label="$t('replay.jumpToStep', { step: store.replayStep + 1, total: total + 1 })" @input="replay.goToReplayStep(parseInt($event.target.value))" />
		<span class="replayStepSpan">{{ store.replayStep + 1 }} / {{ total + 1 }}</span>
		<button class="actionsLineButton" :disabled="store.replayStep >= total" @click="performStep(1)">&gt;</button>
		<button class="actionsLineButton" :disabled="store.replayStep >= total" @click="performStep(9)">&gt;&gt;</button>
		<button class="actionsLineButton" :disabled="store.replayStep >= total" @click="performStep(99)">&gt;|</button>
		<button class="actionsLineButton" @click="store.topMenuViews.showHistory = !store.topMenuViews.showHistory">{{ $t("topMenu.history") }}</button>
		<button v-if="personal.name != undefined" class="actionsLineButton" @click="localCopyGameToPracticeGame()">
			{{ $t("replay.copyThisGame") }}<br />{{ $t("replay.toNewGameBeta") }}
		</button>
		<button class="actionsLineButton" :aria-label="$t('replay.moveUi')" :title="$t('replay.moveUi')" @click="store.topMenuViews.replayAtBottom = !store.topMenuViews.replayAtBottom">{{ store.topMenuViews.replayAtBottom ? "▲" : "▼" }}</button>
		<button id="copyURLbutton" class="actionsLineButton" @click="copyToClipboard">{{ $t("replay.copyUrl") }}</button>
		<button class="actionsLineButton" @click="replay.exitReplay()">{{ $t("replay.exitReplay") }}</button>
		<div id="popup" class="popup">{{ copyMessage }}</div>
		<div v-if="spinoffSuccessText !== ''" class="spinoffSuccessText" v-html="spinoffSuccessText"></div>
		<div v-if="spinoffErrorText !== ''" class="spinoffErrorText">{{ spinoffErrorText }}</div>
		<div v-if="!store.topMenuViews.generatingReplay && store.computedHistory[store.replayStep]" class="replayActionLine">
			<div class="replaySummary">
			<HistoryEntry :entry="store.computedHistory[store.replayStep]" :entry_-i-d="-1" />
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
.replayStepSpan { min-width: 100px; font-weight: bold; }
.replayActionLine { flex: 1 1 100%; width: 100%; max-width: 100%; display: flex; justify-content: center; min-width: 0; margin: 0; box-sizing: border-box; }
.replaySummary { display: block; width: fit-content; max-width: 100%; min-width: 0; padding: 2px 10px; border: 1px solid #9cc3dd; border-radius: 3px; background: #edf6fd; font-size: 14px; line-height: 22px; white-space: normal; overflow-wrap: anywhere; text-align: center; box-sizing: border-box; }
.replaySummary :deep(.log), .replaySummary :deep(.historyEntry), .replaySummary :deep(.historyGroup) { display: inline !important; margin: 0 !important; padding: 0 !important; border: 0 !important; background: transparent !important; background-image: none !important; font-size: inherit !important; line-height: inherit !important; white-space: normal !important; text-align: center; }
.replaySummary :deep(.log *), .replaySummary :deep(.historyEntry *), .replaySummary :deep(.historyGroup *) { display: inline !important; vertical-align: middle !important; margin: 0 !important; font-size: inherit !important; line-height: inherit !important; white-space: normal !important; }
.replaySummary :deep(.log [class*="mainEntryPlayer"]), .replaySummary :deep(.historyEntry .playerName), .replaySummary :deep(.log .historyPlayerName) { display: inline-block !important; padding: 1px 6px !important; margin: 0 2px !important; border-radius: 3px; line-height: 1.3 !important; }
.replaySummary :deep(.log br), .replaySummary :deep(.log .header), .replaySummary :deep(.log .historyTimestamp), .replaySummary :deep(.log .phaseHeading), .replaySummary :deep(.log .administrationDetails), .replaySummary :deep(.log .waterReplayControls), .replaySummary :deep(.log .actionImages), .replaySummary :deep(.log .balanceDetails), .replaySummary :deep(.log .nationAwardNotice), .replaySummary :deep(.log details), .replaySummary :deep(.log .replayPosition), .replaySummary > :deep(br), .replaySummary > :deep(span:first-child), .replaySummary :deep(.entry3Div) { display: none !important; }
.replaySummary :deep(.log svg), .replaySummary :deep(.log img) { display: none !important; }
.replaySummary :deep(.log .slotImgsDiv), .replaySummary :deep(.log .singleCompanyHolderDiv), .replaySummary :deep(.log .shipCompanyBackground), .replaySummary :deep(.log .shipCardImgSVG) { display: none !important; }
.replaySummary :deep(.log .playerScoreSummaryDiv) { border: 0 !important; margin: 0 2px !important; padding: 0 !important; }
.replaySummary :deep(.log .new_turn), .replaySummary :deep(.log .rewind), .replaySummary :deep(.log .administrationHeading) { display: inline-block !important; padding: 1px 8px !important; font-size: inherit !important; line-height: 1.4 !important; }
.replaySummary :deep(.log .mainEntryPlayer) { white-space: nowrap !important; }
.actionsLineButton { margin: 0; width: fit-content; border: 2px solid green; border-radius: 5px; font-weight: bolder; cursor: pointer; }
.actionsLineButton:hover:enabled { background-color: lightgrey; }
.actionsLineButton:disabled { background-color: darkgray; cursor: default; }
@media (max-width: 1050px) { .actionsLineButton, #replayArea input { min-height: 44px; box-sizing: border-box; } }
</style>
