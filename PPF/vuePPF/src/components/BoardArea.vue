<script setup>
import { computed } from "vue";
import { boardURL, icons, regimeCard } from "../art.js";
import UnitMark from "./UnitMark.vue";
import { empireColours, empireNames, empires, readable, seatColours } from "../labels.js";
import { t } from "../protocol.js";
import { regionalLeader, tieReason } from "../regionalLeader.js";
import { armyAttackKey } from "../boardTargets.js";
import transcaopia from "../../../assets/cards/backs/transcaopia.webp?url";
import persia from "../../../assets/cards/backs/persia.webp?url";
import herat from "../../../assets/cards/backs/herat.webp?url";
import kabul from "../../../assets/cards/backs/kabul.webp?url";
import kandahar from "../../../assets/cards/backs/kandahar.webp?url";
import punjab from "../../../assets/cards/backs/punjab-map.webp?url";

const props = defineProps({ view: Object, zoom: Number, playerName: Function, cardMap: Boolean, unitArt: String, targets: { type: Map, default: () => new Map() }, glow: { type: Array, default: () => [] } });
const emit = defineEmits(["pick"]);

// Region circle centres on the supplied 2:1 board, in its artwork coordinates (circles are about 48 across the ring).
const regions = [[425.5, 123], [307.5, 361.5], [543.5, 362], [657.5, 124.5], [776.5, 361.5], [902, 124]];
// Road capsule centre and angle in degrees.
const roads = [[319, 224, -52], [492, 237, 55], [542, 118, 0], [423, 356, 10], [633, 258, -69], [660, 359, -10], [781, 120, 0], [873, 246, -65]];
const wheel = { x: 110.5, y: 102.5, r: 90, inner: 18, edges: [-90, 22.5, 157.5, 270] };
const wheelOrder = ["britain", "afghan", "russia"];
const cardRegions = [[425, 125], [330, 365], [560, 365], [655, 125], [790, 365], [885, 125]];
// Card names print at the top of these cards and at the bottom of the rest; pieces take the empty band at the opposite edge.
const nameAtTop = [true, false, false, true, false, true];
const mapCards = [transcaopia, persia, herat, kabul, kandahar, punjab];
// Join the printed route ends across the spaces between the cards.
const cardRoutes = [
	[386, 195, 385, 295], [463, 195, 493, 295], [525, 125, 555, 123], [430, 366, 460, 367],
	[607, 295, 606, 195], [660, 362, 690, 354], [755, 123, 785, 125], [841, 295, 835, 195],
];

function roadPosition(road) {
	if (!props.cardMap) return roads[road.id];
	const [ax, ay, bx, by] = cardRoutes[road.id];
	return [(ax + bx) / 2, (ay + by) / 2, Math.atan2(by - ay, bx - ax) * 180 / Math.PI];
}
const roadMarks = (road) => pieces(road.roads, empireColours, empireNames(), t("roads"), null, (empire) => `road:${road.id}:${empires[empire]}`);
// Step between parallel roads, in piece sizes: each art's drawn thickness plus a small gap.
const roadGap = { icons: 0.45, physical: 0.75, cards: 0.85 };
const roadSize = (road) => [30, 30, 26, 22][roadMarks(road).length];
const displayedRoads = computed(() => props.view.connections.map((road) => [road, ...roadPosition(road)]));

let drag = null;
let dragged = false;
function panStart(event) {
	dragged = false;
	if (event.pointerType !== "mouse" || event.button !== 0 || props.zoom <= 100) return;
	const box = event.currentTarget;
	drag = { box, x: event.clientX, y: event.clientY, left: box.scrollLeft, top: box.scrollTop, moved: false };
}
function panMove(event) {
	if (!drag) return;
	const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
	if (!drag.moved && Math.hypot(dx, dy) < 5) return;
	drag.moved = true;
	drag.box.classList.add("panning");
	drag.box.scrollLeft = drag.left - dx;
	drag.box.scrollTop = drag.top - dy;
}
function panEnd() {
	if (!drag) return;
	drag.box.classList.remove("panning");
	dragged = drag.moved;
	drag = null;
}
function preventPanClick(event) {
	if (dragged && event.detail) event.stopPropagation();
}
const sector = (i) => {
	const [from, to] = wheel.edges.slice(i, i + 2);
	const point = (deg, radius) => `${wheel.x + radius * Math.cos(deg * Math.PI / 180)} ${wheel.y + radius * Math.sin(deg * Math.PI / 180)}`;
	return `M${point(from, wheel.r)} A${wheel.r} ${wheel.r} 0 0 1 ${point(to, wheel.r)} L${point(to, wheel.inner)} A${wheel.inner} ${wheel.inner} 0 0 0 ${point(from, wheel.inner)} Z`;
};

const label = (key) => props.targets.get(key)?.map(({ label }) => label).join(", ");
const isTarget = (key) => props.targets.has(key);
const isGlow = (key) => props.glow.includes(key);
const pick = (key) => isTarget(key) && emit("pick", key);
const hit = (key, name) => ({
	class: { hit: true, legalTarget: isTarget(key), historyGlow: isGlow(key) },
	role: isTarget(key) ? "button" : undefined,
	tabindex: isTarget(key) ? 0 : undefined,
	"aria-label": isTarget(key) ? `${name}: ${label(key)}` : undefined,
	"data-target": key,
});
const pieceButton = ({ target, title }, place) => isTarget(target) ? {
	role: "button",
	tabindex: 0,
	"aria-label": `${place} · ${title}: ${label(target)}`,
	"data-target": target,
	onClick: (event) => { event.stopPropagation(); pick(target); },
	onKeydown: (event) => {
		if (event.key !== "Enter" && event.key !== " ") return;
		event.preventDefault();
		pick(target);
	},
} : {};

function pieces(counts, colours, names, noun, key, target) {
	return counts.flatMap((count, i) => count ? [{ count, colour: colours[i], key: key?.(i), target: target?.(i), title: `${names[i]} · ${noun}: ${count}` }] : []);
}
const supplyText = (name, i) => `${name} · ${t("cylinders in supply")}: ${props.view.cylindersLeft[i]}` +
	(props.view.flags.khyberKnives ? ` · ${t("Available force")} ${props.view.forcePools[i]} / ${props.view.forceLimits[i]}` : "");
const seatNames = () => props.view.players.map((_, i) => props.playerName(i));
// Two keys per pile: the exact target a player clicks, and the coarser one history rows glow.
const tribeKey = (location, seat) => location.id === props.view.context?.location ? `attack:tribe:${seat}` : null;

const displayedRegions = computed(() => props.view.locations.map((location) => {
	const tribes = pieces(location.tribes, seatColours, seatNames(), t("tribes"), (seat) => tribeKey(location, seat), (seat) => `tribe:${location.id}:${seat}`);
	const armies = pieces(location.armies, empireColours, empireNames(), t("armies"), (empire) => armyAttackKey(location.id, empires[empire], props.view.context), (empire) => `army:${location.id}:${empires[empire]}`);
	return {
		location,
		leader: regionalLeader(location, props.view.players),
		tie: tieReason(location, props.view.players),
		rows: [
			{ marks: tribes, type: "tribe", y: props.cardMap ? (nameAtTop[location.id] ? 38 : -60) : armies.length ? 6 : 20 },
			{ marks: armies, type: "army", y: props.cardMap ? (nameAtTop[location.id] ? 60 : -38) : tribes.length ? 36 : 20 },
		].map((row) => ({ ...row, size: props.cardMap ? Math.min(22, 170 / Math.max(1, row.marks.length)) : Math.min(34, 106 / Math.max(1, row.marks.length)) })),
	};
}));
</script>

<template>
	<section class="boardSection" aria-labelledby="mapTitle">
		<h2 id="mapTitle">{{ t("Map") }}</h2>
		<div class="mapScroll" :class="{ zoomed: zoom > 100 }" @pointerdown="panStart" @pointermove="panMove" @pointerup="panEnd" @pointerleave="panEnd" @pointercancel="panEnd" @click.capture="preventPanClick">
			<svg class="map" viewBox="0 0 1000 500" :style="{ width: zoom + '%' }" role="group" :aria-label="t('Pax Pamir map')">
				<defs>
					<clipPath id="factionWheelClip"><circle :cx="wheel.x" :cy="wheel.y" :r="wheel.r + 1" /></clipPath>
				</defs>
				<image :href="boardURL" width="1000" height="500" :clip-path="cardMap ? 'url(#factionWheelClip)' : null" />
				<template v-if="cardMap">
					<line v-for="([x1, y1, x2, y2], i) in cardRoutes" :key="i" :x1="x1" :y1="y1" :x2="x2" :y2="y2" stroke="#342e26" stroke-width="3" />
					<image v-for="(card, i) in mapCards" :key="card" :href="card" x="-70" y="-100" width="140" height="200" :transform="`translate(${cardRegions[i].join(' ')}) rotate(90)`" />
				</template>
				<image class="regime" tabindex="0" :aria-label="`${t('Current regime')} · ${readable(view.regime)}`" :href="regimeCard(view.regime)" :x="cardMap ? 70 : 122" y="223" width="81" height="116" preserveAspectRatio="xMidYMid meet">
					<title>{{ t("Current regime") }} · {{ readable(view.regime) }}</title>
				</image>
				<path v-for="(empire, i) in wheelOrder" :key="empire" :d="sector(i)" v-bind="hit(`empire:${empire}`, empireNames()[empires.indexOf(empire)])"
					@click="pick(`empire:${empire}`)" @keydown.enter.prevent="pick(`empire:${empire}`)" @keydown.space.prevent="pick(`empire:${empire}`)">
					<title>{{ label(`empire:${empire}`) || empireNames()[empires.indexOf(empire)] }}</title>
				</path>
				<g v-for="[road, x, y, angle] in displayedRoads" :key="road.id" :transform="`translate(${x} ${y}) rotate(${angle})`">
					<ellipse :rx="cardMap ? 22 : 40" ry="17" v-bind="hit(`connection:${road.id}`, `${view.locations[road.a].name} – ${view.locations[road.b].name}`)"
						@click="pick(`connection:${road.id}`)" @keydown.enter.prevent="pick(`connection:${road.id}`)" @keydown.space.prevent="pick(`connection:${road.id}`)">
						<title>{{ view.locations[road.a].name }} – {{ view.locations[road.b].name }}</title>
					</ellipse>
					<g class="pieces">
						<template v-for="(mark, row) in roadMarks(road)" :key="mark.title">
							<!-- several empires' roads lie side by side across the route, like parallel tracks -->
							<g class="pieceGroup" :class="{ legalTarget: isTarget(mark.target) }" v-bind="pieceButton(mark, `${view.locations[road.a].name} – ${view.locations[road.b].name}`)"
								:transform="`translate(0 ${(row - (roadMarks(road).length - 1) / 2) * roadSize(road) * roadGap[unitArt]})`">
								<title>{{ view.locations[road.a].name }} – {{ view.locations[road.b].name }} · {{ mark.title }}</title>
								<rect class="halo" :x="-roadSize(road) / 2 - 2" :y="-roadSize(road) * .3" :width="roadSize(road) + 4" :height="roadSize(road) * .6" rx="5" />
								<g :transform="`rotate(${-angle})`">
									<UnitMark type="road" :colour="mark.colour" :unit-art="unitArt" :count="mark.count" :size="roadSize(road)" :rotation="angle" :x="-roadSize(road) / 2" :y="-roadSize(road) / 2" />
								</g>
							</g>
						</template>
					</g>
				</g>
				<g v-for="{ location, leader, tie, rows } in displayedRegions" :key="location.id" :transform="`translate(${(cardMap ? cardRegions : regions)[location.id].join(' ')})`">
					<g v-if="leader != null" fill="none" stroke-linejoin="round" pointer-events="none">
						<path v-for="[width, stroke] in [[10, '#1c1c1c'], [5, seatColours[leader]]]" :key="width" :d="cardMap ? 'M-98 -68h196v136h-196z' : 'M-58 0a58 58 0 1 0 116 0a58 58 0 1 0 -116 0'" :transform="cardMap ? 'scale(1.08)' : null" :stroke="stroke" :stroke-width="width" />
					</g>
					<path :d="cardMap ? 'M-98 -68h196v136h-196z' : 'M-52 0a52 52 0 1 0 104 0a52 52 0 1 0 -104 0'" v-bind="hit(`location:${location.id}`, location.name)" @click="pick(`location:${location.id}`)"
						@keydown.enter.prevent="pick(`location:${location.id}`)" @keydown.space.prevent="pick(`location:${location.id}`)">
						<title>{{ location.name }}<template v-if="leader != null"> · {{ t("Most local units") }} · {{ playerName(leader) }}<template v-if="tie"> ({{ tie }})</template></template></title>
					</path>
					<g v-for="{ marks, type, y, size } in rows" :key="type" :transform="`translate(0 ${y})`">
						<g v-for="(mark, i) in marks" :key="mark.title" class="pieceGroup" :class="{ legalTarget: isTarget(mark.target), historyGlow: isGlow(mark.key) }"
							:transform="`translate(${(i - (marks.length - 1) / 2) * (size + 2)} 0)`"
							v-bind="pieceButton(mark, location.name)">
							<title>{{ location.name }} · {{ mark.title }}</title>
							<rect class="halo" :x="-size / 2 - 1" :y="-size / 2" :width="size + 2" :height="size" rx="5" />
							<UnitMark :type="type" :colour="mark.colour" :unit-art="unitArt" :count="mark.count" :size="size" :x="-size / 2" :y="-size / 2" />
						</g>
					</g>
				</g>
			</svg>
		</div>
		<div class="cylinderSupply" role="list" :aria-label="t('cylinders in supply')">
			<span v-for="(name, i) in empireNames()" :key="name" role="listitem" :title="supplyText(name, i)" :aria-label="supplyText(name, i)">
				<img :src="icons['faction-' + empires[i]]" alt="" class="faction" />
				<svg width="14" height="20" viewBox="-7 -10 14 20" aria-hidden="true">
					<path d="M-5 -6 V6 A5 2.5 0 0 0 5 6 V-6 Z" :fill="empireColours[i]" /><ellipse cy="-6" rx="5" ry="2.5" :fill="empireColours[i]" class="top" />
				</svg>
				{{ view.cylindersLeft[i] }}<template v-if="view.flags.khyberKnives"> · <img :src="icons['piece-army']" alt="" class="army" />{{ view.forcePools[i] }} / {{ view.forceLimits[i] }}</template>
			</span>
		</div>
	</section>
</template>

<style scoped>
.mapScroll { overflow: auto; max-height: calc(100dvh - 150px); background: #e8dabb; border: 1px solid #6f604b; }
.mapScroll.zoomed { cursor: grab; }
.mapScroll.panning { cursor: grabbing; user-select: none; }
.map { display: block; height: auto; margin: auto; }
.regime { transform-box: fill-box; transform-origin: center; }
.regime:hover, .regime:focus { transform: scale(1.7); }
.map text { fill: white; text-anchor: middle; dominant-baseline: central; font: bold 12px Arial, sans-serif; pointer-events: none; paint-order: stroke; stroke: #000a; stroke-width: 2px; }
.pieces, .pieceGroup { pointer-events: none; }
.hit { fill: #fff; fill-opacity: 0; stroke: none; pointer-events: none; }
.hit.legalTarget { fill: #ffe14a; fill-opacity: .35; stroke: #b88a00; stroke-width: 3; cursor: pointer; pointer-events: all; }
.hit.historyGlow { fill: #ffe14a; fill-opacity: .3; stroke: #ffd700; stroke-width: 4; pointer-events: none; animation: historyGlow 0.6s infinite alternate; }
.hit.historyGlow.legalTarget { pointer-events: all; }
.pieceGroup.historyGlow .halo { fill: #ffd700; fill-opacity: .55; stroke: #ffd700; stroke-width: 3; animation: historyGlow 0.6s infinite alternate; }
@keyframes historyGlow { to { opacity: .3; } }
.hit.legalTarget:hover, .hit.legalTarget:focus { fill-opacity: .55; outline: none; }
.halo { fill: none; pointer-events: none; }
.pieceGroup.legalTarget { cursor: pointer; pointer-events: all; }
.pieceGroup.legalTarget .halo { fill: #ffe14a; fill-opacity: .55; stroke: #b88a00; stroke-width: 2; pointer-events: all; }
.pieceGroup:focus { outline: none; }
.cylinderSupply { display: flex; flex-wrap: wrap; gap: 4px 14px; margin-top: 6px; }
.cylinderSupply span { display: inline-flex; align-items: center; gap: 4px; }
.cylinderSupply .faction, .cylinderSupply .army { width: 20px; height: 20px; }
.cylinderSupply .top { fill-opacity: .6; }
</style>
