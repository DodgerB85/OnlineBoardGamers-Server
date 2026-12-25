<script setup>
import { computed, ref } from "vue"
import * as rf from "../js/DDLreference.js"
import * as rules from "../js/DDLrules.js"
import { useModelStore } from "../stores/DDLstore.js"
import { usePersonalStore } from "../stores/DDLpersonal.js"
import HistoryEntry from "./HistoryEntry.vue"
const store = useModelStore()
const personal = usePersonalStore()
const newestFirst = ref(true)

function isMissingPlayer(player) {
	return !!(player && (player.missing || player.displayName === rf.BOT_NAME || player.name === rf.BOT_NAME))
}

function playerLabel(player) {
	if (!player) return ""
	const name = isMissingPlayer(player) ? player.name || player.displayName || "" : player.displayName || player.name || ""
	return name && isMissingPlayer(player) ? `${name} (L)` : name
}

const finalScores = computed(() => {
	const positions = store.gameflow.finalPositions || []
	const hasGameEnd = store.history.some((entry) => entry && entry[0] === rf.HIST_GAME_END)
	if (store.gameflow.phase !== rf.PHASE_GAME_OVER && positions.length === 0 && !hasGameEnd) return null
	const groups = positions.length > 0 ? positions : rules.computeFinalPositions({ players: store.players })
	const seen = new Set()
	const rows = []
	for (const group of groups) {
		for (const index of group || []) {
			if (seen.has(index)) continue
			const player = store.players[index]
			if (!player) continue
			seen.add(index)
			rows.push({
				index,
				name: playerLabel(player),
				score: rules.finalScore(player),
				colour: personal.getCorrectedColourHex(player.colour),
				missing: isMissingPlayer(player),
			})
		}
	}
	if (rows.length === 0) {
		store.players.forEach((player, index) => {
			rows.push({
				index,
				name: playerLabel(player),
				score: rules.finalScore(player),
				colour: personal.getCorrectedColourHex(player.colour),
				missing: isMissingPlayer(player),
			})
		})
	}
	return rows
})

const entries = computed(() => {
	const rows = [
		{ index: -1 },
		...store.history.map((entry, index) => ({ entry, index })),
	]
	if (finalScores.value) rows.push({ index: -2 })
	return newestFirst.value ? rows.reverse() : rows
})
function findReplayPosition() {
	const history = document.getElementById("history")
	if (!history) return
	const current = history.querySelector(".replayCurrent .historyEntry") || history.querySelector(".replayCurrent")
	current?.scrollIntoView({ block: "center" })
}
function close() {
	store.viewSettings.showHistory = false
	store.clearHistoryHelpers()
}
</script>

<template>
	<Transition name="historyFade">
	<div id="history" v-if="store.viewSettings.showHistory">
		<div class="historyHeader">
			<h2>{{ $t("history.title") }}</h2>
			<button type="button" class="actionsLineButton" @click="close">{{ $t("common.close") }}</button>
		</div>
		<label class="historyOrder">
			<span>{{ $t("history.oldestFirst") }}</span>
			<input v-model="newestFirst" type="checkbox" role="switch" :aria-label="$t('history.newestFirst')" />
			<span>{{ $t("history.newestFirst") }}</span>
		</label>
		<p v-if="store.viewSettings.showReplay" class="replayHint">
			<span>{{ $t("history.replayMode") }}</span>
			<button type="button" class="actionsLineButton" @click="findReplayPosition">{{ $t("history.findCurrent") }}</button>
		</p>
		<div class="historyList">
			<div v-for="row in entries" :key="row.index" :class="{ replayCurrent: store.viewSettings.showReplay && (store.replayStep === row.index || (row.index === -2 && store.replayStep >= store.history.length && store.history.length > 0)) }">
				<div v-if="row.index === -1" class="welcomeCard">
					<b>{{ $t("history.welcome") }}</b>
					<div><span v-for="player in store.players" :key="player.name" :style="{ color: personal.getCorrectedColourHex(player.colour) }">{{ playerLabel(player) }} </span></div>
				</div>
				<div v-else-if="row.index === -2" class="finalScoresCard" role="group" :aria-label="$t('history.finalScores')">
					<b>{{ $t("history.finalScores") }}</b>
					<div class="finalScoresList">
						<span v-for="score in finalScores" :key="score.index" class="finalScore">
							<span class="finalScoreName" :style="{ color: score.colour }">{{ score.name }}</span>
							<b class="finalScoreValue">{{ score.score }}</b>
						</span>
					</div>
				</div>
				<HistoryEntry v-else :entry="row.entry" :index="row.index" />
			</div>
		</div>
	</div>
	</Transition>
</template>

<style scoped>
.historyFade-enter-active, .historyFade-leave-active { transition: opacity .2s; }
.historyFade-enter-from, .historyFade-leave-to { opacity: 0; }
#history { position: fixed; z-index: 4000; left: 0; top: var(--game-panel-top, 60px); width: min(370px, calc(100vw - 4px)); box-sizing: border-box; border: 1px solid black; background: white; margin: 0; max-height: calc(100vh - var(--game-panel-top, 60px)); max-height: calc(100dvh - var(--game-panel-top, 60px)); overflow-y: auto; text-align: left; }
.historyHeader { display: flex; justify-content: space-between; align-items: center; padding: 4px 8px; background: #eee; position: sticky; top: 0; z-index: 1; }
.historyHeader h2 { margin: 0; font-size: 18px; }
.historyList { display: flex; flex-direction: column; gap: 4px; padding: 4px; }
.historyOrder { display: flex; justify-content: center; align-items: center; gap: 6px; padding: 6px; font-size: 13px; }
.historyOrder input { appearance: none; width: 36px; height: 20px; border: 1px solid #2660a3; border-radius: 12px; background: #3782d1; position: relative; cursor: pointer; }
.historyOrder input::after { content: ""; position: absolute; background: #fff; border-radius: 50%; width: 14px; height: 14px; left: 2px; top: 2px; transition: left .15s; }
.historyOrder input:checked::after { left: 18px; }
.historyOrder input:focus-visible { outline: 2px solid #111; outline-offset: 2px; }
.replayHint { padding: 4px; margin: 0; font-size: 12px; }
.welcomeCard { border: 1px solid #aaa; padding: 8px; text-align: center; }
.welcomeCard span { font-size: 13px; font-weight: bold; margin: 0 3px; }
.finalScoresCard { border: 2px solid #333; border-radius: 4px; padding: 8px; text-align: center; background: #fffdf3; }
.finalScoresList { display: flex; flex-wrap: wrap; justify-content: center; gap: 4px 12px; margin-top: 5px; }
.finalScore { display: inline-flex; align-items: baseline; gap: 4px; font-size: 14px; }
.finalScoreName { font-weight: bold; }
.finalScoreValue { font-size: 16px; color: #111; }
.replayCurrent :deep(.historyEntry) { box-shadow: inset 3px 0 #177daf; background: #e5f3ff; }
.actionsLineButton { border: 2px solid green; border-radius: 5px; font-weight: bolder; padding: 4px 10px; cursor: pointer; }
@media (prefers-reduced-motion: reduce) { .historyOrder input::after, .historyFade-enter-active, .historyFade-leave-active { transition: none; } }
</style>
