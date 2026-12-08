<script setup>
import { boardURL } from "../art.js";
import { empireColours, empireNames, empires, readable, seatColours } from "../labels.js";
import { t } from "../protocol.js";

const props = defineProps({ view: Object, zoom: Number, playerName: Function, targets: { type: Map, default: () => new Map() } });
const emit = defineEmits(["pick"]);

// Region circle centres on the supplied 2:1 board, in its artwork coordinates (circles are about 48 across the ring).
const regions = [[425, 125], [307, 355], [545, 355], [648, 125], [780, 355], [903, 122]];
// Road capsule centre and angle in degrees.
const roads = [[319, 224, -52], [492, 237, 55], [542, 120, 0], [412, 357, 0], [633, 258, -69], [668, 364, 0], [781, 120, 0], [873, 246, -65]];
// Faction wheel (top-left): three 120 degree sectors around its centre.
const wheel = { x: 95, y: 100, r: 72, start: [-90, 30, 150] };
const wheelOrder = ["russia", "afghan", "britain"];
const sector = (from) => {
	const point = (deg) => `${wheel.x + wheel.r * Math.cos(deg * Math.PI / 180)} ${wheel.y + wheel.r * Math.sin(deg * Math.PI / 180)}`;
	return `M${wheel.x} ${wheel.y} L${point(from)} A${wheel.r} ${wheel.r} 0 0 1 ${point(from + 120)} Z`;
};

const label = (key) => props.targets.get(key)?.map(({ label }) => label).join(", ");
const isTarget = (key) => props.targets.has(key);
const pick = (key) => isTarget(key) && emit("pick", key);
const hit = (key, name) => ({
	class: { hit: true, legalTarget: isTarget(key) },
	role: isTarget(key) ? "button" : undefined,
	tabindex: isTarget(key) ? 0 : undefined,
	"aria-label": isTarget(key) ? `${name}: ${label(key)}` : undefined,
});

// One piece per unit; stacks of more than 4 collapse to one shape with a count.
function pieces(counts, colours, names, noun, key) {
	return counts.flatMap((count, i) => count ? [{ count, colour: colours[i], key: key?.(i), title: `${names[i]} · ${noun}: ${count}` }] : []);
}
const seatNames = () => props.view.players.map((_, i) => props.playerName(i));
const tribeKey = (location, seat) => location.id === props.view.context?.location ? `attack:tribe:${seat}` : null;
const armyKey = (location) => location.id === props.view.context?.location ? "attack:army" : null;
const copies = (mark) => Array.from({ length: mark.count > 4 ? 1 : mark.count });
</script>

<template>
	<section class="boardSection" aria-labelledby="mapTitle">
		<h2 id="mapTitle">{{ t("Map") }}</h2>
		<div class="mapScroll">
			<svg class="map" viewBox="0 0 1000 500" :style="{ width: zoom + '%' }" role="img" :aria-label="t('Pax Pamir map')">
				<image :href="boardURL" width="1000" height="500" />
				<g class="regime">
					<rect x="121" y="305" width="84" height="34" rx="4" />
					<text x="163" y="322">{{ readable(view.regime) }}</text>
				</g>
				<path v-for="(empire, i) in wheelOrder" :key="empire" :d="sector(wheel.start[i])" v-bind="hit(`empire:${empire}`, empireNames()[empires.indexOf(empire)])"
					@click="pick(`empire:${empire}`)" @keydown.enter.prevent="pick(`empire:${empire}`)" @keydown.space.prevent="pick(`empire:${empire}`)">
					<title>{{ empireNames()[empires.indexOf(empire)] }}</title>
				</path>
				<g v-for="road in view.connections" :key="road.id" :transform="`translate(${roads[road.id][0]} ${roads[road.id][1]})`">
					<ellipse rx="40" ry="17" :transform="`rotate(${roads[road.id][2]})`" v-bind="hit(`connection:${road.id}`, `${view.locations[road.a].name} – ${view.locations[road.b].name}`)"
						@click="pick(`connection:${road.id}`)" @keydown.enter.prevent="pick(`connection:${road.id}`)" @keydown.space.prevent="pick(`connection:${road.id}`)">
						<title>{{ view.locations[road.a].name }} – {{ view.locations[road.b].name }}</title>
					</ellipse>
					<g :transform="`rotate(${roads[road.id][2]})`" class="pieces">
						<template v-for="(mark, row) in pieces(road.roads, empireColours, empireNames(), t('roads'))" :key="mark.title">
							<g :transform="`translate(0 ${(row - (pieces(road.roads, empireColours, empireNames(), t('roads')).length - 1) / 2) * 10})`">
								<title>{{ view.locations[road.a].name }} – {{ view.locations[road.b].name }} · {{ mark.title }}</title>
								<rect v-for="(_, n) in copies(mark)" :key="n" :x="-14 + n * 3" :y="-4 - n * 1.5" width="28" height="8" rx="4" :fill="mark.colour" class="piece" />
							</g>
						</template>
					</g>
				</g>
				<g v-for="location in view.locations" :key="location.id" :transform="`translate(${regions[location.id].join(' ')})`">
					<circle r="52" v-bind="hit(`location:${location.id}`, location.name)" @click="pick(`location:${location.id}`)"
						@keydown.enter.prevent="pick(`location:${location.id}`)" @keydown.space.prevent="pick(`location:${location.id}`)">
						<title>{{ location.name }}</title>
					</circle>
					<g v-for="([marks, row], rowIndex) in [
						[pieces(location.tribes, seatColours, seatNames(), t('tribes'), (seat) => tribeKey(location, seat)), 0],
						[pieces(location.armies, empireColours, empireNames(), t('armies'), () => armyKey(location)), 1],
					]" :key="rowIndex" :transform="`translate(0 ${12 + row * 24})`">
						<g v-for="(mark, i) in marks" :key="mark.title" class="pieceGroup" :class="{ legalTarget: isTarget(mark.key) }"
							:transform="`translate(${(i - (marks.length - 1) / 2) * 34} 0)`"
							:role="isTarget(mark.key) ? 'button' : undefined" :tabindex="isTarget(mark.key) ? 0 : undefined"
							:aria-label="isTarget(mark.key) ? `${location.name} · ${mark.title}: ${label(mark.key)}` : undefined"
							@click.stop="pick(mark.key)" @keydown.enter.prevent="pick(mark.key)" @keydown.space.prevent="pick(mark.key)">
							<title>{{ location.name }} · {{ mark.title }}</title>
							<rect class="halo" x="-17" y="-13" :width="34" height="26" rx="5" />
							<template v-for="(_, n) in copies(mark)" :key="n">
								<g v-if="rowIndex === 0" :transform="`translate(${(n - (copies(mark).length - 1) / 2) * 6} 0)`">
									<path d="M-5 -6 V6 A5 2.5 0 0 0 5 6 V-6 Z" :fill="mark.colour" class="piece" />
									<ellipse cy="-6" rx="5" ry="2.5" :fill="mark.colour" class="piece top" />
								</g>
								<path v-else :transform="`translate(${(n - (copies(mark).length - 1) / 2) * 6} 0)`" d="M-6 -7 H6 V3 L0 8 L-6 3 Z" :fill="mark.colour" class="piece" />
							</template>
							<text v-if="mark.count > 4" x="14" y="-6">×{{ mark.count }}</text>
						</g>
					</g>
				</g>
			</svg>
		</div>
		<div class="cylinderSupply" role="list" :aria-label="t('cylinders in supply')">
			<span v-for="(name, i) in empireNames()" :key="name" role="listitem" :title="`${name} · ${t('cylinders in supply')}: ${view.cylindersLeft[i]}`">
				<svg width="14" height="20" viewBox="-7 -10 14 20" aria-hidden="true">
					<path d="M-5 -6 V6 A5 2.5 0 0 0 5 6 V-6 Z" :fill="empireColours[i]" /><ellipse cy="-6" rx="5" ry="2.5" :fill="empireColours[i]" class="top" />
				</svg>
				{{ name }} {{ view.cylindersLeft[i] }}
			</span>
		</div>
	</section>
</template>

<style scoped>
.mapScroll { overflow: auto; background: #e8dabb; border: 1px solid #6f604b; }
.map { display: block; height: auto; margin: auto; }
.map text { fill: white; text-anchor: middle; dominant-baseline: central; font: bold 12px Arial, sans-serif; pointer-events: none; paint-order: stroke; stroke: #000a; stroke-width: 2px; }
.piece { stroke: #fff; stroke-width: 1; }
.piece.top { fill-opacity: .6; }
.hit { fill: #fff; fill-opacity: 0; stroke: none; pointer-events: none; }
.hit.legalTarget { fill: #ffe14a; fill-opacity: .35; stroke: #b88a00; stroke-width: 3; cursor: pointer; pointer-events: all; }
.hit.legalTarget:hover, .hit.legalTarget:focus { fill-opacity: .55; outline: none; }
.halo { fill: none; pointer-events: none; }
.pieceGroup.legalTarget { cursor: pointer; }
.pieceGroup.legalTarget .halo { fill: #ffe14a; fill-opacity: .55; stroke: #b88a00; stroke-width: 2; pointer-events: all; }
.pieceGroup:focus { outline: none; }
.regime rect { fill: #f3e7c9; stroke: #6f604b; stroke-width: 2; }
.map .regime text { fill: #24211b; stroke: none; font: bold 14px Georgia, serif; }
.cylinderSupply { display: flex; flex-wrap: wrap; gap: 4px 14px; margin-top: 6px; }
.cylinderSupply span { display: inline-flex; align-items: center; gap: 4px; }
.cylinderSupply .top { fill-opacity: .6; }
</style>
