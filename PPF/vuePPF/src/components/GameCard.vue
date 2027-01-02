<script setup>
import { computed } from "vue";
import { cardArt } from "../art.js";
import { actionTiles } from "../actionTiles.js";
import { blockReason, readable, seatColours } from "../labels.js";
import { t } from "../protocol.js";
import UnitMark from "./UnitMark.vue";

const props = defineProps({ card: Object, spies: Object, rupees: Number, playerName: Function, legal: Boolean, glow: Boolean,
	targets: Map, blocked: Object, movingZone: String, movingSeat: Number, unitArt: { type: String, default: "icons" } });
const emit = defineEmits(["peek", "pick"]);
const label = computed(() => [
	props.card.number == null ? props.card.name : `${props.card.name} (#${props.card.number})`,
	props.card.effectiveRank && props.card.effectiveRank !== props.card.rank ? `${t("Effective rank")} · ${props.card.effectiveRank}` : "",
	props.card.kind === "capability" && props.card.active != null ? (props.card.active ? t("Active") : t("Inactive")) : "",
].filter(Boolean).join(", "));
const zones = ["patriot", "center", "prize"];
// Printed action tiles to light (legal) or dim (blocked, with the reason) during the turn menu.
const tiles = computed(() => Object.entries(actionTiles(props.card)).flatMap(([action, [x, y]]) => {
	const key = `action:${props.card.id}:${action}`;
	const entry = props.targets?.get(key)?.[0];
	const reason = props.blocked?.[action];
	if (!entry && !reason) return [];
	return [{ key, legal: !!entry, label: entry?.label ?? `${readable(action)}: ${blockReason(reason)}`, style: { left: x + "%", top: y + "%", "--shift": -x + "%" } }];
}));
const spyKey = (zone, seat) => `spy:${props.card.id}:${zone}:${seat}`;
const zoneKey = (zone) => `zone:${props.card.id}:${zone}`;
const hasZones = computed(() => zones.some((zone) => props.targets?.has(zoneKey(zone))));
const spyLabel = (zone, seat, count) => `${props.playerName(seat)} · ${count} ${t("spies")} · ${readable(zone)}`;
</script>

<template>
	<div class="cardWrap" @mouseenter="emit('peek', card)" @mouseleave="emit('peek', null)">
		<component :is="legal ? 'button' : 'div'" class="gameCard" :class="{ legal, historyGlow: glow }" :data-target="`card:${card.id}`"
			:type="legal ? 'button' : undefined" :role="legal ? undefined : 'img'" :tabindex="legal ? undefined : -1"
			@click="legal && emit('pick', `card:${card.id}`)" @focus="emit('peek', card)" @blur="emit('peek', null)"
			:aria-label="label" :title="label">
			<img :src="cardArt(card)" alt="" loading="lazy" decoding="async" />
		</component>
		<button v-for="tile in tiles" :key="tile.key" type="button" class="actionTile" :class="tile.legal ? 'legalTarget' : 'blocked'" :style="tile.style"
			:aria-label="tile.label" :aria-disabled="!tile.legal" :title="tile.legal ? tile.label : undefined" @click="tile.legal && emit('pick', tile.key)"><span v-if="!tile.legal" class="blockedReason" aria-hidden="true">{{ tile.label }}</span></button>
		<div v-if="spies || hasZones" class="spies">
			<div v-for="zone in zones" :key="zone" class="spyZone" :class="zone">
				<template v-for="(count, seat) in spies?.[zone]" :key="seat">
					<component :is="targets?.has(spyKey(zone, seat)) ? 'button' : 'span'" v-if="count" class="spy"
						:class="{ legalTarget: targets?.has(spyKey(zone, seat)), moving: zone === movingZone && seat === movingSeat }"
						:type="targets?.has(spyKey(zone, seat)) ? 'button' : undefined" :role="targets?.has(spyKey(zone, seat)) ? undefined : 'img'"
						:aria-label="spyLabel(zone, seat, count)" :title="targets?.get(spyKey(zone, seat))?.[0].label ?? spyLabel(zone, seat, count)"
						@click.stop="emit('pick', targets?.has(spyKey(zone, seat)) ? spyKey(zone, seat) : `card:${card.id}`)">
						<UnitMark type="spy" :colour="seatColours[seat]" :unit-art="unitArt" :size="24" :count="count" />
					</component>
				</template>
				<button v-if="targets?.has(zoneKey(zone))" type="button" class="spy zoneSlot legalTarget" :aria-label="targets.get(zoneKey(zone))[0].label"
					:title="targets.get(zoneKey(zone))[0].label" @click.stop="emit('pick', zoneKey(zone))"></button>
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
.actionTile { position: absolute; width: 25%; height: 15%; padding: 0; border: 0; border-radius: 5px; background: none; transform: translate(-50%, -50%); }
.actionTile.legalTarget { box-shadow: 0 0 0 2px #f2c200, 0 0 7px 3px #f2c200; }
.actionTile.legalTarget:hover, .actionTile.legalTarget:focus-visible { background: #ffe14a59; }
.blockedReason { display: none; position: absolute; z-index: 20; bottom: calc(100% + 4px); left: 50%; width: 130px; transform: translateX(var(--shift)); padding: 5px 7px; border-radius: 5px; background: #252219; color: #fff; font: 12px/1.3 Arial, sans-serif; text-align: left; pointer-events: none; }
.actionTile.blocked:hover, .actionTile.blocked:focus { z-index: 20; }
.actionTile.blocked:hover .blockedReason, .actionTile.blocked:focus .blockedReason { display: block; }
.actionTile.blocked { background: #f7f0ddb0; cursor: help; }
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
.spy.legalTarget { position: relative; border-radius: 50%; background: #ffe14a; box-shadow: 0 0 0 4px #ffe14a, 0 0 0 5.5px #1a1a1a, 0 0 9px 7px #f2c200; }
.spy.legalTarget:hover, .spy.legalTarget:focus-visible { background: #fff6c2; }
.spy.moving { border-radius: 50%; outline: 3px dashed #16649a; outline-offset: 2px; }
.zoneSlot { width: 28px; height: 28px; border: 2px dashed #1a1a1a; opacity: .85; }
.spy + .spy { margin-right: -12px; }
.spy.legalTarget + .spy, .spy + .spy.legalTarget { margin-right: 6px; } /* clickable spies stand apart */
.onCard { position: absolute; right: 3px; bottom: 3px; font-size: 22px; }
.spy svg { display: block; width: 28px; height: 28px; filter: drop-shadow(0 1px 2px #000); }
</style>
