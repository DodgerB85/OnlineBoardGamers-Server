<script setup>
/**
 * The enlarged copy shown by useZoomPreview (see js/ROWzoom.js). Teleported to
 * <body> so no clipping container or board edge can crop it.
 */
defineProps({
	zoom: { type: Object, default: null }, // { left, top, width, height, pinned } or null
	img: { type: String, default: "" },
	/** Sit above fixed panels such as history (z-index 9999). */
	onTop: { type: Boolean, default: false },
})
defineEmits(["close"])
</script>

<template>
	<Teleport to="body">
		<!-- A pinned zoom takes one tap or click anywhere to close; the layer also
		     swallows that gesture so it cannot hit a target underneath. -->
		<div v-if="zoom?.pinned" class="zoomOverlayBackdrop" :class="{ zoomOnTopBackdrop: onTop }" @pointerup="$emit('close')"></div>
		<Transition name="zoomOverlay">
			<div v-if="zoom" class="zoomOverlay" :class="{ zoomOnTop: onTop }" :style="{ left: zoom.left + 'px', top: zoom.top + 'px', width: zoom.width + 'px', height: zoom.height + 'px' }">
				<img :src="img" alt="" />
				<slot />
			</div>
		</Transition>
	</Teleport>
</template>

<style scoped>
.zoomOverlay { position: fixed; z-index: 30; border: 1px solid #ffffff; border-radius: 8px; box-shadow: 0 6px 18px rgb(0, 0, 0, 0.55); pointer-events: none; }
.zoomOverlay img { width: 100%; height: 100%; border-radius: 7px; object-fit: contain; display: block; }
.zoomOverlay-enter-active, .zoomOverlay-leave-active { transition: transform 150ms ease-out, opacity 150ms ease-out; }
.zoomOverlay-enter-from, .zoomOverlay-leave-to { transform: scale(0.5); opacity: 0; }
.zoomOverlayBackdrop { position: fixed; inset: 0; z-index: 29; cursor: pointer; }
.zoomOverlay.zoomOnTop { z-index: 10001; }
.zoomOverlayBackdrop.zoomOnTopBackdrop { z-index: 10000; }
</style>
