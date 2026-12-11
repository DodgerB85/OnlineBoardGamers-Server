<script setup>
import { icons } from "../art.js";
import { empireColours, empireName, empireNames, empires, seatColours } from "../labels.js";
import { t } from "../protocol.js";

const props = defineProps({ view: Object, playerName: Function, missing: Array, gameId: [Number, String] });

const reasons = { finalTopple: t("Final Topple"), supremacy: t("Supremacy"), resign: t("Resignation"), kickout: t("Kickout") };
const standings = () => props.view.standings;
</script>

<template>
	<section class="gameOver" aria-labelledby="gameOverTitle">
		<header>
			<h2 id="gameOverTitle">{{ t("Game over") }}</h2>
			<p v-if="view.winner != null" class="headline">
				<strong>{{ playerName(view.winner) }}</strong> {{ t("wins") }}
				<span v-if="view.winningEmpire" class="empire" :style="{ background: empireColours[empires.indexOf(view.winningEmpire)] }">
					<img :src="icons['faction-' + view.winningEmpire]" alt="" />{{ empireName(view.winningEmpire) }}
				</span>
				<span v-if="view.endReason" class="reason">{{ reasons[view.endReason] }}</span>
			</p>
			<p v-else class="headline">{{ t("Draw") }}<span v-if="view.endReason" class="reason">{{ reasons[view.endReason] }}</span></p>
			<a class="actionsLineButton rematch" :href="'/createPPFpage/' + gameId + '/'">{{ t("Offer a rematch") }}</a>
		</header>
		<p v-if="view.flags.nationBuilding">{{ t("Ranked by victory points, then military stars, then rupees.") }}</p>
		<div class="standings">
			<article v-for="standing in standings()" :key="standing.seat" class="standing" :class="{ winner: view.winner === standing.seat }" :style="{ borderTopColor: seatColours[standing.seat] }">
				<h3>
					<span v-if="view.winner === standing.seat" class="crown" aria-hidden="true">♛</span>{{ standing.place }}. {{ playerName(standing.seat) }}
					<small v-if="standing.left || missing.includes(playerName(standing.seat))">({{ t("Left") }})</small>
				</h3>
				<p class="loyalty"><img :src="icons['faction-' + view.players[standing.seat].loyalty]" alt="" />{{ empireName(view.players[standing.seat].loyalty) }}</p>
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
	</section>
</template>

<style scoped>
.gameOver { width: min(100%, 1100px); margin-inline: auto; padding: 10px 14px; border: 1px solid #b9a978; border-radius: 6px; background: #f7f0dd; box-shadow: 0 2px 8px #0003; font-family: Georgia, "Times New Roman", serif; }
header { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 14px; margin-bottom: 10px; }
h2 { margin: 0; font-size: 20px; font-variant: small-caps; letter-spacing: .04em; }
.headline { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin: 0; font-size: 17px; }
.empire { display: inline-flex; align-items: center; gap: 5px; padding: 2px 12px 2px 4px; border-radius: 999px; color: #fff; font-variant: small-caps; font-weight: 600; box-shadow: 0 1px 2px #0006; }
.empire img { width: 22px; height: 22px; }
.reason { font-variant: small-caps; color: #56636c; }
.rematch { margin: 0 0 0 auto; text-decoration: none; }
.standings { display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 10px; }
.standing { padding: 6px 10px 8px; border-top: 5px solid; border-radius: 6px; background: #fffdf5; box-shadow: 0 1px 3px #0004; }
.standing.winner { background: #fff6cf; box-shadow: 0 0 0 2px #d4a514, 0 2px 6px #0004; }
h3 { margin: 0; font-size: 17px; }
.crown { color: #c08a00; margin-right: 4px; }
.loyalty { display: flex; align-items: center; gap: 5px; margin: 2px 0 6px; font-variant: small-caps; color: #444; }
.loyalty img { width: 20px; height: 20px; }
ul { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 14px; margin: 0; padding: 0; list-style: none; font: 600 15px Arial, sans-serif; }
li { display: inline-flex; align-items: center; gap: 4px; }
li i { width: 11px; height: 15px; border-radius: 2px; box-shadow: 0 0 0 1px #0005; }
.suit { width: 20px; height: 20px; }
</style>
