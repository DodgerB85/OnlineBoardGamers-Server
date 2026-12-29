<script setup>
import { computed, ref } from "vue";
import vpIcon from "../../../assets/icons/victory-point.webp?url";
import shareIcon from "../../../assets/icons/company-share.webp?url";
import powerIcon from "../../../assets/icons/power.webp?url";
import { failureCard, workshopCard } from "../cardArt.js";
import { buildBgStatsUrl } from "../bgStats.js";
import { finalScores } from "../finalScores.js";
import { seatColours } from "../labels.js";
import { t } from "../protocol.js";

const init = globalThis.window?.initData ?? {};

// Final scores come from the engine's score_log; retirement VP is whatever the total has beyond the log.
const props = defineProps({ view: Object, playerName: Function, missing: { type: Array, default: () => [] }, gameId: [Number, String] });

const KINDS = computed(() => ({
	play: { name: t("VP before final scoring"), icon: vpIcon },
	firms: { name: t("Firms after deregulation"), icon: shareIcon },
	prison: { name: t("Prisoners"), icon: vpIcon },
	power: { name: t("Power award"), icon: powerIcon },
	shares: { name: t("Company shares"), icon: shareIcon },
	workshops: { name: t("Workshops"), icon: workshopCard() },
	failure: { name: t("Failure card"), icon: props.view.failure_card == null ? vpIcon : failureCard(props.view.failure_card) },
	retirement: { name: t("Retirement"), icon: vpIcon },
	soloFailure: { name: t("Solo failure adjustment"), icon: vpIcon },
}));

const rows = computed(() => finalScores(props.view, { playerName: props.playerName, missing: props.missing }).map((row) => ({
	...row,
	lines: row.lines.map((line) => ({ ...(KINDS.value[line.kind] ?? { name: line.kind, icon: vpIcon }), ...line })),
})));
// Every failure is the Company Standing falling to 0 (events, a failed law, expectations missed); otherwise the scenario's last turn ended.
const reason = computed(() => {
	if (props.view.endReason === "resign") return t("The game ended because a player resigned.");
	if (props.view.endReason === "kickout") return t("The game ended because a player was kicked out.");
	return props.view.ending === "failed" ? t("The game ended because the Company failed: its Standing fell to 0.")
		: t("The game ended because the scenario's last turn (%s) finished with the Company intact.").replace("%s", props.view.last_turn ?? props.view.turn);
});
const winners = computed(() => rows.value.filter((r) => r.place === 1));
const crownWon = computed(() => props.view.crown != null && winners.value.some((r) => r.seat === props.view.crown));
const winnerLine = computed(() => {
	const names = winners.value.map((r) => props.playerName(r.seat)).join(", ");
	return (winners.value.length > 1 ? t("Joint winners: %s") : t("Winner: %s")).replace("%s", names);
});
const jointWinners = computed(() => !props.view.endReason && rows.value.filter((r) => r.total === rows.value[0].total).length > 1);
const bgStatsUrl = computed(() =>
	init.bgStatsEnabled === 1 &&
	!(init.startingOptions ?? []).includes(102) &&
	(init.playerNames ?? []).includes(init.name)
		? buildBgStatsUrl({ initData: init, view: props.view, missing: props.missing ?? [] })
		: undefined);
const showBgStatsQr = ref(false);
const bgStatsQr = computed(() => (showBgStatsQr.value && bgStatsUrl.value ? globalThis.window?.OBGQR?.toSvg?.(bgStatsUrl.value) ?? "" : ""));
const signed = (n) => (n > 0 ? "+" + n : String(n));
</script>

<template>
	<section class="gameOverPanel" :aria-label="t('Game over')">
		<h2>{{ t("Game over") }}</h2>
		<p class="reason">
			<img v-if="view.ending === 'failed' && view.failure_card != null" :src="failureCard(view.failure_card)" class="failureCard"
				:alt="t('Company failure card')" :title="t('Company failure card')" />
			{{ reason }} <span v-if="jointWinners">{{ t("Tied on VP: the engine ranks ties by window icons, then Prime Minister order.") }}</span></p>
		<p class="winnerLine"><strong>{{ winnerLine }}</strong> <span v-if="winners.length && !crownWon">{{ t("Congratulations!") }}</span></p>
		<div class="standings">
			<article v-for="r in rows" :key="r.seat" class="standing" :class="{ winner: r.place === 1, departed: r.left }" :style="{ borderTopColor: seatColours[r.seat] }">
				<header>
					<span class="place">{{ r.place === 1 ? t("Winner") : "#" + r.place }}</span>
					<span class="name">{{ playerName(r.seat) }}{{ r.left ? " (L)" : "" }}</span>
					<strong class="total"><img :src="vpIcon" alt="" />{{ r.total }}</strong>
				</header>
				<ul>
					<li v-for="l in r.lines" :key="l.kind"><img :src="l.icon" alt="" :class="{ art: l.kind === 'workshops' || l.kind === 'failure' }" />
						<span>{{ l.name }}</span><b>{{ l.kind === "play" ? l.vp : signed(l.vp) }}</b></li>
				</ul>
			</article>
		</div>
		<div v-if="bgStatsUrl" class="bgStats">
			<a :href="bgStatsUrl" target="_blank" rel="noopener" class="actionsLineButton">{{ t("Export to BG Stats") }}</a>
			<button type="button" class="actionsLineButton" :aria-expanded="showBgStatsQr" @click="showBgStatsQr = !showBgStatsQr">{{ t("QR code") }}</button>
			<a href="/profile/#bgStatsEnabled" class="actionsLineButton">{{ t("BG Stats settings") }}</a>
			<div v-if="bgStatsQr" class="bgStatsQr" role="img" :aria-label="t('BG Stats QR code')" v-html="bgStatsQr"></div>
		</div>
		<p class="rematch">{{ t("Play again?") }} <a :href="'/createJCSpage/' + gameId + '/'">{{ t("Start a rematch") }}</a></p>
	</section>
</template>

<style scoped>
.gameOverPanel { margin: 8px 0; padding: 8px 12px; background: #f4f0e4; border: 1px solid #9ab; border-radius: 4px; }
h2 { margin: 0 0 2px; font-size: 1.2em; }
.reason { margin: 0 0 6px; display: flex; align-items: center; gap: 8px; }
.failureCard { height: 120px; border-radius: 6px; box-shadow: 0 1px 4px #0004; }
.standings { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 8px; }
.standing { background: #fff; border: 1px solid #bbb; border-top: 6px solid; border-radius: 4px; padding: 4px 8px; }
.standing.winner { background: lightgreen; border-color: #4a4; }
.standing.departed { opacity: .65; }
.winnerLine { margin: 0 0 6px; text-align: center; font-size: 1.05em; }
header { display: flex; align-items: baseline; gap: 6px; }
.place { font-weight: bold; }
.name { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.total { display: inline-flex; align-items: center; gap: 2px; font-size: 1.3em; }
img { height: 18px; width: auto; vertical-align: middle; }
img.art { height: 20px; border-radius: 2px; }
ul { list-style: none; margin: 4px 0 0; padding: 0; }
li { display: flex; align-items: center; gap: 4px; }
li span { flex: 1; }
.rematch { margin: 6px 0 0; }
.bgStats { display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 6px; margin-top: 10px; }
.bgStats .actionsLineButton, .rematch .actionsLineButton { display: inline-block; text-decoration: none; color: #171717; }
.bgStatsQr { flex-basis: 100%; }
.bgStatsQr :deep(svg) { display: block; width: 100%; max-width: 564px; height: auto; margin: 0 auto; }
</style>
