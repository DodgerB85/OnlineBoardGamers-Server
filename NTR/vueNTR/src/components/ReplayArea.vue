<script setup>
import { computed } from 'vue'
import { useModelStore } from '../stores/NTRstore'
import { t } from '../i18n'
import * as replay from '../js/NTRreplay'

const store = useModelStore()
const last = computed(() => store.actions.length)
// replayIndex counts the actions applied: 0 is the opening position, `last` the live one.
const shown = computed(() => (store.replayState ? store.replayIndex : last.value))
const action = computed(() => (shown.value > 0 ? t('history.actions.' + store.history[shown.value - 1]?.action) : ''))

</script>

<template>
	<div id="replayArea" :aria-label="t('replay.title')" v-if="store.viewSettings.showReplay">
		<b>{{ t("replay.title") }}</b>
		<button class="actionsLineButton" :disabled="shown <= 0" :aria-label="t('replay.first')" @click="replay.jumpTo(0)">|&lt;</button>
		<button class="actionsLineButton" :disabled="shown <= 0" @click="replay.performStep(-1)">&lt; {{ t("replay.prev") }}</button>
		<input :aria-label="t('replay.title')" type="range" min="0" :max="last" :value="shown" @input="replay.jumpTo(Number($event.target.value))" />
		<span>{{ shown }} / {{ last }}</span>
		<button class="actionsLineButton" :disabled="shown >= last" @click="replay.performStep(1)">{{ t("replay.next") }} &gt;</button>
		<button class="actionsLineButton" :disabled="shown >= last" :aria-label="t('replay.last')" @click="replay.jumpTo(last)">&gt;|</button>
		<button class="actionsLineButton" @click="store.viewSettings.showHistory = !store.viewSettings.showHistory">{{ t("topMenu.history") }}</button>
		<span class="replayStep">{{ shown === 0 ? t('replay.opening') : action }}</span>
	</div>
</template>

<style scoped>
#replayArea { position: sticky; top: 0; z-index: 5; display: flex; flex-wrap: wrap; justify-content: center; align-items: center; gap: 8px; background: #d4eafd; border: 1px solid black; padding: 8px; margin: 10px 12px 0; text-align: center; font-size: 16px; font-weight: 400; }
#replayArea input { width: min(300px, 35vw); }
.actionsLineButton { margin: 0; }
.replayStep { flex-basis: 100%; }
@media (max-width: 1050px) { .actionsLineButton, #replayArea input { min-height: 44px; box-sizing: border-box; } }
</style>
