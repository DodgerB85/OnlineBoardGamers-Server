<script setup>
import { computed } from "vue"
import { useI18n } from "vue-i18n"
import * as rf from "../js/UNDreference.js"
import * as view from "../js/UNDview.js"
import { useModelStore } from "../stores/UNDstore.js"
import { usePersonalStore } from "../stores/UNDpersonal.js"

const { t } = useI18n()
const store = useModelStore()
const personal = usePersonalStore()

const state = computed(() => {
	void store.version
	return store.game
})
const ended = computed(() => state.value?.phase === rf.PHASE.GAME_OVER || personal.finishedGame)
const winner = computed(() => view.winnerSeatOf(state.value))
const viewerWon = computed(() => {
	if (winner.value === null) return false
	const viewerSeat = personal.pov >= 0 ? personal.pov : view.seatOfName(personal.name)
	return viewerSeat === winner.value
})
const rows = computed(() => {
	if (!state.value) return []
	const points = view.pointsRows(state.value)
	return [0, 1].map((seat) => ({
		seat,
		name: view.historyName(view.seatName(seat)),
		colour: view.seatColour(seat),
		points: points.find((row) => row.seat === seat)?.points ?? 0,
		riflemen: points.find((row) => row.seat === seat)?.riflemen ?? 0,
		winner: winner.value === seat,
	}))
})
const escapeScore = computed(() => state.value?.board?.special?.escapeScore)
const reasonText = computed(() => {
	void store.version
	return view.finishReasonText(state.value, store.history)
})
</script>

<template>
	<section v-if="ended && store.viewSettings.showEndedDialog && !store.viewSettings.showReplay" id="endedDialog" :aria-label="t('und.ended.title')">
		<header class="resultsHeader">
			<h2>{{ t("und.ended.title") }}</h2>
		</header>
		<div class="resultsBody">
			<div class="gameOverSummary">
				<h1 v-if="viewerWon" class="congratulations">{{ t("und.ended.congratulations") }}</h1>
				<p v-if="winner !== null" class="winnerLine">{{ t("und.ended.winner", { name: view.historyName(view.seatName(winner)) }) }}</p>
				<p v-if="reasonText" class="reasonLine">{{ reasonText }}</p>
				<p v-if="escapeScore !== undefined" class="reasonLine">{{ t("und.ended.escapeScore", { score: escapeScore }) }}</p>
				<a v-if="personal.pov >= 0" class="actionsLineButton" :href="'/createUNDpage/' + personal.gameID + '/'">{{ t("und.ended.rematch") }}</a>
			</div>
			<table class="scoreTable">
				<thead>
					<tr>
						<th scope="col">{{ t("und.ended.players") }}</th>
						<th scope="col">{{ t("und.ended.objectives") }}</th>
						<th scope="col">{{ t("und.ended.riflemen") }}</th>
					</tr>
				</thead>
				<tbody>
					<tr v-for="row in rows" :key="row.seat" :class="{ winnerRow: row.winner }">
						<th scope="row">
							<span class="playerName"><span class="playerDot" :style="{ backgroundColor: row.colour }"></span>{{ row.name }}<span v-if="row.winner" class="winnerTag">{{ t("und.ended.winner", { name: "" }).replace(":", "").trim() }}</span></span>
						</th>
						<td>{{ row.points }}</td>
						<td>{{ row.riflemen }}</td>
					</tr>
				</tbody>
			</table>
		</div>
	</section>
</template>

<style scoped>
#endedDialog { box-sizing: border-box; width: calc(100% - 16px); max-width: 620px; background: #f5f1e7; color: #302b23; border: 1px solid #c7bcaa; border-radius: 10px; margin: 8px auto; overflow: hidden; box-shadow: 0 3px 12px rgba(48, 43, 35, 0.12); text-align: center; }
.resultsHeader { display: flex; justify-content: center; padding: 14px 20px; border-bottom: 1px solid #d9d0c0; background: #eee7d9; }
h2 { margin: 0; font-size: 26px; }
.resultsBody { padding: 16px 20px; }
.gameOverSummary { display: flex; flex-direction: column; align-items: center; gap: 8px; margin-bottom: 14px; }
.gameOverSummary p { margin: 0; }
.winnerLine { font-size: 23px; font-weight: bold; }
.congratulations { margin: 0; font-size: 28px; }
.reasonLine { font-size: 14px; color: #4d4333; }
.scoreTable { width: 100%; border-collapse: collapse; background: #fffdf7; border: 1px solid #d8d0c2; }
.scoreTable th, .scoreTable td { padding: 8px 10px; text-align: center; border: 1px solid #e2dacb; }
.scoreTable thead th { background: #efe8da; font-size: 13px; }
.playerName { display: inline-flex; align-items: center; justify-content: center; gap: 7px; font-weight: bold; }
.playerDot { width: 10px; height: 10px; border-radius: 50%; border: 1px solid rgba(0, 0, 0, 0.25); }
.winnerTag { font-size: 11px; background: #ab8238; color: #fff; border-radius: 3px; padding: 1px 5px; }
.winnerRow td { font-weight: bold; }
</style>
