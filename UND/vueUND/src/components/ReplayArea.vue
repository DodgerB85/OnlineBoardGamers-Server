<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from "vue"
import { useI18n } from "vue-i18n"
import * as replay from "../js/UNDreplay.js"
import * as rf from "../js/UNDreference.js"
import * as view from "../js/UNDview.js"
import { useModelStore } from "../stores/UNDstore.js"
import { usePersonalStore } from "../stores/UNDpersonal.js"

const { t } = useI18n()
const store = useModelStore()
const personal = usePersonalStore()
const copyMessage = ref("")

const total = computed(() => Math.max(0, (store.replayFrames?.length ?? 1) - 1))
const myLastFrame = computed(() => replay.previousOwnTurnIndex())

function stepTo(index) {
	replay.goToReplayStep(index)
}
function stepBy(amount) {
	if (amount === -99) stepTo(0)
	else if (amount === 99) stepTo(total.value)
	else if (amount === -9) stepTo(store.replayIndex - 5)
	else if (amount === 9) stepTo(store.replayIndex + 5)
	else stepTo(store.replayIndex + amount)
}
function backToMyLastMove() {
	const frame = myLastFrame.value
	if (frame !== null && frame !== undefined) stepTo(frame)
}
function replayKey(event) {
	if (store.inspectedCard || !store.viewSettings.showReplay || event.ctrlKey || event.metaKey || event.altKey) return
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
function copyToClipboard() {
	const url = `${window.location.origin}/UND/${personal.gameID}/replay/${store.replayIndex + 1}/`
	try {
		navigator.clipboard?.writeText(url)
	} catch {
		/* ignore clipboard refusal; message still names the URL */
	}
	copyMessage.value = t("app.copiedToClipboard", { url })
	nextTick(() => {
		const button = document.getElementById("copyURLbutton")
		const popup = document.getElementById("replayPopup")
		if (!button || !popup) return
		const rect = button.getBoundingClientRect()
		popup.style.left = `${Math.max(10, rect.left)}px`
		popup.style.top = `${rect.bottom + 8}px`
		popup.style.opacity = "1"
		clearTimeout(popup.fadeTimeout)
		popup.fadeTimeout = setTimeout(() => {
			popup.style.opacity = "0"
		}, 2500)
	})
}
onMounted(() => window.addEventListener("keydown", replayKey))
onBeforeUnmount(() => window.removeEventListener("keydown", replayKey))
</script>

<template>
	<div v-if="store.viewSettings.showReplay" id="replayArea" :aria-label="t('topMenu.replay')">
		<b>{{ t("topMenu.replay") }}</b>
		<button v-if="personal.pov >= 0" type="button" class="actionsLineButton" :disabled="myLastFrame === null" @click="backToMyLastMove">{{ t("app.backToMyLastTurn") }}</button>
		<button type="button" class="actionsLineButton" :disabled="store.replayIndex <= 0" @click="stepBy(-99)">|&lt;</button>
		<button type="button" class="actionsLineButton" :disabled="store.replayIndex <= 0" @click="stepBy(-9)">&lt;&lt;</button>
		<button type="button" class="actionsLineButton" :disabled="store.replayIndex <= 0" @click="stepBy(-1)">&lt;</button>
		<input type="range" min="0" :max="total" :value="store.replayIndex" :aria-label="t('app.replayStep')" @input="stepTo($event.target.value)" />
		<span class="replayStepSpan">{{ t("app.frame", { current: store.replayIndex + 1, total: store.replayFrames.length || 1 }) }}</span>
		<button type="button" class="actionsLineButton" :disabled="store.replayIndex >= total" @click="stepBy(1)">&gt;</button>
		<button type="button" class="actionsLineButton" :disabled="store.replayIndex >= total" @click="stepBy(9)">&gt;&gt;</button>
		<button type="button" class="actionsLineButton" :disabled="store.replayIndex >= total" @click="stepBy(99)">&gt;|</button>
		<button type="button" class="actionsLineButton" @click="store.viewSettings.showHistory = !store.viewSettings.showHistory">{{ t("topMenu.history") }}</button>
		<button id="copyURLbutton" type="button" class="actionsLineButton" @click="copyToClipboard">{{ t("app.copyUrl") }}</button>
		<button type="button" class="actionsLineButton" @click="replay.exitReplay()">{{ t("app.exitReplay") }}</button>
		<div id="replayPopup" class="popup">{{ copyMessage }}</div>
	</div>
</template>

<style scoped>
#replayArea {
	position: sticky;
	top: 0;
	z-index: 9998;
	display: flex;
	flex-wrap: wrap;
	justify-content: center;
	align-items: center;
	gap: 8px;
	background: #d4eafd;
	border: 1px solid black;
	padding: 8px;
	margin: 10px 12px 0;
	text-align: center;
	font-size: 16px;
	max-width: calc(100vw - 24px);
	box-sizing: border-box;
}
#replayArea input[type="range"] { width: min(280px, 32vw); }
.replayStepSpan { min-width: 112px; font-weight: bold; }
.popup { position: fixed; z-index: 10000; background: #f7f7f7; border: 1px solid #666; padding: 8px; border-radius: 4px; box-shadow: 0 2px 4px rgba(0, 0, 0, 0.2); opacity: 0; transition: opacity 0.3s; pointer-events: none; max-width: 420px; font-size: 13px; }
</style>
