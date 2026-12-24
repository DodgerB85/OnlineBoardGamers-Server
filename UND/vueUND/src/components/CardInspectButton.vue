<script setup>
import { useI18n } from "vue-i18n"
import * as view from "../js/UNDview.js"
import { useModelStore } from "../stores/UNDstore.js"

const props = defineProps({ cardId: { type: String, required: true } })
const store = useModelStore()
const { t } = useI18n()
</script>

<template>
	<button type="button" class="inspectCard" :aria-label="t('und.controls.inspectCard', { card: view.cardRole(props.cardId) || view.cardName(props.cardId) })" :title="t('und.controls.inspectCard', { card: view.cardName(props.cardId) })" @click.stop="store.inspectedCard = props.cardId">
		<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10" cy="10" r="6" /><path d="m15 15 6 6" /></svg>
	</button>
</template>

<style scoped>
.inspectCard { display: block; width: 26px; height: 24px; padding: 3px; margin: 3px auto 0; border: 1px solid #7da5c1; border-radius: 4px; background: #fffdf4; color: #17384d; cursor: pointer; }
.inspectCard svg { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 2; }
.inspectCard:hover { background: lightgrey; }
.inspectCard:focus-visible { outline: 2px solid #177daf; outline-offset: 2px; }
</style>
