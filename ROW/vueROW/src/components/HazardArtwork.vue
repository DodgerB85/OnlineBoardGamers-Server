<script setup>
defineProps({ src: { type: String, required: true }, x: { type: Number, default: 0 }, y: { type: Number, default: 0 }, enlargedHand: Boolean })
</script>

<template>
	<g class="hazardArtwork">
		<image :href="src" :x="x" :y="y" width="33" height="39" />
		<!-- Enlarge the printed hand/card itself, keeping the original hazard artwork. -->
		<svg v-if="enlargedHand" :x="x + 1" :y="y + 6" width="28" height="29" viewBox="6.5 8 19 22">
			<image :href="src" width="33" height="39" />
		</svg>
	</g>
</template>
