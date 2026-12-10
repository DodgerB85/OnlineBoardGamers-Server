<script setup>
import GameCard from "./GameCard.vue";
import { backURL, icons } from "../art.js";
import { empireColours, empireName, empireNames, empires, seatColours } from "../labels.js";
import { t } from "../protocol.js";
import { regionalLeader } from "../regionalLeader.js";

defineProps({ view: Object, playerName: Function, missing: Array, finished: Boolean, spies: Map, targets: Map, slots: { type: Object, default: () => ({}) }, unitArt: { type: String, default: "icons" } });
defineEmits(["peek", "pick", "slot"]);

function finishReason(reason) {
	return ({
		finalTopple: t("Final Topple"),
		supremacy: t("Supremacy"),
		resign: t("Resignation"),
		kickout: t("Kickout"),
	})[reason];
}
// Favor cards, in empire order: printed name and effect.
const favors = [
	[t("Imperial Investment"), t("Gain one rupee whenever a card with the Leveraged Impact icon is discarded.")],
	[t("European Arms"), t("You may discard one rupee to boost the rank of your attack by one, once per Campaign action.")],
	[t("The Support of the People"), t("Pay only one rupee for the rightmost market card of either row to move armies without roads during a Campaign action.")],
];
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
			<h2 :class="{ legal: targets?.has('player:' + seat) }" :role="targets?.has('player:' + seat) ? 'button' : null" :tabindex="targets?.has('player:' + seat) ? 0 : null" :aria-label="targets?.get('player:' + seat)?.[0].label" @click="targets?.has('player:' + seat) && $emit('pick', 'player:' + seat)" @keydown.enter="targets?.has('player:' + seat) && $emit('pick', 'player:' + seat)">
				<span class="seatMarker" :style="{ backgroundColor: seatColours[seat] }" aria-hidden="true"></span>
				{{ playerName(seat) }} <small v-if="missing.includes(playerName(seat))">({{ t("Left") }})</small>
			</h2>
			<div class="courtStats">
				<span class="chip" :title="t('Loyalty') + ' · ' + empireName(view.players[seat].loyalty)" :aria-label="t('Loyalty') + ' · ' + empireName(view.players[seat].loyalty)" role="img">
					<img :src="icons['faction-' + view.players[seat].loyalty]" alt="" class="ico faction" />{{ empireName(view.players[seat].loyalty) }}
				</span>
				<span class="chip" :title="t('Rupees')" :aria-label="t('Rupees') + ' ' + view.players[seat].rupees" role="img">
					<span class="rupee">{{ view.players[seat].rupees }}</span>
				</span>
				<span class="chip" :title="t('cubes in supply')" :aria-label="t('cubes in supply') + ' ' + view.players[seat].cubesLeft" role="img">
					<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="3" y="3" width="14" height="14" rx="2" :fill="seatColours[seat]" stroke="#222" stroke-width="1.2"/></svg>{{ view.players[seat].cubesLeft }}
				</span>
				<span class="chip" :title="t('military stars')" :aria-label="t('military stars') + ' ' + view.players[seat].militaryStars" role="img">
					<img :src="icons['suit-military']" alt="" class="ico" />{{ view.players[seat].militaryStars }}
				</span>
				<span class="chip" :title="t('tax shelter')" :aria-label="t('tax shelter') + ' ' + view.players[seat].taxShelter" role="img">
					<img :src="icons['suit-economic']" alt="" class="ico" />{{ view.players[seat].taxShelter }}
				</span>
				<span v-if="view.flags.badal" class="chip" :title="t('Badal')" :aria-label="t('Badal') + ' ' + view.badal[seat]" role="img">
					<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 15a4 4 0 010-8 5 5 0 019.5 1A3.5 3.5 0 0114 15z" fill="#aab" stroke="#445" stroke-width="1.2"/></svg>{{ view.badal[seat] }}
				</span>
				<span class="chip" :title="t('Tableau')" :aria-label="t('Tableau') + ' ' + view.players[seat].tableau.length + ' / ' + view.players[seat].tableauSize" role="img">
					<img :src="icons['suit-political']" alt="" class="ico" />{{ view.players[seat].tableau.length }}/{{ view.players[seat].tableauSize }}
				</span>
				<span class="chip" :title="t('Hand')" :aria-label="t('Hand') + ' ' + (view.players[seat].hand.length ?? view.players[seat].hand) + ' / ' + view.players[seat].handSize" role="img">
					<img :src="icons['suit-intelligence']" alt="" class="ico" />{{ view.players[seat].hand.length ?? view.players[seat].hand }}/{{ view.players[seat].handSize }}
				</span>
			</div>
			<div class="courtStats">
				<span v-for="(name, i) in empireNames()" :key="name" class="chip" :title="name + ' ' + t('influence')" :aria-label="name + ' ' + t('influence') + ' ' + view.players[seat].influence[i]" role="img">
					<i class="badge" :style="{ background: empireColours[i] }"></i>{{ view.players[seat].influence[i] }}
				</span>
				<template v-for="(owned, i) in view.players[seat].gifts" :key="'g' + i">
					<button v-if="targets?.has('gift:' + i)" type="button" class="gift legal" :aria-label="targets.get('gift:' + i)[0].label" :title="targets.get('gift:' + i)[0].label" @click="$emit('pick', 'gift:' + i)">
						<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="8.5" fill="#fff" stroke="#333" stroke-width="1.5"/></svg>{{ view.giftCosts[i] }} ₹
					</button>
					<span v-else class="gift" role="img" :title="t('Gifts') + ' · ' + view.giftCosts[i] + ' ₹'" :aria-label="t('Gifts') + ' · ' + view.giftCosts[i] + ' ₹' + (owned ? '' : ' –')">
						<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="8.5" :fill="owned ? seatColours[seat] : '#fff'" stroke="#333" stroke-width="1.5"/></svg>{{ view.giftCosts[i] }} ₹
					</span>
				</template>
			</div>
			<div v-if="view.locations.some((location) => regionalLeader(location, view.players) === seat)" class="courtStats">
				<template v-for="location in view.locations" :key="location.id">
					<span v-if="regionalLeader(location, view.players) === seat" class="ruled" :title="t('Most local units') + ' · ' + location.name">{{ location.name }}</span>
				</template>
			</div>
			<div v-if="view.favor.some((holder) => holder === seat)" class="courtStats">
				<template v-for="(name, i) in empireNames()" :key="name">
					<span v-if="view.favor[i] === seat" class="favor" :style="{ background: empireColours[i] }" :title="t('Favor') + ' · ' + name + ': ' + favors[i][1]">{{ favors[i][0] }}</span>
				</template>
			</div>
			<div v-if="targets && seat === view.decision?.player && empires.some((e) => targets.has('empire:' + e))" class="courtStats">
				<button v-for="e in empires.filter((e) => targets.has('empire:' + e))" :key="e" type="button" class="chip legal" :aria-label="targets.get('empire:' + e)[0].label" :title="targets.get('empire:' + e)[0].label" @click="$emit('pick', 'empire:' + e)">
					<i class="badge" :style="{ background: empireColours[empires.indexOf(e)] }"></i>{{ empireName(e) }}<template v-if="view.context?.seatNumbers?.[e]"> · {{ t("Turn order") }} {{ view.context.seatNumbers[e] }}</template>
				</button>
			</div>
			<div v-if="view.players[seat].tableau.length || (seat === view.decision?.player && (slots.left || slots.right))" class="cardFan">
				<div v-if="slots['left'] && seat === view.decision?.player"><button type="button" class="slot legal" :aria-label="slots.left.label" :title="slots.left.label" @click="$emit('slot', slots.left.option)"></button></div>
				<div v-for="card in view.players[seat].tableau" :key="card.id">
					<GameCard :card="card" :spies="spies.get(card.id)" :player-name="playerName" :legal="targets?.has('card:' + card.id)" :unit-art="unitArt" @pick="$emit('pick', 'card:' + $event.id)" @peek="$emit('peek', $event)" />
				</div>
				<div v-if="slots['right'] && seat === view.decision?.player"><button type="button" class="slot legal" :aria-label="slots.right.label" :title="slots.right.label" @click="$emit('slot', slots.right.option)"></button></div>
			</div>
			<h3>{{ t("Hand") }} · {{ view.players[seat].hand.length ?? view.players[seat].hand }} / {{ view.players[seat].handSize }}</h3>
			<div v-if="Array.isArray(view.players[seat].hand)" class="cardFan">
				<div v-for="card in view.players[seat].hand" :key="card.id">
					<GameCard :card="card" :legal="targets?.has('card:' + card.id)" :unit-art="unitArt" @pick="$emit('pick', 'card:' + $event.id)" @peek="$emit('peek', $event)" />
				</div>
			</div>
			<div v-else-if="view.players[seat].hand" class="hiddenHand">
				<img v-for="index in view.players[seat].hand" :key="index" :src="backURL" alt="" loading="lazy" />
			</div>
			<template v-if="view.players[seat].prizes.length">
				<h3>{{ t("Loyalty prizes") }}</h3>
				<div class="cardFan">
					<div v-for="card in view.players[seat].prizes" :key="card.id">
						<GameCard :card="card" :legal="targets?.has('card:' + card.id)" :unit-art="unitArt" @pick="$emit('pick', 'card:' + $event.id)" @peek="$emit('peek', $event)" />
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
.cardFan > div { width: 120px; }
.slot { display: block; width: 100%; aspect-ratio: 5 / 7; background: #fff6c2; border: 0; padding: 0; }
.chip { display: inline-flex; align-items: center; gap: 3px; font-weight: 600; }
.chip svg, .gift svg { width: 18px; height: 18px; }
.chip .rupee { font-size: 17px; }
.badge { width: 18px; height: 18px; border-radius: 50%; border: 1px solid #222; display: inline-block; }
.ico { width: 20px; height: 20px; object-fit: contain; }
.ruled { padding: 2px 10px; box-shadow: 0 1px 3px #0006; border-radius: 999px; background: #fffdf5; font: 600 14px/1.2 Georgia, "Times New Roman", serif; font-variant: small-caps; }
.favor { padding: 3px 12px; border-radius: 999px; color: #fff; font: 600 15px/1.2 Georgia, "Times New Roman", serif; font-variant: small-caps; letter-spacing: .03em; box-shadow: 0 1px 2px #0006; }
.ico.faction { width: auto; height: 24px; border-radius: 2px; }
.gift { display: inline-flex; align-items: center; gap: 3px; font-size: 12px; }
button.chip, button.gift { background: none; font: inherit; padding: 1px 4px; cursor: pointer; }
.legal { outline: 3px solid gold; outline-offset: 1px; cursor: pointer; }
.court h2.legal { background: #fff6c2; }
.hiddenHand img { width: 29px; margin-right: 4px; border-radius: 2px; }
.court h3 { margin: 8px 0 4px; font-size: 14px; }
.result { background: lightgoldenrodyellow; padding: 10px 12px; overflow-x: auto; }
table { border-collapse: collapse; width: 100%; text-align: left; }
th, td { padding: 5px 8px; border-bottom: 1px solid #b2a877; }
.winner { background: lightgreen; }
</style>
