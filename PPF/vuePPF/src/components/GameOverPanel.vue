<script setup>
import { icons } from "../art.js";
import { empireColours, empireName, empireNames, empires, seatColours } from "../labels.js";
import { t } from "../protocol.js";

const props = defineProps({ view: Object, playerName: Function, missing: Array, gameId: [Number, String] });

const reasons = { finalTopple: t("Final Topple"), supremacy: t("Supremacy"), resign: t("Resignation"), kickout: t("Kickout") };
// Winner first, then the rest in seat order.
const seats = () => props.view.players.map((_, seat) => seat).sort((a, b) => (b === props.view.winner) - (a === props.view.winner));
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
			<a class="actionsLineButton rematch" :href="'/createPPFpage/' + gameId + '/'">{{ t("Offer a rematch") }}</a>
		</header>
		<div class="standings">
			<article v-for="seat in seats()" :key="seat" class="standing" :class="{ winner: view.winner === seat }" :style="{ borderTopColor: seatColours[seat] }">
				<h3>
					<span v-if="view.winner === seat" class="crown" aria-hidden="true">♛</span>{{ playerName(seat) }}
					<small v-if="missing.includes(playerName(seat))">({{ t("Left") }})</small>
				</h3>
				<p class="loyalty"><img :src="icons['faction-' + view.players[seat].loyalty]" alt="" />{{ empireName(view.players[seat].loyalty) }}</p>
				<ul>
					<li v-for="(name, i) in empireNames()" :key="name" :title="name + ' ' + t('influence')">
						<i :style="{ background: empireColours[i] }"></i>{{ view.players[seat].influence[i] }}
					</li>
					<li :title="t('Rupees')"><span class="rupee">{{ view.players[seat].rupees }}</span></li>
					<li :title="t('Military stars')"><span class="star" aria-hidden="true">★</span>{{ view.players[seat].militaryStars }}</li>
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
.star { color: #c08a00; font-size: 17px; }
</style>
