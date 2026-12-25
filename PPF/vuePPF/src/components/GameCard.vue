<script setup>
import { computed } from "vue";
import { cardArt } from "../art.js";
import { readable, seatColours } from "../labels.js";
import { t } from "../protocol.js";
import UnitMark from "./UnitMark.vue";

const props = defineProps({ card: Object, spies: Object, rupees: Number, playerName: Function, legal: Boolean, glow: Boolean, unitArt: { type: String, default: "icons" } });
const emit = defineEmits(["peek", "pick"]);
const label = computed(() => [
	props.card.number == null ? props.card.name : `${props.card.name} (#${props.card.number})`,
	props.card.effectiveRank && props.card.effectiveRank !== props.card.rank ? `${t("Effective rank")} · ${props.card.effectiveRank}` : "",
	props.card.kind === "capability" && props.card.active != null ? (props.card.active ? t("Active") : t("Inactive")) : "",
].filter(Boolean).join(", "));
</script>

<template>
	<div class="cardWrap" @mouseenter="emit('peek', card)" @mouseleave="emit('peek', null)">
		<component :is="legal ? 'button' : 'div'" class="gameCard" :class="{ legal, historyGlow: glow }"
			:type="legal ? 'button' : undefined" :role="legal ? undefined : 'img'" :tabindex="legal ? undefined : -1"
			@click="legal && emit('pick', card)" @focus="emit('peek', card)" @blur="emit('peek', null)"
			:aria-label="label" :title="label">
			<img :src="cardArt(card)" alt="" loading="lazy" decoding="async" />
		</component>
		<div v-if="spies" class="spies">
			<div v-for="zone in ['patriot', 'center', 'prize']" :key="zone" class="spyZone" :class="zone">
				<template v-for="(count, seat) in spies[zone]" :key="seat">
					<button v-if="legal && count" type="button" class="spy" :aria-label="`${playerName(seat)} · ${count} ${t('spies')} · ${readable(zone)}`"
						:title="`${playerName(seat)} · ${count} ${t('spies')} · ${readable(zone)}`" @click.stop="emit('pick', card)">
						<UnitMark type="spy" :colour="seatColours[seat]" :unit-art="unitArt" :size="24" :count="count" />
					</button>
					<span v-else-if="count" class="spy" role="img" :aria-label="`${playerName(seat)} · ${count} ${t('spies')} · ${readable(zone)}`"
						:title="`${playerName(seat)} · ${count} ${t('spies')} · ${readable(zone)}`">
						<UnitMark type="spy" :colour="seatColours[seat]" :unit-art="unitArt" :size="24" :count="count" />
					</span>
				</template>
			</div>
		</div>
		<span v-if="rupees" class="rupee onCard" :title="t('Rupees on card')">{{ rupees }}</span>
		<slot />
	</div>
</template>

<style scoped>
.cardWrap { position: relative; width: 100%; }
.gameCard { display: block; width: 100%; padding: 0; overflow: hidden; background: #f7f0dd; border: 1px solid #74644e; border-radius: 5px; cursor: default; }
.gameCard:hover { border-color: #145826; }
.gameCard.legal { cursor: pointer; border-color: #f2c200; box-shadow: 0 0 0 2px #f2c200, 0 0 8px 2px #f2c200; }
.gameCard.historyGlow { border-color: #ffd700; box-shadow: 0 0 0 3px #ffd700, 0 0 12px #ffd700; animation: historyGlow 0.6s infinite alternate; }
@keyframes historyGlow { to { opacity: .35; } }
.gameCard img { width: 100%; aspect-ratio: 2 / 3; object-fit: cover; display: block; }
.spies { position: absolute; inset: 0; pointer-events: none; }
/* Percentages follow the printed card: patriot band on top, prize band (upside down) at the bottom, portrait between; the empire names stay visible. */
.spyZone { position: absolute; display: flex; flex-direction: row-reverse; transform: translateY(-50%); } /* the left spy sits on top, so every count badge (top right) shows */
.patriot { left: 30%; top: 5%; }
.center { left: 62%; top: 29%; transform: translate(-50%, -50%); }
.prize { right: 5%; top: 95%; }
.spy { pointer-events: auto; display: block; padding: 0; border: 0; background: none; font: inherit; color: inherit; line-height: 0; }
button.spy { cursor: pointer; }
.spy + .spy { margin-right: -12px; }
.onCard { position: absolute; right: 3px; bottom: 3px; font-size: 22px; }
.spy svg { display: block; width: 28px; height: 28px; filter: drop-shadow(0 1px 2px #000); }
</style>
