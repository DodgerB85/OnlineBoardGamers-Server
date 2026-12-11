<script setup>
// The printed firm charter (back of the family board) with the firm's pieces where the rulebook puts them (p.42 example).
// Coordinates are in the charter art's landscape pixels (3202 x 1324), measured on the print.
import { familyPiece, firmCharter, token } from "../cardArt.js";
import { readable, seatColours } from "../labels.js";
import { t } from "../protocol.js";

const props = defineProps({ firm: Object, seat: Number, marker: String, playerName: Function });

const VALUE_X = (v) => 1103 + (Math.min(Math.max(v, 1), 10) - 1) * 154.6; // Value track spaces 1..10
const ACTIONS = { writer: 1998, officer: 2197, share: 2385, shipyard: 2610, workshop: 2809, luxury: 2986 }; // Family Action icons
const ship = (k) => [1120 + (k % 4) * 150, 690 + Math.floor(k / 4) * 140]; // Ships box, under its title
const share = (k) => 1720 + k * 75; // Shares box, max 10
</script>

<template>
	<svg class="charter" viewBox="0 0 3202 1324" role="img"
		:aria-label="`${t('Firm')} · ${t('Value')} ${firm.value} · ${t('London treasury')} £${firm.london} · ${t('India treasury')} £${firm.india} · ${t('Shares')} ${firm.shares.length} · ${t('Ships')} ${firm.ships.length}`">
		<image :href="firmCharter(seat)" width="1324" height="3202" transform="translate(3202 0) rotate(90)" />
		<rect :x="VALUE_X(firm.value) - 45" y="170" width="90" height="90" rx="8" :fill="seatColours[seat]" class="cube"><title>{{ t("Firm value") }}: {{ firm.value }}</title></rect>
		<g v-for="[x, y, n, name] in [[300, 1045, firm.london, t('London treasury')], [2780, 310, firm.india, t('India treasury')]]" :key="name">
			<title>{{ name }}: £{{ n }}</title>
			<rect :x="x - 120" :y="y - 75" width="240" height="150" rx="30" class="money" />
			<text :x="x" :y="y + 45" class="moneyText">£{{ n }}</text>
		</g>
		<image v-for="(s, k) in firm.ships" :key="`s${s}`" :href="token(`ship-${s}`)" :x="ship(k)[0] - 65" :y="ship(k)[1] - 65" width="130" height="130" />
		<image v-for="(owner, k) in firm.shares" :key="`h${k}`" :href="familyPiece(owner, 0)" :x="share(k) - 55" y="700" width="110" height="130">
			<title>{{ t("Share") }}: {{ playerName(owner) }}</title>
		</image>
		<circle v-if="ACTIONS[marker]" :cx="ACTIONS[marker]" cy="1140" r="85" :fill="seatColours[seat]" class="marker"><title>{{ t("Family action") }}: {{ readable(marker) }}</title></circle>
	</svg>
</template>

<style scoped>
.charter { display: block; width: 100%; height: auto; border-radius: 4px; }
.cube { stroke: #252219; stroke-width: 6; }
.money { fill: #fffc; stroke: #252219; stroke-width: 5; }
.moneyText { font: bold 120px Georgia, serif; text-anchor: middle; fill: #252219; }
.marker { fill-opacity: .55; stroke: #fff; stroke-width: 10; }
</style>
