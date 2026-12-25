<script setup>
/**
 * End-of-game results: standings, totals, ties and a per-category scoring
 * breakdown (ported from the reference ended-dialog).
 */
import { computed, ref } from "vue"
import { useI18n } from "vue-i18n"
import { useModelStore } from "../stores/ROWstore.js"
import { usePersonalStore } from "../stores/ROWpersonal.js"
import PlayedObjectiveCard from "./PlayedObjectiveCard.vue"
import * as view from "../js/ROWview"
import { OBJECTIVE_CARD_TYPES } from "../js/ROWdata"
import { City } from "../js/ROWreference"
import { buildBgStatsUrl } from "../js/ROW_bgStats"

const { t } = useI18n()
const store = useModelStore()
const personal = usePersonalStore()

const game = computed(() => {
	store.version
	return store.game
})
const ended = computed(() => game.value?.isEnded() ?? false)
const objectiveOutcomes = computed(() => Object.fromEntries(ranking.value.map(name => [name, game.value.scoreObjectives(game.value.playerState(name)).objectives])))
const ranking = computed(() => {
	if (!ended.value) return []
	const names = game.value.ranking()
	return [...names.filter(n => !store.missingPlayers.includes(n)), ...names.filter(n => store.missingPlayers.includes(n))]
})
const places = computed(() => Object.fromEntries(ranking.value.map(name => [
	name, ranking.value.findIndex(other => score(other) === score(name) && store.missingPlayers.includes(other) === store.missingPlayers.includes(name)) + 1,
])))
const winners = computed(() => {
	const r = ranking.value
	if (r.length === 0) return new Set()
	const top = game.value.getScore(r[0])
	return new Set(r.filter((n) => !store.missingPlayers.includes(n) && game.value.getScore(n) === top))
})
const lastPlayerStanding = computed(() => ended.value && (ranking.value.filter((name) => !store.missingPlayers.includes(name)).length <= 1))
const viewerSeatName = computed(() => globalThis.window?.initData?.playerNames?.[personal.pov] || personal.name)
const iWon = computed(() => winners.value.has(viewerSeatName.value))

function score(name) {
	return game.value?.getScore(name) ?? 0
}

const scoreRows = computed(() => {
	const scores = ranking.value.map(name => game.value.scoreDetails(name))
	return Object.keys(scores[0] ?? {}).filter(key => scores.some(score => score[key] !== 0)).map(key => ({ key, values: scores.map(score => score[key] ?? 0) }))
})

// Reuse the printed game symbols without introducing a second icon style.
const SCORE_ICONS = {
	BID: ["icons/vp.jpg"],
	DOLLARS: ["icons/dollar.jpg"],
	CATTLE_CARDS: ["e.jpg", "222 207 102 110", 376, 376],
	OBJECTIVE_CARDS: ["cards/2_4hh.jpg", "235 30 195 100", 483, 718],
	STATION_MASTERS: ["engineer.jpg"],
	WORKERS: ["cowboy.jpg"],
	HAZARDS: ["f.jpg", "224 205 84 90", 376, 376],
	EXTRA_STEP_POINTS: ["cards/move_ssbb.jpg", "75 30 70 75", 483, 718],
	JOB_MARKET_TOKEN: ["job_market_token.jpg"],
	BUILDINGS: ["icons/building.jpg"],
	CITIES: [],
	STATIONS: ["icons/locomotive.svg"],
}

// BG Stats export is opt-in per user (profile.bgStatsEnabled) and only makes
// sense for someone who actually sat at the table.
const bgStatsUrl = computed(() =>
	window.initData.bgStatsEnabled === 1 &&
	!personal.trainingGame &&
	!personal.automaGame &&
	ended.value &&
	(window.initData?.playerNames ?? []).includes(personal.name) ? buildBgStatsUrl() : undefined
)
const showBgStatsQr = ref(false)
const bgStatsCopied = ref(false)
const bgStatsQrSvg = computed(() => (showBgStatsQr.value ? window.OBGQR.toSvg(bgStatsUrl.value) : ""))

function copyBgStatsLink() {
	// Clipboard permission can be refused; the QR code below is the fallback.
	navigator.clipboard.writeText(bgStatsUrl.value).then(() => {
		bgStatsCopied.value = true
		setTimeout(() => (bgStatsCopied.value = false), 2000)
	})
}

/** Per-player detailed statistics (mirrors the reference stats table). */
const stats = computed(() => {
	const g = game.value
	if (!g || !ended.value) return []
	const names = g.state.players.map((p) => p.name)
	const n = names.length
	return names.map((name) => {
		const ps = g.playerState(name)
		const psStops = ps.stops ?? {}
		const deliveries = {}
		for (const city of Object.values(City)) deliveries[city] = g.getRailroadTrack().numberOfDeliveries(name, city)
		let teepeeStops = 0
		let hazardStops = 0
		let buildingStops = 0
		for (const [locName, loc] of g.getTrail().locations) {
			const count = psStops[locName] ?? 0
			if (!count) continue
			if (loc.teepee) teepeeStops += count
			else if (loc.hazard) hazardStops += count
			else if (loc.building) buildingStops += count
		}
		return {
			name,
			seat: names.indexOf(name) + 1,
			turns: ps.turns ?? 0,
			cowboys: ps.getNumberOfCowboys(),
			craftsmen: ps.getNumberOfCraftsmen(),
			engineers: ps.getNumberOfEngineers(),
			stepLimit: ps.getStepLimit(n),
			handLimit: ps.getHandLimit(),
			permCerts: ps.permanentCertificates(),
			tempCerts: ps.tempCertificates,
			tempCertLimit: ps.getTempCertificateLimit(),
			deliveries,
			buildingStops,
			teepeeStops,
			hazardStops,
		}
	})
})
const STAT_ROWS = [
	["row.stats.seat", "seat"],
	["row.stats.turns", "turns"],
	["row.stats.cowboys", "cowboys"],
	["row.stats.craftsmen", "craftsmen"],
	["row.stats.engineers", "engineers"],
	["row.stats.stepLimit", "stepLimit"],
	["row.stats.handLimit", "handLimit"],
	["row.stats.permCerts", "permCerts"],
	["row.stats.tempCerts", "tempCerts"],
	["row.stats.tempCertLimit", "tempCertLimit"],
	["row.stats.stops", "buildingStops"],
	["row.stats.stopsTeepee", "teepeeStops"],
	["row.stats.stopsHazard", "hazardStops"],
]
</script>

<template>
	<section v-if="ended && store.viewSettings.showEndedDialog" id="endedDialog" :aria-label="t('row.ended.title')">
		<header class="resultsHeader">
			<h2>{{ t('row.ended.title') }}</h2>
		</header>
		<div class="resultsBody" tabindex="0" :aria-label="t('row.ended.finalStandings')">
			<div class="gameOverSummary">
				<p v-if="lastPlayerStanding">{{ t('row.ended.lastPlayerStanding') }}</p>
				<p v-else-if="game.state.jobMarket.isClosed()">{{ t('row.ended.jobMarketClosed') }}</p>
				<h1 v-if="iWon" class="congratulations">{{ t('row.ended.congratulations') }}</h1>
				<p v-if="winners.size" class="winnerLine">{{ t(winners.size > 1 ? 'row.ended.jointWinner' : 'row.ended.winner', { names: [...winners].map(view.historyName).join(', ') }) }}</p>
				<a v-if="personal.pov >= 0" class="actionsLineButton" :href="'/createROWpage/' + personal.gameID + '/'">{{ t('row.ended.rematch') }}</a>
				<div v-if="bgStatsUrl" class="exportActions">
					<a class="actionsLineButton" :href="bgStatsUrl" target="_blank" rel="noopener">{{ t('row.ended.bgStats') }}</a>
					<button class="actionsLineButton" @click="copyBgStatsLink">{{ bgStatsCopied ? t('row.ended.bgStatsCopied') : t('row.ended.bgStatsCopy') }}</button>
					<button class="actionsLineButton" @click="showBgStatsQr = !showBgStatsQr">{{ t('row.ended.bgStatsQr') }}</button>
					<a class="actionsLineButton" href="/profile/#bgStatsEnabled">{{ t('row.ended.bgStatsSettings') }}</a>
					<div v-if="showBgStatsQr" class="bgStatsQr" role="img" :aria-label="t('row.ended.bgStats')" v-html="bgStatsQrSvg"></div>
				</div>
			</div>
			<table class="scoreTable">
				<thead><tr>
					<th scope="col"><img class="totalIcon" :src="'/static/ROW/images/row/icons/vp.jpg'" :alt="t('row.ended.total')" :title="t('row.ended.total')" /></th>
					<th v-for="p in ranking" :key="p" scope="col" :class="{ winner: winners.has(p) }">
						<div class="playerName"><span class="playerDot" :style="{ background: view.displayColour(game.state.players.find(player => player.name === p)) }"></span>{{ view.historyName(p) }}</div>
						<div class="playerTotal"><span class="place">#{{ places[p] }}</span><strong>{{ score(p) }}</strong></div>
					</th>
				</tr></thead>
				<tbody>
					<tr v-for="row in scoreRows" :key="row.key">
						<th scope="row" :title="t('row.score.' + row.key)">
							<span v-if="row.key === 'CITIES'" class="cityDiscs" role="img" :aria-label="t('row.score.CITIES')"><span></span><span></span></span>
							<svg v-else-if="SCORE_ICONS[row.key][1]" class="scoreIcon" :viewBox="SCORE_ICONS[row.key][1]" role="img" :aria-label="t('row.score.' + row.key)"><title>{{ t('row.score.' + row.key) }}</title><image :href="'/static/ROW/images/row/' + SCORE_ICONS[row.key][0]" :width="SCORE_ICONS[row.key][2]" :height="SCORE_ICONS[row.key][3]" /></svg>
							<img v-else class="scoreIcon" :src="'/static/ROW/images/row/' + SCORE_ICONS[row.key][0]" :alt="t('row.score.' + row.key)" />
						</th>
						<td v-for="(value, i) in row.values" :key="i" :class="{ zero: !value, negative: value < 0 }">{{ value }}</td>
					</tr>
				</tbody>
				<tfoot><tr>
					<th scope="row" :title="t('row.playerTable.playedObjectives')"><img class="scoreIcon" :src="view.getImage('icon-objectives')" :alt="t('row.playerTable.playedObjectives')" /></th>
					<td v-for="p in ranking" :key="p"><div class="objectiveCards"><PlayedObjectiveCard v-for="(id, index) in game.playerState(p).objectives" :key="index" :card="OBJECTIVE_CARD_TYPES[id]" :outcome="objectiveOutcomes[p].find(outcome => outcome.index === index)" /><span v-if="!game.playerState(p).objectives.length">{{ t('app.empty') }}</span></div></td>
				</tr></tfoot>
			</table>
			<details class="statistics">
				<summary>{{ t('row.statsHeader') }}</summary>
				<div class="statsGrid">
					<section v-for="s in stats" :key="s.name" class="playerStats">
						<h3>{{ view.historyName(s.name) }}</h3>
						<dl><div v-for="[label, key] in STAT_ROWS" :key="key"><dt>{{ t(label) }}</dt><dd>{{ s[key] }}</dd></div></dl>
						<h4>{{ t('row.stats.deliveries') }}</h4>
						<dl><div v-for="(count, city) in s.deliveries" :key="city" :class="{ muted: !count }"><dt>{{ city.replaceAll('_', ' ') }}</dt><dd>{{ count }}</dd></div></dl>
					</section>
				</div>
			</details>
		</div>
	</section>
</template>

<style scoped>
#endedDialog { box-sizing: border-box; width: calc(100% - 16px); max-width: min(700px, calc(100vw - 32px)); background: #f5f1e7; color: #302b23; border: 1px solid #c7bcaa; border-radius: 10px; margin: 8px auto; overflow: hidden; box-shadow: 0 3px 12px #302b2314; text-align: center; }
.resultsHeader { display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 16px; padding: 18px 24px; border-bottom: 1px solid #d9d0c0; background: #eee7d9; }

h2 { margin: 4px 0 0; font-size: 28px; }
.gameOverSummary { display: flex; flex-direction: column; align-items: center; gap: 10px; margin-bottom: 18px; }
.gameOverSummary p { margin: 0; }
.winnerLine { font-size: 24px; font-weight: bold; }
.congratulations { margin: 0; font-size: 30px; }
.exportActions { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
button:focus-visible, a:focus-visible, summary:focus-visible { outline: 3px solid #98732d; outline-offset: 3px; }
.resultsBody { max-height: 55vh; overflow: auto; overscroll-behavior: contain; padding: 20px 24px; }
.scoreTable { width: 100%; border-collapse: collapse; table-layout: fixed; background: #fffdf7; border: 1px solid #d8d0c2; }
.scoreTable th:first-child { width: 48px; }
.scoreTable th, .scoreTable td { padding: 5px 10px; text-align: center; border-right: 1px solid #e2dacb; }
.scoreTable thead th { padding-top: 12px; padding-bottom: 12px; border-bottom: 2px solid #d8d0c2; vertical-align: middle; }
.scoreTable thead .winner { border-top: 3px solid #ab8238; }
.scoreTable tbody tr:nth-child(even) { background: #f1ede3; }
.scoreTable tbody td { font-weight: bold; font-size: 17px; font-variant-numeric: tabular-nums; }
.scoreTable tbody th { height: 30px; }
.scoreIcon { display: block; width: 32px; height: 30px; object-fit: contain; margin: auto; }
.cityDiscs { display: flex; justify-content: center; align-items: center; height: 30px; }
.cityDiscs span { width: 18px; height: 18px; border: 1px solid #555; border-radius: 50%; background: #fff; box-shadow: 0 2px 0 #aaa; }
.cityDiscs span + span { margin-left: -5px; background: #252525; box-shadow: 0 2px 0 #000; }
.totalIcon { width: 32px; height: 36px; object-fit: contain; }
.playerName { display: flex; align-items: center; justify-content: center; gap: 7px; font-size: 14px; overflow-wrap: anywhere; }
.playerDot { width: 9px; height: 9px; border-radius: 50%; border: 1px solid #0003; flex-shrink: 0; }
.playerTotal { display: flex; justify-content: center; align-items: center; gap: 8px; margin-top: 5px; }
.playerTotal strong { font-size: 28px; }
.place { color: #92702e; font-size: 17px; }
.zero { color: #aaa294; } .negative { color: #ad2e27; }
.scoreTable tfoot td, .scoreTable tfoot th { border-top: 2px solid #d8d0c2; padding-top: 12px; padding-bottom: 12px; vertical-align: top; }
.objectiveCards { display: flex; justify-content: center; flex-wrap: wrap; gap: 6px; }
summary { cursor: pointer; font-weight: bold; font-size: 13px; padding: 14px 18px; }
h3 { margin: 0; font-size: 16px; }
.statistics { margin-top: 16px; border: 1px solid #d8d0c2; border-radius: 6px; background: #fffdf7; text-align: left; }
.statsGrid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 240px), 1fr)); gap: 24px; padding: 4px 18px 18px; }
.playerStats h3 { margin: 8px 0 16px; }
h4 { font-size: 12px; text-transform: uppercase; letter-spacing: .08em; margin: 22px 0 10px; }
dl { margin: 0; } dl > div { display: flex; justify-content: space-between; gap: 16px; font-size: 12px; padding: 5px 0; border-bottom: 1px solid #eee9df; } dd { margin: 0; font-weight: bold; } .muted { color: #8a8172; }
.exportActions { justify-content: center; padding: 4px 0 0; }
.bgStatsQr { flex-basis: 100%; } :deep(.bgStatsQr svg) { display: block; width: 220px; max-width: 100%; height: auto; margin: 0 auto; }
</style>
