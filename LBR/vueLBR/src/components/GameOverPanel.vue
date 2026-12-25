<script setup>
import { computed, ref } from "vue";

import { useModelStore } from "../stores/LBRstore.js";
import { usePersonalStore } from "../stores/LBRpersonal.js";
import * as model from "../js/LBRmodel.js";
import { buildBgStatsUrl } from "../js/LBR_bgStats.js";
import { colourName, scoreBreakdown } from "../js/LBRview.js";

const store = useModelStore();
const personal = usePersonalStore();

const standings = computed(() => store.game?.standings || { rows: [], winners: [] });

const reason = computed(() => {
	const over = store.game?.history?.filter((entry) => entry.a === "over").pop();
	if (!over) return "";
	if (over.r === "bag") return "gameOver.reasonBag";
	if (over.r === "lastPlayer") return standings.value.winners.length ? "gameOver.reasonLastPlayer" : "gameOver.reasonNoPlayers";
	return "gameOver.reasonTreasures";
});

const departedSeats = computed(
	() => new Set(store.missingPlayers.map((name) => store.playerNames.indexOf(name)).filter((seat) => seat >= 0)),
);
const standingsRows = computed(() => {
	const live = [];
	const departed = [];
	for (const row of standings.value.rows) (departedSeats.value.has(row.seat) ? departed : live).push(row);
	return [...live, ...departed];
});
const winnerNames = computed(() => standings.value.winners.map((seat) => model.historyName(seat)).join(", "));
const iWon = computed(() => standings.value.winners.includes(personal.pov));

const rematchLink = computed(() => (store.gameID ? `/createLBRpage/${store.gameID}/` : ""));
const bgStatsUrl = computed(() =>
	window.initData.bgStatsEnabled === 1 &&
	!personal.trainingGame &&
	store.aiSeats.length < (store.game?.numSeats ?? 0) - 1 &&
	store.replayIndex < 0 &&
	!store.viewSettings.saving &&
	store.game?.gameOver &&
	store.game.standings &&
	store.playerNames.includes(personal.name)
		? buildBgStatsUrl()
		: undefined,
);
const showBgStatsQr = ref(false);
const bgStatsCopied = ref(false);
const bgStatsQr = computed(() => showBgStatsQr.value && bgStatsUrl.value ? window.OBGQR.toSvg(bgStatsUrl.value) : "");

function copyBgStatsLink() {
	if (!navigator.clipboard) return;
	navigator.clipboard.writeText(bgStatsUrl.value).then(() => {
		bgStatsCopied.value = true;
		setTimeout(() => (bgStatsCopied.value = false), 2000);
	}).catch(() => {});
}
</script>

<template>
	<div v-if="store.game && store.game.gameOver" class="panel game-over">
		<h2>{{ $t("gameOver.title") }}</h2>
		<p v-if="reason">{{ $t(reason) }}</p>
		<p class="scoreNote">{{ $t("gameOver.scoreNote") }}</p>
		<p v-if="winnerNames" class="winnerLine">
			{{ $t(standings.winners.length > 1 ? "gameOver.jointWinner" : "gameOver.winner", { names: winnerNames }) }}
		</p>
		<h1 v-if="iWon" class="congratulations">{{ $t("gameOver.congratulations") }}</h1>
		<table>
			<thead>
				<tr>
					<th>{{ $t("gameOver.place") }}</th>
					<th>{{ $t("gameOver.player") }}</th>
					<th>{{ $t("gameOver.score") }}</th>
					<th>{{ $t("gameOver.lowest") }}</th>
					<th>{{ $t("gameOver.second") }}</th>
					<th>{{ $t("gameOver.third") }}</th>
					<th>{{ $t("gameOver.fourth") }}</th>
					<th>{{ $t("gameOver.treasures") }}</th>
				</tr>
			</thead>
			<tbody>
				<tr v-for="(row, index) in standingsRows" :key="row.seat" :class="{ winner: standings.winners.includes(row.seat) }">
					<td>{{ index + 1 }}</td>
					<td>
						{{ model.historyName(row.seat) }}
						<span v-if="standings.winners.includes(row.seat)" class="crown">★</span>
					</td>
					<td>{{ row.score }}</td>
					<td v-for="c in scoreBreakdown(store.game.players[row.seat])" :key="c.colour" class="colour">
						<span class="cube" :class="`c-${c.colour}`" :title="colourName(c.colour)">{{ c.value }}</span>
						<template v-if="c.treasures">
							<span class="plus">+</span>
							<span class="treasure" :title="$t('gameOver.treasuresOn', { count: c.treasures })">{{ c.treasures }}</span>
						</template>
					</td>
					<td>{{ row.treasures }}</td>
				</tr>
			</tbody>
		</table>
		<div v-if="rematchLink || bgStatsUrl" class="gameOverActions">
			<template v-if="bgStatsUrl">
				<a :href="bgStatsUrl" target="_blank" rel="noopener">{{ $t("gameOver.bgStats") }}</a>
				<button type="button" class="actionsLineButton" @click="copyBgStatsLink">
					{{ bgStatsCopied ? $t("gameOver.bgStatsCopied") : $t("gameOver.bgStatsCopy") }}
				</button>
				<button type="button" class="actionsLineButton" :aria-expanded="showBgStatsQr" @click="showBgStatsQr = !showBgStatsQr">
					{{ $t("gameOver.bgStatsQr") }}
				</button>
				<a href="/profile/#bgStatsEnabled">{{ $t("gameOver.bgStatsSettings") }}</a>
			</template>
			<p v-if="rematchLink" class="rematch">
				<i18n-t keypath="gameOver.rematch" tag="span" scope="global">
					<template #link><a :href="rematchLink">{{ $t("gameOver.rematchLink") }}</a></template>
				</i18n-t>
			</p>
		</div>
		<div v-if="bgStatsQr" class="bgStatsQr" role="img" :aria-label="$t('gameOver.bgStats')" v-html="bgStatsQr"></div>
	</div>
</template>

<style scoped>
.scoreNote {
	font-size: 12px;
	opacity: 0.8;
	margin: 0 0 6px;
}

.game-over table {
	width: 100%;
	border-collapse: collapse;
	font-size: 13px;
	text-align: left;
}

th,
td {
	border-bottom: 1px solid rgba(102, 57, 49, 0.3);
	padding: 4px;
	text-align: left;
}

tr.winner {
	background: #e1edf5;
	font-weight: bold;
}

.crown {
	color: #ac3232;
}

.colour {
	white-space: nowrap;
}

.plus {
	margin: 0 2px;
}

.treasure {
	display: inline-block;
	width: 18px;
	text-align: center;
	color: #302f27;
	border: 1px solid #663931;
	border-radius: 2px;
	background: radial-gradient(circle at 30% 30%, #fff6d8, #fbf236 50%, #b98151);
}

.cube {
	display: inline-block;
	width: 18px;
	text-align: center;
	color: #fff6d8;
	border: 1px solid #663931;
	border-radius: 2px;
}

.c-R {
	background: #ac3232;
}
.c-B {
	background: #5b6ee1;
}
.c-G {
	background: #388900;
}
.c-K {
	background: #242327;
}

.game-over {
	text-align: center;
}

.winnerLine {
	font-size: 22px;
	font-weight: bold;
	margin: 10px 0;
}

.congratulations {
	font-size: 30px;
	margin: 10px 0;
}

.gameOverActions {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	justify-content: center;
	gap: 8px;
	margin-top: 10px;
}

.rematch {
	margin: 0;
}

.rematch a {
	color: #177daf;
	font-weight: bold;
}

.bgStatsQr {
	margin-top: 8px;
}

.bgStatsQr :deep(svg) {
	display: block;
	width: 100%;
	max-width: 564px;
	height: auto;
	margin: 0 auto;
}
</style>
