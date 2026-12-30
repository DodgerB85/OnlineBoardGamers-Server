<script setup>
import { computed } from "vue"
import { sinceLastTurn } from "./replaySince.js"

const props = defineProps({
	history: { type: Array, default: () => [] },
	pov: { type: Number, default: -1 },
	playerNames: { type: Array, default: () => [] },
	disabled: { type: Boolean, default: false },
	isBusy: { type: Boolean, default: false },
	isReplay: { type: Boolean, default: false },
	isGameOver: { type: Boolean, default: false },
})

const emit = defineEmits(["open"])

const MESSAGES = {
	en: { one: "1 move since your last turn", many: "{count} moves since your last turn", replay: "Replay" },
	de: { one: "1 Zug seit deinem letzten Zug", many: "{count} Züge seit deinem letzten Zug", replay: "Wiedergabe" },
	es: { one: "1 movimiento desde tu último turno", many: "{count} movimientos desde tu último turno", replay: "Repetición" },
	fr: { one: "1 coup depuis votre dernier tour", many: "{count} coups depuis votre dernier tour", replay: "Relecture" },
	it: { one: "1 mossa dal tuo ultimo turno", many: "{count} mosse dal tuo ultimo turno", replay: "Riproduzione" },
	"zh-hans": { one: "自你上次回合以来有 1 步", many: "自你上次回合以来有 {count} 步", replay: "回放" },
	pt: { one: "1 jogada desde a sua última vez", many: "{count} jogadas desde a sua última vez", replay: "Repetição" },
	nl: { one: "1 zet sinds je laatste beurt", many: "{count} zetten sinds je laatste beurt", replay: "Herhaling" },
}

function locale() {
	const raw = (typeof window !== "undefined" && (window.initData?.locale || document.documentElement.lang)) || "en"
	const lower = String(raw).toLowerCase()
	if (lower.startsWith("zh")) return "zh-hans"
	return MESSAGES[lower] ? lower : "en"
}

const info = computed(() => {
	const names = props.playerNames.length
		? props.playerNames
		: Array.isArray(window?.initData?.playerNames)
			? window.initData.playerNames
			: []
	return sinceLastTurn(props.history, props.pov, names)
})
const visible = computed(() => info.value.show && !props.disabled && !props.isReplay && !props.isGameOver)
const text = computed(() => {
	const messages = MESSAGES[locale()]
	const base = info.value.count === 1 ? messages.one : messages.many.replace("{count}", info.value.count)
	const actors = info.value.actors
		.filter((actor) => actor.name)
		.map((actor) => `${actor.name} (${actor.count})`)
		.join(", ")
	return actors ? `${base} · ${actors}` : base
})

function openReplay() {
	if (!visible.value || props.isBusy) return
	emit("open", {
		lastOwnIndex: info.value.lastOwnIndex,
		count: info.value.count,
		actors: info.value.actors,
	})
}
</script>

<template>
	<div v-if="visible" class="replaySinceBanner" role="status" aria-live="polite">
		<span class="replaySinceText">{{ text }}</span>
		<button type="button" class="replaySinceButton" :disabled="isBusy" @click="openReplay">{{ MESSAGES[locale()].replay }}</button>
	</div>
</template>

<style scoped>
.replaySinceBanner {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	justify-content: center;
	gap: 8px;
	padding: 4px 8px;
	background-color: #fff3cd;
	border-bottom: 1px solid #d8b54b;
	color: #4a3600;
	font-size: 14px;
}
.replaySinceText {
	font-weight: 600;
}
.replaySinceButton {
	border: 1px solid #7a5c00;
	border-radius: 4px;
	background: #fffdf4;
	color: #4a3600;
	font: inherit;
	font-weight: 700;
	padding: 2px 10px;
	cursor: pointer;
}
.replaySinceButton:hover {
	background: #f6e7b5;
}
.replaySinceButton:focus-visible {
	outline: 2px solid #1a4f73;
	outline-offset: 1px;
}
</style>
