<script setup>
import { onUnmounted, watch } from "vue"
import { useI18n } from "vue-i18n"
import { useModelStore } from "../stores/DDLstore.js"

defineProps({ top: { type: String, default: "96px" } })
const { t } = useI18n()
const store = useModelStore()
let successTimer = null
let errorTimer = null
let successSnapshot = ""
let errorSnapshot = ""

function stateSignature() {
	return [store.history.length, store.gameflow.turn, store.gameflow.phase, store.gameflow.turnType || ""].join("|")
}

function clearSuccess() {
	store.gameMessages.successText = ""
	successSnapshot = ""
}

function clearError() {
	store.gameMessages.errorText = ""
	errorSnapshot = ""
}

watch(
	() => store.gameMessages.successText,
	(text) => {
		clearTimeout(successTimer)
		successSnapshot = text ? stateSignature() : ""
		if (text) successTimer = setTimeout(clearSuccess, 3000)
	},
	{ immediate: true },
)

watch(
	() => store.gameMessages.errorText,
	(text) => {
		clearTimeout(errorTimer)
		errorSnapshot = text ? stateSignature() : ""
		if (text) errorTimer = setTimeout(clearError, 10000)
	},
	{ immediate: true },
)

// An action that does not set a new message (for example Redo) replaces the
// board state; clear the previous action's toast instead of leaving it stale.
// Success/error watchers are pre-flush and run first, updating the snapshot for
// messages set in the same change; this post-flush watcher sees only leftovers.
watch(
	() => [store.history.length, store.gameflow.turn, store.gameflow.phase, store.gameflow.turnType],
	() => {
		const signature = stateSignature()
		if (store.gameMessages.successText && successSnapshot && successSnapshot !== signature) clearSuccess()
		if (store.gameMessages.errorText && errorSnapshot && errorSnapshot !== signature) clearError()
	},
	{ flush: "post" },
)

onUnmounted(() => {
	clearTimeout(successTimer)
	clearTimeout(errorTimer)
})
</script>

<template>
	<div class="gameMessageArea" :style="{ top }" aria-live="polite">
		<div v-if="store.gameMessages.errorText" class="gameMessage error" role="alert">
			<span class="gameMessageText">{{ store.gameMessages.errorText }}</span>
			<button type="button" class="gameMessageClose" :aria-label="t('common.close')" @click="clearError">×</button>
		</div>
		<div v-if="store.gameMessages.successText" class="gameMessage success" role="status">
			<span class="gameMessageText">{{ store.gameMessages.successText }}</span>
			<button type="button" class="gameMessageClose" :aria-label="t('common.close')" @click="clearSuccess">×</button>
		</div>
	</div>
</template>

<style scoped>
.gameMessageArea {
	position: fixed;
	left: 50%;
	transform: translateX(-50%);
	z-index: 10000;
	display: flex;
	flex-direction: column;
	align-items: center;
	gap: 4px;
	max-width: min(720px, calc(100vw - 20px));
	pointer-events: none;
}

.gameMessage {
	position: relative;
	box-sizing: border-box;
	max-width: 100%;
	padding: 6px 34px 6px 14px;
	border: 2px solid;
	border-radius: 5px;
	box-shadow: 0 2px 6px rgba(0, 0, 0, 0.25);
	font-weight: bold;
	font-size: 15px;
	text-align: center;
}

.gameMessage.error {
	background-color: #ffe8e8;
	border-color: #8b0000;
	color: #8b0000;
}

.gameMessage.success {
	background-color: #e8ffe8;
	border-color: #006400;
	color: #006400;
}

.gameMessageClose {
	position: absolute;
	top: 2px;
	right: 4px;
	width: 22px;
	height: 22px;
	padding: 0;
	border: 0;
	background: transparent;
	color: inherit;
	font: inherit;
	font-size: 18px;
	line-height: 1;
	cursor: pointer;
	opacity: 0.8;
	pointer-events: auto;
}

.gameMessageClose:hover {
	opacity: 1;
}
</style>
