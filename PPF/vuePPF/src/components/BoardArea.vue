<script setup>
import { boardURL } from "../art.js";
import { empireColours, empireNames, readable, seatColours } from "../labels.js";
import { t } from "../protocol.js";

defineProps({ view: Object, zoom: Number, playerName: Function });

// Marker centers on the supplied 2:1 board, in its artwork coordinates.
const regions = [[425, 151], [306, 384], [544, 384], [658, 150], [776, 382], [900, 150]];
const roads = [[317, 218], [492, 235], [542, 116], [423, 353], [644, 248], [660, 360], [781, 120], [870, 251]];

function markers(counts, colours, names, label) {
	return counts.flatMap((count, i) => count ? [{ count, colour: colours[i], title: `${names[i]} · ${count} ${label}` }] : []);
}
</script>

<template>
	<section class="boardSection" aria-labelledby="mapTitle">
		<h2 id="mapTitle">{{ t("Map") }}</h2>
		<div class="mapScroll">
			<svg class="map" viewBox="0 0 1000 500" :style="{ width: zoom + '%' }" role="img" :aria-label="t('Pax Pamir map')">
				<image :href="boardURL" width="1000" height="500" />
				<g v-for="location in view.locations" :key="location.id" :transform="`translate(${regions[location.id].join(' ')})`">
					<g v-for="([counts, colours, names, label], row) in [
						[location.tribes, seatColours, view.players.map((_, i) => playerName(i)), t('tribes')],
						[location.armies, empireColours, empireNames(), t('armies')],
					]" :key="row" :transform="`translate(0 ${row * 23})`">
						<g v-for="(mark, i) in markers(counts, colours, names, label)" :key="mark.title"
							:transform="`translate(${(i - (counts.filter(Boolean).length - 1) / 2) * 21} 0)`">
							<title>{{ location.name }} · {{ mark.title }}</title>
							<circle v-if="row" r="10" :fill="mark.colour" />
							<rect v-else x="-10" y="-10" width="20" height="20" rx="2" :fill="mark.colour" />
							<text>{{ mark.count }}</text>
						</g>
					</g>
				</g>
				<g v-for="road in view.connections" :key="road.id" :transform="`translate(${roads[road.id].join(' ')})`">
					<g v-for="(mark, i) in markers(road.roads, empireColours, empireNames(), t('roads'))" :key="mark.title"
						:transform="`translate(${(i - (road.roads.filter(Boolean).length - 1) / 2) * 22} 0)`">
						<title>{{ view.locations[road.a].name }} – {{ view.locations[road.b].name }} · {{ mark.title }}</title>
						<rect x="-10" y="-8" width="20" height="16" rx="5" :fill="mark.colour" />
						<text>{{ mark.count }}</text>
					</g>
				</g>
				<foreignObject x="112" y="221" width="99" height="120">
					<div class="regimeTile">{{ readable(view.regime) }}</div>
				</foreignObject>
			</svg>
		</div>
		<details class="mapDetails">
			<summary>{{ t("Map pieces and supply") }}</summary>
			<ul>
				<li v-for="location in view.locations" :key="location.id">
					<strong>{{ location.name }}</strong>
					<span v-for="mark in [
						...markers(location.tribes, seatColours, view.players.map((_, i) => playerName(i)), t('tribes')),
						...markers(location.armies, empireColours, empireNames(), t('armies')),
					]" :key="mark.title"> · {{ mark.title }}</span>
				</li>
				<li v-for="road in view.connections.filter(({ roads }) => roads.some(Boolean))" :key="road.id">
					<strong>{{ view.locations[road.a].name }} – {{ view.locations[road.b].name }}</strong>
					<span v-for="mark in markers(road.roads, empireColours, empireNames(), t('roads'))" :key="mark.title"> · {{ mark.title }}</span>
				</li>
				<li v-for="(name, i) in empireNames()" :key="name">{{ name }} · {{ view.cylindersLeft[i] }} {{ t("cylinders in supply") }}</li>
			</ul>
		</details>
	</section>
</template>

<style scoped>
.mapScroll { overflow: auto; background: #e8dabb; border: 1px solid #6f604b; }
.map { display: block; height: auto; margin: auto; }
.map text { fill: white; text-anchor: middle; dominant-baseline: central; font: bold 13px Arial, sans-serif; pointer-events: none; }
.map rect, .map circle { stroke: #fff; stroke-width: 1; }
.mapDetails { margin-top: 8px; }
.regimeTile { margin-top: 86px; text-align: center; color: #24211b; font: bold 15px Georgia, serif; }
</style>
