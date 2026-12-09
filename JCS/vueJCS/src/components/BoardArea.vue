<script setup>
import { boardURL } from "../art.js";
import { t } from "../protocol.js";

// ponytail: board art only; pieces, orders and regions go on it in one SVG viewBox (URR/PPF MapArea) next.
defineProps({ view: Object, zoom: Number });
</script>

<template>
	<section class="boardSection" :aria-label="t('Board')">
		<div class="mapScroll">
			<img :src="boardURL" :alt="t('John Company board')" :style="{ width: zoom + '%' }" class="boardImage" />
		</div>
	</section>
</template>

<style scoped>
.mapScroll { overflow: auto; max-height: calc(100dvh - 180px); }
.boardImage { display: block; max-width: none; }
</style>
