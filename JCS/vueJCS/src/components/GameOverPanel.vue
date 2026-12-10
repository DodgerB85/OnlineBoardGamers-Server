<script setup>
import { computed } from "vue";
import vpIcon from "../../../assets/icons/victory-point.webp?url";
import shareIcon from "../../../assets/icons/company-share.webp?url";
import powerIcon from "../../../assets/icons/power.webp?url";
import { failureCard, workshopCard } from "../cardArt.js";
import { seatColours } from "../labels.js";
import { t } from "../protocol.js";

// Final scores come from the engine's score_log; retirement VP is whatever the total has beyond the log.
const props = defineProps({ view: Object, playerName: Function, gameId: [Number, String] });

const KINDS = computed(() => ({
	play: { name: t("VP before final scoring"), icon: vpIcon },
	firms: { name: t("Firms after deregulation"), icon: shareIcon },
	prison: { name: t("Prisoners"), icon: vpIcon },
	power: { name: t("Power award"), icon: powerIcon },
	shares: { name: t("Company shares"), icon: shareIcon },
	workshops: { name: t("Workshops"), icon: workshopCard() },
	failure: { name: t("Failure card"), icon: props.view.failure_card == null ? vpIcon : failureCard(props.view.failure_card) },
	retirement: { name: t("Retirement"), icon: vpIcon },
}));

const rows = computed(() => {
	const { players, score_log: log = [], winner } = props.view;
	const scored = players.map((p, seat) => {
		const lines = {};
		for (const [s, kind, vp] of log) if (s === seat) lines[kind] = (lines[kind] ?? 0) + vp;
		const rest = p.vp - Object.values(lines).reduce((a, b) => a + b, 0);
		if (rest) lines.retirement = rest;
		return { seat, total: p.vp, lines: Object.entries(lines).map(([kind, vp]) => ({ ...KINDS.value[kind], kind, vp })) };
	});
	// The engine settles ties (window icons, then Prime Minister order); equal totals share a place.
	scored.sort((a, b) => (b.seat === winner) - (a.seat === winner) || b.total - a.total);
	scored.forEach((r) => { r.place = r.seat === winner ? 1 : 1 + scored.filter((o) => o.total > r.total && o.seat !== winner).length + 1; });
	return scored;
});
// Every failure is the Company Standing falling to 0 (events, a failed law, expectations missed); otherwise the scenario's last turn ended.
const reason = computed(() => (props.view.ending === "failed" ? t("The game ended because the Company failed: its Standing fell to 0.")
	: t("The game ended because the scenario's last turn (%s) finished with the Company intact.").replace("%s", props.view.last_turn ?? props.view.turn)));
const jointWinners = computed(() => rows.value.filter((r) => r.total === rows.value[0].total).length > 1);
const signed = (n) => (n > 0 ? "+" + n : String(n));
</script>

<template>
	<section class="gameOverPanel" :aria-label="t('Game over')">
		<h2>{{ t("Game over") }}</h2>
		<p class="reason">
			<img v-if="view.ending === 'failed' && view.failure_card != null" :src="failureCard(view.failure_card)" class="failureCard"
				:alt="t('Company failure card')" :title="t('Company failure card')" />
			{{ reason }} <span v-if="jointWinners">{{ t("Tied on VP: the engine ranks ties by window icons, then Prime Minister order.") }}</span></p>
		<div class="standings">
			<article v-for="r in rows" :key="r.seat" class="standing" :class="{ winner: r.place === 1 }" :style="{ borderTopColor: seatColours[r.seat] }">
				<header>
					<span class="place">{{ r.place === 1 ? t("Winner") : "#" + r.place }}</span>
					<span class="name">{{ playerName(r.seat) }}</span>
					<strong class="total"><img :src="vpIcon" alt="" />{{ r.total }}</strong>
				</header>
				<ul>
					<li v-for="l in r.lines" :key="l.kind"><img :src="l.icon" alt="" :class="{ art: l.kind === 'workshops' || l.kind === 'failure' }" />
						<span>{{ l.name }}</span><b>{{ l.kind === "play" ? l.vp : signed(l.vp) }}</b></li>
				</ul>
			</article>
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
</style>
