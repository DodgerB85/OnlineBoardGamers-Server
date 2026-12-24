<script setup>
import { onMounted, ref, watch } from "vue"
import { artComposer } from "../js/UNDart.js"

const props = defineProps({
	kind: { type: String, default: "card" },
	id: { type: [String, Number], required: true },
	options: { type: Object, default: () => ({}) },
	suppressed: { type: Boolean, default: false },
})
const host = ref(null)
let drawToken = 0

async function draw() {
	const token = ++drawToken
	const composer = await artComposer()
	if (token !== drawToken || !host.value) return
	const options = { ...(props.options ?? {}) }
	if (props.suppressed) options.suppressed = true
	let node = null
	try {
		if (props.kind === "component") node = composer.component(String(props.id), options)
		else node = composer[props.kind](props.id, options)
	} catch (error) {
		console.error("Could not compose piece", props.kind, props.id, error)
		host.value.replaceChildren()
		return
	}
	if (!node) return
	node.removeAttribute("width")
	node.removeAttribute("height")
	node.style.width = "100%"
	node.style.height = "100%"
	node.style.display = "block"
	host.value.replaceChildren(node)
}

watch(() => [props.kind, props.id, JSON.stringify(props.options ?? {}), props.suppressed], () => void draw(), { deep: true })
onMounted(() => void draw())
</script>

<template>
	<div ref="host" class="pieceHost" aria-hidden="true"></div>
</template>

<style scoped>
.pieceHost { width: 100%; height: 100%; line-height: 0; }
.pieceHost :deep(svg) { display: block; width: 100%; height: 100%; }
</style>
