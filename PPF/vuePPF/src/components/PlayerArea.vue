<script setup>
import GameCard from "./GameCard.vue";
import { backURL } from "../art.js";
import { empireName, empireNames, seatColours } from "../labels.js";
import { t } from "../protocol.js";

defineProps({ view: Object, playerName: Function, missing: Array, finished: Boolean, spies: Map });
defineEmits(["inspect"]);

function finishReason(reason) {
	return ({
		finalTopple: t("Final Topple"),
		supremacy: t("Supremacy"),
		resign: t("Resignation"),
		kickout: t("Kickout"),
	})[reason];
}
</script>

<template>
	<section v-if="finished" class="result" aria-labelledby="resultsTitle">
		<h2 id="resultsTitle">{{ t("Game overview") }}</h2>
		<p v-if="view.winner != null"><strong>{{ t("Winner") }} · {{ playerName(view.winner) }}</strong>
			<span v-if="view.winningEmpire"> · {{ empireName(view.winningEmpire) }}</span>
			<span v-if="view.endReason"> · {{ finishReason(view.endReason) }}</span>
		</p>
		<table>
			<thead>
				<tr>
					<th scope="col">{{ t("Player") }}</th><th scope="col">{{ t("Loyalty") }}</th>
					<th v-for="name in empireNames()" :key="name" scope="col">{{ name }} {{ t("influence") }}</th>
					<th scope="col">{{ t("Rupees") }}</th><th scope="col">{{ t("Military stars") }}</th>
				</tr>
			</thead>
			<tbody>
				<tr v-for="(player, seat) in view.players" :key="seat" :class="{ winner: view.winner === seat }">
					<th scope="row">{{ playerName(seat) }} <small v-if="missing.includes(playerName(seat))">({{ t("Left") }})</small></th>
					<td>{{ empireName(player.loyalty) }}</td>
					<td v-for="(influence, i) in player.influence" :key="i">{{ influence }}</td>
					<td>{{ player.rupees }}</td><td>{{ player.militaryStars }}</td>
				</tr>
			</tbody>
		</table>
	</section>
	<section class="courts" :aria-label="t('Player courts')">
		<article v-for="seat in view.turnOrder" :key="seat" class="court" :style="{ '--seat': seatColours[seat] }">
			<h2>
				<span class="seatMarker" :style="{ backgroundColor: seatColours[seat] }" aria-hidden="true"></span>
				{{ playerName(seat) }} <small v-if="missing.includes(playerName(seat))">({{ t("Left") }})</small>
			</h2>
			<div class="courtStats">
				<strong>{{ empireName(view.players[seat].loyalty) }}</strong>
				<span>{{ view.players[seat].rupees }} ₹</span>
				<span>{{ view.players[seat].cubesLeft }} {{ t("cubes in supply") }}</span>
				<span>{{ view.players[seat].militaryStars }} {{ t("military stars") }}</span>
				<span>{{ view.players[seat].taxShelter }} {{ t("tax shelter") }}</span>
				<span v-if="view.flags.badal">{{ view.badal[seat] }} {{ t("Badal") }}</span>
			</div>
			<div class="courtStats">
				<span>{{ t("Influence") }} · {{ empireNames().map((name, i) => `${name} ${view.players[seat].influence[i]}`).join(" / ") }}</span>
				<span>{{ t("Gifts") }} · {{ view.players[seat].gifts.map((hasGift, i) => hasGift ? view.giftCosts[i] + " ₹" : "–").join(" / ") }}</span>
				<span>{{ t("Tableau") }} · {{ view.players[seat].tableau.length }} / {{ view.players[seat].tableauSize }}</span>
			</div>
			<div v-if="view.favor.some((holder) => holder === seat)" class="courtStats">
				{{ t("Favor") }} · {{ empireNames().filter((_, i) => view.favor[i] === seat).join(" / ") }}
			</div>
			<div v-if="view.players[seat].tableau.length" class="cardFan">
				<div v-for="card in view.players[seat].tableau" :key="card.id">
					<GameCard :card="card" :spies="spies.get(card.id)" :player-name="playerName" @inspect="$emit('inspect', $event)" />
				</div>
			</div>
			<h3>{{ t("Hand") }} · {{ view.players[seat].hand.length ?? view.players[seat].hand }} / {{ view.players[seat].handSize }}</h3>
			<div v-if="Array.isArray(view.players[seat].hand)" class="cardFan">
				<div v-for="card in view.players[seat].hand" :key="card.id">
					<GameCard :card="card" @inspect="$emit('inspect', $event)" />
				</div>
			</div>
			<div v-else-if="view.players[seat].hand" class="hiddenHand">
				<img v-for="index in view.players[seat].hand" :key="index" :src="backURL" alt="" loading="lazy" />
			</div>
			<template v-if="view.players[seat].prizes.length">
				<h3>{{ t("Loyalty prizes") }}</h3>
				<div class="cardFan">
					<div v-for="card in view.players[seat].prizes" :key="card.id">
						<GameCard :card="card" @inspect="$emit('inspect', $event)" />
					</div>
				</div>
			</template>
		</article>
	</section>
</template>

<style scoped>
.courts { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 340px), 1fr)); gap: 12px; }
.court { min-width: 0; border-top: 4px solid var(--seat); background: #edf5fc; padding: 10px 12px 12px; }
.courtStats { display: flex; flex-wrap: wrap; column-gap: 12px; row-gap: 2px; margin-bottom: 5px; font-size: 13px; }
.cardFan { display: flex; flex-wrap: wrap; align-items: flex-start; gap: 6px; }
.cardFan > div { width: 83px; }
.hiddenHand img { width: 29px; margin-right: 4px; border-radius: 2px; }
.court h3 { margin: 8px 0 4px; font-size: 14px; }
.result { background: lightgoldenrodyellow; padding: 10px 12px; overflow-x: auto; }
table { border-collapse: collapse; width: 100%; text-align: left; }
th, td { padding: 5px 8px; border-bottom: 1px solid #b2a877; }
.winner { background: lightgreen; }
</style>
