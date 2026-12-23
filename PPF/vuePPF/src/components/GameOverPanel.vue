<script setup>
import { computed, ref } from "vue";
import { icons } from "../art.js";
import { empireColours, empireName, empireNames, empires, readable, seatColours } from "../labels.js";
import { t, tf } from "../protocol.js";
import { buildBgStatsUrl } from "../js/PPF_bgStats.js";

const props = defineProps({ view: Object, playerName: Function, missing: Array, gameId: [Number, String] });
const init = globalThis.window?.initData ?? {};

const reasons = { finalTopple: t("Final Topple"), supremacy: t("Supremacy"), resign: t("Resignation"), kickout: t("Kickout") };
const standings = computed(() => props.view.standings ?? []);
const departedSeats = computed(() => new Set(standings.value
	.filter((standing) => standing.left || (props.missing ?? []).includes(props.playerName(standing.seat)))
	.map((standing) => standing.seat)));
const isLeft = (standing) => departedSeats.value.has(standing.seat);
const winners = computed(() => {
	const leaders = standings.value.filter((standing) => standing.place === 1 && !isLeft(standing)).map((standing) => standing.seat);
	if (leaders.length) return leaders;
	return props.view.winner != null ? [props.view.winner] : [];
});
const winnerNames = computed(() => winners.value.map((seat) => props.playerName(seat)).join(", "));
const iWon = computed(() => Number(init.pov) >= 0 && winners.value.includes(Number(init.pov)));
const reasonText = computed(() => props.view.endReason ? reasons[props.view.endReason] ?? readable(props.view.endReason) : "");
const scoreNote = computed(() => props.view.flags?.nationBuilding
	? t("Ranked by victory points, then military stars, then rupees.")
	: t("Ranked by influence with the winning empire, then military stars, then rupees."));
const bgStatsUrl = computed(() =>
	init.bgStatsEnabled === 1 &&
	!(init.startingOptions ?? []).includes(102) &&
	(init.aiSeats ?? []).length < (init.playerNames ?? []).length - 1 &&
	(init.playerNames ?? []).includes(init.name)
		? buildBgStatsUrl({ initData: init, view: props.view, missing: props.missing ?? [] })
		: undefined,
);
const showBgStatsQr = ref(false);
const bgStatsQr = computed(() => (showBgStatsQr.value && bgStatsUrl.value ? globalThis.window?.OBGQR?.toSvg?.(bgStatsUrl.value) ?? "" : ""));
</script>

<template>
	<section class="gameOver" aria-labelledby="gameOverTitle">
		<h2 id="gameOverTitle">{{ t("Game over") }}</h2>
		<p v-if="reasonText" class="reason">{{ reasonText }}</p>
		<p class="winnerLine">
			<template v-if="winners.length">{{ tf(winners.length > 1 ? "Joint winners: {0}" : "Winner: {0}", winnerNames) }}</template>
			<template v-else>{{ t("Draw") }}</template>
			<span v-if="view.winningEmpire" class="empire" :style="{ background: empireColours[empires.indexOf(view.winningEmpire)] }">
				<img :src="icons['faction-' + view.winningEmpire]" alt="" />{{ empireName(view.winningEmpire) }}
			</span>
		</p>
		<p v-if="iWon" class="congratulations">{{ t("Congratulations!") }}</p>
		<p class="scoreNote">{{ scoreNote }}</p>
		<div class="standings">
			<article v-for="standing in standings" :key="standing.seat" class="standing" :class="{ winner: winners.includes(standing.seat) }" :style="{ borderTopColor: seatColours[standing.seat] }">
				<h3>
					<span v-if="winners.includes(standing.seat)" class="crown" aria-hidden="true">♛</span>{{ standing.place }}. {{ playerName(standing.seat) }}
					<small v-if="isLeft(standing)"> (L)</small>
				</h3>
				<p class="loyalty"><img :src="icons['faction-' + view.players[standing.seat].loyalty]" alt="" />{{ empireName(view.players[standing.seat].loyalty) }}</p>
				<p class="total">{{ t("Total") }} · {{ standing.points }}</p>
				<ul>
					<li v-if="view.flags.nationBuilding">{{ t("Victory points") }} · {{ standing.points }}</li>
					<li v-for="(name, i) in empireNames()" :key="name" :title="name + ' ' + t('influence')">
						<i :style="{ background: empireColours[i] }"></i>{{ view.players[standing.seat].influence[i] }}
					</li>
					<li :title="t('Rupees')"><span class="rupee">{{ standing.rupees }}</span></li>
					<li :title="t('Military stars')"><img :src="icons['star-military']" alt="" class="suit" />{{ standing.military }}</li>
					<li :title="t('Tax shelter')"><img :src="icons['suit-economic']" alt="" class="suit" />{{ view.players[standing.seat].taxShelter }}</li>
				</ul>
			</article>
		</div>
		<div v-if="bgStatsUrl" class="bgStats">
			<a :href="bgStatsUrl" target="_blank" rel="noopener" class="actionsLineButton">{{ t("Export to BG Stats") }}</a>
			<button type="button" class="actionsLineButton" :aria-expanded="showBgStatsQr" @click="showBgStatsQr = !showBgStatsQr">{{ t("QR code") }}</button>
			<a href="/profile/#bgStatsEnabled" class="actionsLineButton">{{ t("BG Stats settings") }}</a>
			<div v-if="bgStatsQr" class="bgStatsQr" role="img" :aria-label="t('BG Stats QR code')" v-html="bgStatsQr"></div>
		</div>
		<p class="rematch"><a class="actionsLineButton" :href="'/createPPFpage/' + gameId + '/'">{{ t("Offer a rematch") }}</a></p>
	</section>
</template>

<style scoped>
.gameOver { width: min(100%, 1100px); margin-inline: auto; padding: 10px 14px; border: 1px solid #b9a978; border-radius: 6px; background: #f7f0dd; box-shadow: 0 2px 8px #0003; font-family: Georgia, "Times New Roman", serif; text-align: center; }
h2 { margin: 0; font-size: 20px; font-variant: small-caps; letter-spacing: .04em; }
.reason { margin: 4px 0 0; font-variant: small-caps; font-weight: bold; color: #56636c; }
.winnerLine { display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 8px; margin: 8px 0 0; font-size: 22px; font-weight: bold; }
.congratulations { margin: 6px 0 0; font-size: 26px; font-weight: bold; color: #1b6e20; }
.scoreNote { font-size: 13px; color: #56636c; margin: 6px 0 10px; }
.empire { display: inline-flex; align-items: center; gap: 5px; padding: 2px 12px 2px 4px; border-radius: 999px; color: #fff; font-size: 17px; font-variant: small-caps; font-weight: 600; box-shadow: 0 1px 2px #0006; }
.empire img { width: 22px; height: 22px; }
.standings { display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 10px; text-align: left; }
.standing { padding: 6px 10px 8px; border-top: 5px solid; border-radius: 6px; background: #fffdf5; box-shadow: 0 1px 3px #0004; }
.standing.winner { background: #fff6cf; box-shadow: 0 0 0 2px #d4a514, 0 2px 6px #0004; }
h3 { margin: 0; font-size: 17px; }
.crown { color: #c08a00; margin-right: 4px; }
.loyalty { display: flex; align-items: center; gap: 5px; margin: 2px 0 4px; font-variant: small-caps; color: #444; }
.loyalty img { width: 20px; height: 20px; }
.total { margin: 0 0 4px; font: bold 16px Arial, sans-serif; }
ul { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 14px; margin: 0; padding: 0; list-style: none; font: 600 15px Arial, sans-serif; }
li { display: inline-flex; align-items: center; gap: 4px; }
li i { width: 11px; height: 15px; border-radius: 2px; box-shadow: 0 0 0 1px #0005; }
.suit { width: 20px; height: 20px; }
.rupee { display: inline-grid; place-items: center; min-width: 1.7em; height: 1.7em; padding: 0 3px; border-radius: 50%; border: 2px solid #4a4a4a; background: #fff; color: #222; font-weight: 700; font-size: 13px; line-height: 1; }
.bgStats { display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 6px; margin-top: 10px; }
.bgStats .actionsLineButton, .rematch .actionsLineButton { display: inline-block; text-decoration: none; color: #171717; }
.bgStatsQr :deep(svg) { display: block; width: 100%; max-width: 564px; height: auto; }
.rematch { margin: 8px 0 0; }
</style>
