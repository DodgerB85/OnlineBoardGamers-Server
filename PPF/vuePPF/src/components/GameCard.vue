<script setup>
import { cardArt } from "../art.js";
import { readable, seatColours } from "../labels.js";
import { t } from "../protocol.js";

const props = defineProps({ card: Object, spies: Object, playerName: Function, legal: Boolean });
const emit = defineEmits(["inspect", "pick"]);
const label = `${props.card.name} (#${props.card.number})`;
const click = () => emit(props.legal ? "pick" : "inspect", props.card);
</script>

<template>
	<div class="cardWrap">
		<button type="button" class="gameCard" :class="{ legal }" :title="card.name" @click="click"
			:aria-label="`${legal ? '' : t('Inspect') + ' '}${label}`">
			<img :src="cardArt(card)" alt="" loading="lazy" decoding="async" />
		</button>
		<button v-if="legal" type="button" class="inspectBtn" :aria-label="`${t('Inspect')} ${label}`" :title="t('Inspect')" @click="$emit('inspect', card)">
			<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="6.5" cy="6.5" r="4.5" fill="none" stroke="currentColor" stroke-width="2" /><path d="M10 10l5 5" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" /></svg>
		</button>
		<div v-if="spies" class="spies">
			<template v-for="zone in ['center', 'patriot', 'prize']" :key="zone">
				<span v-for="(count, seat) in spies[zone]" v-show="count" :key="seat" class="spy" :class="zone"
					:title="`${playerName(seat)} · ${count} ${t('spies')} · ${readable(zone)}`">
					<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 2l7 3.5v8L10 18l-7-4.5v-8z" :fill="seatColours[seat]" stroke="#fff" stroke-width="1.5" stroke-linejoin="round" /><path d="M3 5.5L10 9l7-3.5M10 9v9" fill="none" stroke="#fff" stroke-width="1.2" /></svg>
					<b v-if="count > 1">{{ count }}</b>
				</span>
			</template>
		</div>
		<slot />
	</div>
</template>

<style scoped>
.cardWrap { position: relative; width: 100%; }
.gameCard { display: block; width: 100%; padding: 0; overflow: hidden; background: #f7f0dd; border: 1px solid #74644e; border-radius: 5px; cursor: zoom-in; }
.gameCard:hover { border-color: #145826; }
.gameCard.legal { cursor: pointer; border-color: #f2c200; box-shadow: 0 0 0 2px #f2c200, 0 0 8px 2px #f2c200; }
.gameCard img { width: 100%; aspect-ratio: 0.7; object-fit: cover; display: block; }
.inspectBtn { position: absolute; top: 2px; right: 2px; width: 20px; height: 20px; padding: 2px; border-radius: 50%; border: 1px solid #fff; background: #252219cc; color: #fff; cursor: zoom-in; }
.inspectBtn svg { display: block; width: 100%; height: 100%; }
.spies { position: absolute; inset: 0; pointer-events: none; }
.spy { position: absolute; bottom: 4px; width: 22%; min-width: 16px; max-width: 26px; pointer-events: auto; }
.spy.center { left: 40%; } .spy.patriot { left: 4%; } .spy.prize { right: 4%; }
.spy svg { display: block; width: 100%; filter: drop-shadow(0 0 1px #000); }
.spy b { position: absolute; inset: 40% 0 0; text-align: center; color: #fff; font-size: 11px; line-height: 1; text-shadow: 0 0 2px #000, 0 0 2px #000; }
</style>
