<script setup>
import GameCard from "./GameCard.vue";
import { backURL, cardArt, icons } from "../art.js";
import { empireColours, empireName, empireNames, empires, seatColours } from "../labels.js";
import { t } from "../protocol.js";
import { regionalLeader, tieReason } from "../regionalLeader.js";

const props = defineProps({ view: Object, playerName: Function, spies: Map, targets: Map, glow: { type: Array, default: () => [] }, slots: { type: Object, default: () => ({}) }, blocked: Object, movingSpy: Object, pendingLoyalty: { type: String, default: "" }, busy: Boolean, unitArt: { type: String, default: "icons" } });
const isGlow = (key) => props.glow?.includes(key);
defineEmits(["peek", "pick", "slot", "confirm", "undo"]);

const handLabel = (seat) => `${t("Hand")} · ${props.view.players[seat].hand.length ?? props.view.players[seat].hand} / ${limit(props.view.players[seat].handSize)}`;
const limit = (size) => size == null ? "∞" : size;
// Starting loyalties stay hidden until every seat has chosen.
const loyaltyLabel = (seat) => props.view.players[seat].loyalty ? empireName(props.view.players[seat].loyalty)
	: !props.view.loyaltyChoosers?.length ? t("Undecided") : props.view.loyaltyChoosers.includes(seat) ? t("Choosing…") : t("Chosen");

// Favor cards, in empire order: printed name and effect.
const favors = [
	[t("Imperial Investment"), t("Gain one rupee whenever a card with the Leveraged Impact icon is discarded.")],
	[t("European Arms"), t("You may discard one rupee to boost the rank of your attack by one, to a maximum of three, once per Campaign action.")],
	[t("The Support of the People"), t("Pay only one rupee for the rightmost market card of either row to move armies without roads during a Campaign action.")],
];
</script>

<template>
	<section class="courts" :aria-label="t('Player courts')">
		<article v-for="seat in view.turnOrder" :key="seat" class="court" :style="{ '--seat': seatColours[seat] }">
			<h2 :data-target="'player:' + seat" :class="{ legal: targets?.has('player:' + seat), historyGlow: isGlow('player:' + seat) }" :role="targets?.has('player:' + seat) ? 'button' : null" :tabindex="targets?.has('player:' + seat) ? 0 : null" :aria-label="targets?.get('player:' + seat)?.[0].label" @click="targets?.has('player:' + seat) && $emit('pick', 'player:' + seat)" @keydown.enter.prevent="targets?.has('player:' + seat) && $emit('pick', 'player:' + seat)" @keydown.space.prevent="targets?.has('player:' + seat) && $emit('pick', 'player:' + seat)">
				<span class="seatMarker" :style="{ backgroundColor: seatColours[seat] }" aria-hidden="true"></span>
				{{ playerName(seat) }}
			</h2>
			<div class="courtStats">
				<span v-if="view.flags.nationBuilding" class="chip">{{ t("Victory points") }} · {{ view.players[seat].vp }}</span>
				<span class="chip" :class="{ choosing: view.loyaltyChoosers?.includes(seat) }" :title="t('Loyalty') + ' · ' + loyaltyLabel(seat)" :aria-label="t('Loyalty') + ' · ' + loyaltyLabel(seat)" role="img">
					<img v-if="view.players[seat].loyalty" :src="icons['faction-' + view.players[seat].loyalty]" alt="" class="ico faction" />{{ loyaltyLabel(seat) }}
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
				<span class="chip" :title="t('Tableau')" :aria-label="t('Tableau') + ' ' + view.players[seat].tableau.length + ' / ' + limit(view.players[seat].tableauSize)" role="img">
					<img :src="icons['suit-political']" alt="" class="ico" />{{ view.players[seat].tableau.length }}/{{ limit(view.players[seat].tableauSize) }}
				</span>
				<span class="chip" :title="t('Hand')" :aria-label="t('Hand') + ' ' + (view.players[seat].hand.length ?? view.players[seat].hand) + ' / ' + limit(view.players[seat].handSize)" role="img">
					<img :src="icons['suit-intelligence']" alt="" class="ico" />{{ view.players[seat].hand.length ?? view.players[seat].hand }}/{{ limit(view.players[seat].handSize) }}
				</span>
			</div>
			<div class="courtStats">
				<span v-for="(name, i) in empireNames()" :key="name" class="chip" :title="name + ' ' + t('influence')" :aria-label="name + ' ' + t('influence') + ' ' + view.players[seat].influence[i]" role="img">
					<i class="badge" :style="{ background: empireColours[i] }"></i>{{ view.players[seat].influence[i] }}
				</span>
				<template v-for="(owned, i) in view.players[seat].gifts" :key="'g' + i">
					<button v-if="seat === view.decision?.player && targets?.has('gift:' + i)" type="button" class="gift legal" :class="{ historyGlow: isGlow('gift:' + i) }" :aria-label="targets.get('gift:' + i)[0].label" :title="targets.get('gift:' + i)[0].label" @click="$emit('pick', 'gift:' + i)">
						<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="8.5" fill="#fff" stroke="#333" stroke-width="1.5"/></svg>{{ view.giftCosts[i] }} ₹
					</button>
					<span v-else class="gift" :class="{ historyGlow: isGlow('gift:' + i) }" role="img" :title="t('Gifts') + ' · ' + view.giftCosts[i] + ' ₹'" :aria-label="t('Gifts') + ' · ' + view.giftCosts[i] + ' ₹' + (owned ? '' : ' –')">
						<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="8.5" :fill="owned ? seatColours[seat] : '#fff'" stroke="#333" stroke-width="1.5"/></svg>{{ view.giftCosts[i] }} ₹
					</span>
				</template>
			</div>
			<div v-if="view.locations.some((location) => regionalLeader(location, view.players) === seat)" class="courtStats">
				<template v-for="location in view.locations" :key="location.id">
					<span v-if="regionalLeader(location, view.players) === seat" class="ruled" :title="t('Most local units') + ' · ' + location.name">{{ location.name }}<small v-if="tieReason(location, view.players)"> · {{ tieReason(location, view.players) }}</small></span>
				</template>
			</div>
			<div v-if="!view.flags.nationBuilding && view.favor.some((holder) => holder === seat)" class="courtStats">
				<template v-for="(name, i) in empireNames()" :key="name">
					<span v-if="view.favor[i] === seat" class="favor" :style="{ background: empireColours[i] }" :title="t('Favor') + ' · ' + name + ': ' + favors[i][1]">{{ favors[i][0] }}</span>
				</template>
			</div>
			<div v-if="targets && seat === view.decision?.player && empires.some((e) => targets.has('empire:' + e))" class="courtStats">
				<button v-for="e in empires.filter((e) => targets.has('empire:' + e))" :key="e" type="button" class="chip legal" :aria-label="targets.get('empire:' + e)[0].label" :title="targets.get('empire:' + e)[0].label" @click="$emit('pick', 'empire:' + e)">
					<i class="badge" :style="{ background: empireColours[empires.indexOf(e)] }"></i>{{ empireName(e) }}<template v-if="view.context?.seatNumbers?.[e]"> · {{ t("Turn order") }} {{ view.context.seatNumbers[e] }}</template>
				</button>
			</div>
			<div v-if="pendingLoyalty && seat === view.decision?.player" class="courtStats">
				<span class="chip" role="status">
					<i class="badge" :style="{ background: empireColours[empires.indexOf(pendingLoyalty)] }"></i>{{ empireName(pendingLoyalty) }}<template v-if="view.context?.seatNumbers?.[pendingLoyalty]"> · {{ t("Turn order") }} {{ view.context.seatNumbers[pendingLoyalty] }}</template>
				</span>
				<button type="button" class="chip legal" :disabled="busy" @click="$emit('confirm')">{{ t("Confirm") }}</button>
				<button type="button" class="chip quiet" :disabled="busy" @click="$emit('undo')">{{ t("Undo") }}</button>
			</div>
			<div v-if="view.players[seat].tableau.length || (seat === view.decision?.player && (slots.left || slots.right))" class="cardFan">
				<div v-if="slots['left'] && seat === view.decision?.player"><button type="button" class="slot legal" :aria-label="slots.left.label" :title="slots.left.label" @click="$emit('slot', slots.left.option)"></button></div>
				<div v-for="card in view.players[seat].tableau" :key="card.id" :class="{ augmented: card.attachments?.length }" :style="{ '--n': card.attachments?.length }">
					<GameCard class="host" :card="card" :targets="targets" :blocked="blocked?.[card.id]" :spies="spies.get(card.id)"
						:moving-zone="movingSpy?.card === card.id ? movingSpy.zone : undefined" :moving-seat="movingSpy?.seat" :player-name="playerName" :legal="targets?.has('card:' + card.id)" :glow="isGlow('card:' + card.id)" :unit-art="unitArt" @pick="$emit('pick', $event)" @peek="$emit('peek', $event)" />
					<button v-for="(augment, i) in card.attachments" :key="augment.id" type="button" class="augment" :style="{ '--i': i + 1 }" :aria-label="augment.name" :title="augment.name"
						@mouseenter="$emit('peek', augment)" @mouseleave="$emit('peek', null)" @focus="$emit('peek', augment)" @blur="$emit('peek', null)"><img :src="cardArt(augment)" alt="" loading="lazy" decoding="async" /></button>
				</div>
				<div v-if="slots['right'] && seat === view.decision?.player"><button type="button" class="slot legal" :aria-label="slots.right.label" :title="slots.right.label" @click="$emit('slot', slots.right.option)"></button></div>
			</div>
			<template v-if="view.players[seat].capabilities?.length">
				<h3>{{ t("Capabilities") }}</h3>
				<div class="cardFan">
					<div v-for="card in view.players[seat].capabilities" :key="card.id" :class="{ sideways: card.active === false }">
						<GameCard :card="card" :legal="targets?.has('card:' + card.id)" :glow="isGlow('card:' + card.id)" @pick="$emit('pick', $event)" @peek="$emit('peek', $event)" />
					</div>
				</div>
			</template>
			<div v-if="view.players[seat].prisoners?.some(Boolean)" class="prisoners">
				<h3>{{ t("Prisoners") }}</h3>
				<span v-for="(count, owner) in view.players[seat].prisoners" v-show="count" :key="owner" class="chip">
					<span class="seatMarker" :style="{ backgroundColor: seatColours[owner] }" aria-hidden="true"></span>{{ playerName(owner) }} · {{ count }}
				</span>
			</div>
			<h3>
				<!-- open hands have no face-down cards to click, so the heading takes the request -->
				<button v-if="Array.isArray(view.players[seat].hand) && targets?.has('hand:' + seat)" type="button" class="handRequest legal" :data-target="'hand:' + seat" @click="$emit('pick', 'hand:' + seat)">{{ handLabel(seat) }}<span class="handHint">{{ targets.get('hand:' + seat)[0].label }}</span></button>
				<template v-else>{{ handLabel(seat) }}</template>
			</h3>
			<div v-if="Array.isArray(view.players[seat].hand)" class="cardFan">
				<div v-for="card in view.players[seat].hand" :key="card.id">
					<GameCard :card="card" :legal="targets?.has('card:' + card.id)" :glow="isGlow('card:' + card.id)" :unit-art="unitArt" @pick="$emit('pick', $event)" @peek="$emit('peek', $event)" />
				</div>
			</div>
			<component :is="targets?.has('hand:' + seat) ? 'button' : 'div'" v-else-if="view.players[seat].hand" class="hiddenHand" :class="{ 'handRequest legal': targets?.has('hand:' + seat) }"
				:type="targets?.has('hand:' + seat) ? 'button' : undefined" :data-target="'hand:' + seat" @click="targets?.has('hand:' + seat) && $emit('pick', 'hand:' + seat)">
				<img v-for="index in view.players[seat].hand" :key="index" :src="backURL" alt="" loading="lazy" />
				<span v-if="targets?.has('hand:' + seat)" class="handHint">{{ targets.get('hand:' + seat)[0].label }}</span>
			</component>
			<template v-if="view.players[seat].prizes.length">
				<h3>{{ t("Loyalty prizes") }}</h3>
				<div class="cardFan">
					<div v-for="card in view.players[seat].prizes" :key="card.id">
						<GameCard :card="card" :legal="targets?.has('card:' + card.id)" :glow="isGlow('card:' + card.id)" :unit-art="unitArt" @pick="$emit('pick', $event)" @peek="$emit('peek', $event)" />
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
.chip.choosing { font-style: italic; color: #56636c; }
.chip svg, .gift svg { width: 18px; height: 18px; }
.chip .rupee { font-size: 17px; }
.badge { width: 18px; height: 18px; border-radius: 50%; border: 1px solid #222; display: inline-block; }
.ico { width: 20px; height: 20px; object-fit: contain; }
.ruled { padding: 2px 10px; box-shadow: 0 1px 3px #0006; border-radius: 999px; background: #fffdf5; font: 600 14px/1.2 Georgia, "Times New Roman", serif; font-variant: small-caps; }
.ruled small { font: 12px Arial, sans-serif; font-variant: normal; }
.favor { padding: 3px 12px; border-radius: 999px; color: #fff; font: 600 15px/1.2 Georgia, "Times New Roman", serif; font-variant: small-caps; letter-spacing: .03em; box-shadow: 0 1px 2px #0006; }
.ico.faction { width: auto; height: 24px; border-radius: 2px; }
.gift { display: inline-flex; align-items: center; gap: 3px; font-size: 12px; }
button.chip, button.gift { background: none; font: inherit; padding: 1px 4px; cursor: pointer; }
.legal { outline: 3px solid gold; outline-offset: 1px; cursor: pointer; }
.quiet { outline: 2px solid #9aa4ab; outline-offset: 1px; }
.court h2.legal { background: #fff6c2; }
.handRequest { position: relative; padding: 3px; border: 0; border-radius: 3px; background: #fff6c2; color: inherit; font: inherit; }
.handRequest img:last-of-type { margin-right: 0; }
.handHint { display: none; position: absolute; z-index: 20; bottom: calc(100% + 5px); left: 0; width: 190px; padding: 5px 7px; border-radius: 5px; background: #252219; color: #fff; font: 12px/1.3 Arial, sans-serif; text-align: left; pointer-events: none; }
.handRequest:hover .handHint, .handRequest:focus-visible .handHint { display: block; }
.hiddenHand img { width: 29px; margin-right: 4px; border-radius: 2px; }
.court h3 { margin: 8px 0 4px; font-size: 14px; }
.augmented { position: relative; isolation: isolate; margin: calc(var(--n) * 22px) 0 0 calc(var(--n) * 22px); } /* room for the tucked corners */
.augmented .host { position: relative; z-index: 1; }
.augmented:hover, .augmented:focus-within { z-index: 2; } /* its reason bubble may cross the next card */
.augment { position: absolute; z-index: calc(-1 * var(--i)); left: calc(var(--i) * -22px); top: calc(var(--i) * -22px); width: 100%; padding: 0; border: 1px solid #74644e; border-radius: 5px; overflow: hidden; background: #f7f0dd; cursor: pointer; }
.augment img { display: block; width: 100%; aspect-ratio: 2 / 3; object-fit: cover; }
.cardFan > .sideways { position: relative; width: 180px; height: 120px; } /* inactive capabilities lie sideways, J7.3.1 */
.sideways > :deep(.cardWrap) { position: absolute; top: 0; left: 0; width: 120px; transform-origin: 0 0; transform: translateX(180px) rotate(90deg); }
.prisoners .chip { margin-right: 10px; }

.historyGlow { outline: 3px solid #ffd700; outline-offset: 1px; box-shadow: 0 0 10px 2px #ffd700; animation: historyGlow 0.6s infinite alternate; }
@keyframes historyGlow { to { opacity: .35; } }
</style>
