<script setup>
import { computed, onMounted, onBeforeUnmount } from "vue"
import { useI18n } from "vue-i18n"
const props = defineProps({ preview: { type: Object, required: true } })
const emit = defineEmits(["close", "hold", "leave"])
const { t } = useI18n()
const style = computed(() => {
	const p = props.preview
	const width = Math.min(420, window.innerWidth - 24)
	const height = Math.min(340, width * p.rect.h / p.rect.w)
	return { width: `${width}px`, left: `${Math.max(12, Math.min(p.x + 18, window.innerWidth - width - 12))}px`, top: `${Math.max(12, Math.min(p.y + 18, window.innerHeight - height - 60))}px` }
})
function keydown(event) { if (event.key === "Escape") emit("close") }
onMounted(() => window.addEventListener("keydown", keydown))
onBeforeUnmount(() => window.removeEventListener("keydown", keydown))
</script>

<template>
	<Teleport to="body">
		<aside class="artworkPreview" :style="style" :aria-label="preview.label" @mouseenter="emit('hold')" @mouseleave="emit('leave')">
			<div class="previewHeader"><span>{{ preview.label }}</span><button type="button" @click="emit('close')">{{ t('panels.cancel') }}</button></div>
			<svg :viewBox="`${preview.rect.x} ${preview.rect.y} ${preview.rect.w} ${preview.rect.h}`" :style="{ aspectRatio: `${preview.rect.w} / ${preview.rect.h}`, maxHeight: '340px' }">
				<image :href="preview.href" :width="preview.sourceWidth" :height="preview.sourceHeight" />
				<image v-for="(image, i) in preview.images" :key="i" :href="image.href" :x="image.x" :y="image.y" :width="image.w" :height="image.h" />
				<circle v-for="(disc, i) in preview.circles" :key="'d' + i" :cx="disc.cx" :cy="disc.cy" r="11" :fill="disc.color" stroke="#222" stroke-width="1" />
				<text v-if="preview.points" :x="preview.points.x" :y="preview.points.y" fill="white" stroke="#222" stroke-width="1" paint-order="stroke" font-size="12" font-weight="bold">{{ preview.points.value }}</text>
			</svg>
		</aside>
	</Teleport>
</template>

<style scoped>
.artworkPreview { position: fixed; z-index: 10000; padding: 8px; border: 2px solid #f5e6bd; border-radius: 6px; background: #25231f; box-shadow: 0 8px 32px #0009; color: white; box-sizing: border-box; }
.previewHeader { display: flex; justify-content: space-between; align-items: center; gap: 12px; margin-bottom: 6px; font-size: 14px; }
.previewHeader button { cursor: pointer; }
.artworkPreview svg { display: block; width: 100%; }
</style>
