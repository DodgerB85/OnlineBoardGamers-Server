<script setup>
import { computed, nextTick, onMounted, onBeforeUnmount, ref } from "vue"
import { useI18n } from "vue-i18n"
import * as replay from "../js/DDLreplay.js"
import * as IO from "../backend/DDL_IO.js"
import { useModelStore } from "../stores/DDLstore.js"
import { usePersonalStore } from "../stores/DDLpersonal.js"
import HistoryEntry from "./HistoryEntry.vue"

const { t } = useI18n()
const store = useModelStore()
const personal = usePersonalStore()

const copyMessage = ref("")
const spinoffSuccessUrl = ref("")
const spinoffSuccessText = ref("")
const spinoffErrorText = ref("")
const total = computed(() => Math.max(0, store.replayData.length - 1))
const myLastStep = computed(() => replay.previousOwnReplayIndex())
const atLivePosition = computed(() => store.history.length > 0 && store.replayStep >= store.history.length)
const actionEntry = computed(() => {
	const step = store.replayStep
	if (store.history[step]) return store.history[step]
	if (step >= store.history.length && store.history.length > 0) return store.history[store.history.length - 1]
	return null
})
const actionIndex = computed(() => (store.replayStep < store.history.length ? store.replayStep : store.history.length - 1))

onMounted(() => {
	if (store.replayData.length === 0) replay.buildReplayData()
	if (window.initData?.spoilerFree) {
		// The template passes the 1-based step from the URL; replay steps are
		// zero-based internally, so subtract once here.
		const requested = Math.floor(Number(window.initData.replayStep))
		replay.applyStep(Number.isFinite(requested) && requested > 0 ? requested - 1 : 0)
	} else {
		replay.applyStep(store.replayStep)
	}
	window.addEventListener("keydown", replayKey)
})
onBeforeUnmount(() => window.removeEventListener("keydown", replayKey))

function replayKey(event) {
	if (!store.viewSettings.showReplay || event.ctrlKey || event.metaKey || event.altKey) return
	const target = event.target
	if (target instanceof HTMLElement && (target.closest("input, textarea, select, [contenteditable='true']") || target.isContentEditable)) return
	if (event.key === "ArrowLeft") {
		event.preventDefault()
		step(-1)
	} else if (event.key === "ArrowRight") {
		event.preventDefault()
		step(1)
	}
}

function step(amount) {
	replay.performStep(amount)
}

function backToMyLastMove() {
	if (myLastStep.value !== null) replay.applyStep(myLastStep.value)
}

function setReplayStep(event) {
	replay.applyStep(Number(event.target.value))
}

function exitReplay() {
	replay.exitReplay()
}

async function copyGameToNewPracticeGame() {
	spinoffErrorText.value = ""
	spinoffSuccessText.value = ""
	spinoffSuccessUrl.value = ""
	const result = await IO.copyGameToNewPracticeGame()
	if (result?.newID) {
		spinoffSuccessUrl.value = `${window.location.origin}/DDL/${result.newID}/show/`
		spinoffSuccessText.value = t("replay.gameCreated")
	} else {
		spinoffErrorText.value = t("replay.copyGameError")
	}
}

async function writeClipboard(text) {
	if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
		try {
			await navigator.clipboard.writeText(text)
			return true
		} catch (error) {
			console.warn("Clipboard API copy failed, using fallback:", error)
		}
	}
	if (typeof document === "undefined") return false
	const textarea = document.createElement("textarea")
	textarea.value = text
	textarea.setAttribute("readonly", "")
	textarea.style.position = "fixed"
	textarea.style.opacity = "0"
	document.body.appendChild(textarea)
	textarea.select()
	let copied = false
	try {
		copied = typeof document.execCommand === "function" ? document.execCommand("copy") : false
	} catch (error) {
		console.error("Clipboard fallback copy failed:", error)
	} finally {
		document.body.removeChild(textarea)
	}
	return copied
}

async function copyToClipboard() {
	const textToCopy = `${window.location.origin}/DDL/${personal.gameID}/replay/${store.replayStep + 1}/`
	const copied = await writeClipboard(textToCopy)
	copyMessage.value = copied ? t("replay.copiedToClipboard", { url: textToCopy }) : textToCopy
	if (typeof document === "undefined") return

	nextTick(() => {
		const button = document.getElementById("copyURLbutton")
		const popup = document.getElementById("popup")
		if (!button || !popup) return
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
	<div id="replayArea" :class="{ replayAtBottom: store.viewSettings.replayAtBottom }" :aria-label="$t('replay.title')">
		<b>{{ $t("replay.title") }}</b>
		<button v-if="personal.pov >= 0" class="actionsLineButton" :disabled="myLastStep === null" @click="backToMyLastMove">{{ $t("replay.backToMyLastMove") }}</button>
		<button class="actionsLineButton" :disabled="store.replayStep <= 0" @click="step(-99)">|&lt;</button>
		<button class="actionsLineButton" :disabled="store.replayStep <= 0" @click="step(-9)">&lt;&lt;</button>
		<button class="actionsLineButton" :disabled="store.replayStep <= 0" @click="step(-1)">&lt;</button>
		<input type="range" min="0" :max="total" :value="store.replayStep" :aria-label="$t('replay.stepAria')" @input="setReplayStep" />
		<span class="replayStepSpan">{{ store.replayStep + 1 }} / {{ total + 1 }}</span>
		<button class="actionsLineButton" :disabled="store.replayStep >= total" @click="step(1)">&gt;</button>
		<button class="actionsLineButton" :disabled="store.replayStep >= total" @click="step(9)">&gt;&gt;</button>
		<button class="actionsLineButton" :disabled="store.replayStep >= total" @click="step(99)">&gt;|</button>
		<button class="actionsLineButton" @click="store.viewSettings.showHistory = !store.viewSettings.showHistory">{{ $t("history.title") }}</button>
		<button v-if="personal.pov >= 0" class="actionsLineButton" @click="copyGameToNewPracticeGame">{{ $t("replay.copyThisGame") }}<br />{{ $t("replay.toNewGame") }}</button>
		<button class="actionsLineButton" :aria-label="$t('replay.moveUi')" :title="$t('replay.moveUi')" @click="store.viewSettings.replayAtBottom = !store.viewSettings.replayAtBottom">{{ store.viewSettings.replayAtBottom ? "▲" : "▼" }}</button>
		<button id="copyURLbutton" class="actionsLineButton" @click="copyToClipboard">{{ $t("replay.copyUrl") }}</button>
		<button class="actionsLineButton" @click="exitReplay">{{ $t("replay.exit") }}</button>
		<div id="popup" class="popup">{{ copyMessage }}</div>
		<div v-if="spinoffSuccessUrl !== ''" class="spinoffSuccessText">{{ spinoffSuccessText }} <a :href="spinoffSuccessUrl" target="_blank" rel="noopener">{{ spinoffSuccessUrl }}</a></div>
		<div v-if="spinoffErrorText !== ''" class="spinoffErrorText">{{ spinoffErrorText }}</div>
		<div v-if="actionEntry" class="replayActionLine">
			<div class="replaySummary">
				<span v-if="atLivePosition" class="livePosition">{{ $t("replay.livePosition") }}</span>
				<HistoryEntry :entry="actionEntry" :index="actionIndex" />
			</div>
		</div>
	</div>
</template>

<style scoped>
#replayArea { position: sticky; top: 0; z-index: 9998; display: flex; flex-wrap: wrap; justify-content: center; align-items: center; gap: 8px; background: #d4eafd; border: 1px solid black; padding: 8px; margin: 10px 12px 0; text-align: center; font-size: 16px; font-weight: 400; max-width: calc(100vw - 24px); box-sizing: border-box; }
#replayArea.replayAtBottom { top: auto; bottom: 0; }
#replayArea input[type="range"] { width: min(300px, 35vw); }
.replayStepSpan { min-width: 100px; font-weight: bold; }
.replayActionLine { flex: 1 1 100%; width: 100%; max-width: 100%; display: flex; justify-content: center; min-width: 0; margin: 0; box-sizing: border-box; }
.replaySummary { display: block; width: fit-content; max-width: 100%; min-width: 0; padding: 2px 10px; border: 1px solid #9cc3dd; border-radius: 3px; background: #edf6fd; font-size: 14px; line-height: 22px; white-space: normal; overflow-wrap: anywhere; text-align: center; box-sizing: border-box; }
.livePosition { display: inline-block; margin-right: 6px; padding: 0 5px; border-radius: 3px; background: #177daf; color: #fff; font-weight: bold; font-size: 12px; vertical-align: middle; }
.replaySummary :deep(.historyEntry) { display: inline !important; margin: 0 !important; padding: 0 !important; border: 0 !important; background: none !important; font-size: inherit !important; line-height: inherit !important; cursor: default; }
.replaySummary :deep(.historyEntry *) { display: inline !important; margin: 0 4px 0 0 !important; font-size: inherit !important; line-height: inherit !important; }
.spinoffSuccessText, .spinoffErrorText { flex-basis: 100%; width: 100%; padding: 10px; font-weight: bold; }
.spinoffSuccessText { color: darkgreen; background-color: lightblue; }
.spinoffSuccessText a { color: #1c4f8b; }
.spinoffErrorText { color: darkred; background-color: lightblue; }
.popup { position: fixed; z-index: 10000; background-color: #f7f7f7; padding: 10px; border-radius: 4px; box-shadow: 0 2px 4px rgba(0, 0, 0, 0.2); opacity: 0; transition: opacity 0.3s; }
.actionsLineButton { margin: 0; width: fit-content; border: 2px solid green; border-radius: 5px; font-weight: bolder; padding: 4px 8px; cursor: pointer; }
.actionsLineButton:hover:enabled { background-color: lightgrey; }
.actionsLineButton:disabled { background-color: darkgray; cursor: default; }
@media (max-width: 1050px) { .actionsLineButton, #replayArea input { min-height: 44px; box-sizing: border-box; } }
@media (prefers-reduced-motion: reduce) { .popup { transition: none; } }
</style>
