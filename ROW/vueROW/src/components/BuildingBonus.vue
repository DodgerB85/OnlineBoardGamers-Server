<script setup>
defineProps({ bonus: { type: Object, required: true }, board: { type: String, required: true }, label: { type: String, required: true } })
const emit = defineEmits(["activate"])
</script>

<template>
	<g class="buildingBonus" :class="{ bonusActive: bonus.affordable }" :role="bonus.actions.length ? 'button' : undefined" :tabindex="bonus.actions.length ? 0 : undefined" :aria-label="label" @click.stop="emit('activate')" @keydown.enter.prevent="emit('activate')" @keydown.space.prevent="emit('activate')">
		<rect :x="bonus.x - 2" :y="bonus.y" :width="bonus.w + 4" :height="bonus.h" rx="2" fill="#faf8eb" stroke="#6e6759" />
		<svg :x="bonus.x" :y="bonus.y + 1" :width="bonus.w" :height="bonus.h - 2" :viewBox="`${bonus.crop.x} ${bonus.crop.y} ${bonus.crop.w} ${bonus.crop.h}`"><image :href="board" width="800" height="800" /></svg>
	</g>
</template>

<style scoped>
.buildingBonus { cursor: default; }
.bonusActive { cursor: pointer; }
.bonusActive > rect { stroke: #13d344; stroke-width: 2px; }
</style>
