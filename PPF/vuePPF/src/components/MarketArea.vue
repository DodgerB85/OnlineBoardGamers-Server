<script setup>
import GameCard from "./GameCard.vue";
import { backURL } from "../art.js";
import { empireName } from "../labels.js";
import { t } from "../protocol.js";

defineProps({ view: Object, targets: Map });
defineEmits(["inspect", "pick"]);
</script>

<template>
	<section aria-labelledby="marketTitle" class="marketSection">
		<h2 id="marketTitle">{{ t("Market") }}</h2>
		<div class="supply">
			<span class="pile" :title="t('Deck')"><span class="stack"><img :src="backURL" alt="" /></span>{{ t("Deck") }} · {{ view.deck }}</span>
			<span class="pile" :title="t('Discard')"><span class="stack dim"><img :src="backURL" alt="" /></span>{{ t("Discard") }} · {{ view.discard }}</span>
			<span :title="t('Topples left')">
				<svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><path d="M2 14l3-10 3 3 3-5 3 12z" fill="#8a3b2a" /></svg>{{ t("Topples left") }} · {{ view.topplesLeft }}
			</span>
			<span v-if="view.flags.badal">{{ t("Badal bank") }} · {{ view.badalBank }}</span>
			<span v-if="view.lastSupremacy">{{ t("Last supremacy") }} · {{ empireName(view.lastSupremacy) }}</span>
		</div>
		<div class="marketGrid">
			<span v-for="col in 6" :key="'cost' + col" class="rupee costHead" :title="t('Price')">{{ (col - 1) * (view.regime === 'military' ? 2 : 1) }}</span>
			<template v-for="(row, rowIndex) in view.market" :key="rowIndex">
				<div v-for="(slot, col) in row" :key="col" class="marketSlot">
					<GameCard v-if="slot" :card="slot.card" :legal="targets.has('card:' + slot.card.id)"
						@inspect="$emit('inspect', $event)" @pick="$emit('pick', 'card:' + $event.id)">
						<span v-if="slot.rupees" class="rupee onCard" :title="t('Rupees on card')">{{ slot.rupees }}</span>
						<span v-if="slot.blocked" class="blocked" :title="t('Blocked')"><svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6.5" fill="#b3261e" stroke="#fff" stroke-width="1.5" /><path d="M3.8 12.2l8.4-8.4" stroke="#fff" stroke-width="2" /></svg></span>
					</GameCard>
					<div v-else class="emptySlot" :aria-label="t('Empty market slot')">–</div>
				</div>
			</template>
		</div>
	</section>
</template>

<style scoped>
.pile, .supply > span { display: inline-flex; align-items: center; gap: 4px; }
.stack { display: inline-block; width: 18px; box-shadow: 2px 2px 0 #74644e, 4px 4px 0 #74644e; border-radius: 2px; margin-right: 4px; }
.stack.dim { opacity: .6; }
.stack img { width: 100%; aspect-ratio: .7; object-fit: cover; display: block; }
.ico { width: 14px; height: 14px; }
.costHead { justify-self: center; }
.onCard { position: absolute; right: 3px; bottom: 3px; font-size: 11px; }
.blocked { position: absolute; inset: 0; display: grid; place-items: center; background: #0007; border-radius: 5px; pointer-events: none; }
.blocked svg { width: 40%; }
</style>
