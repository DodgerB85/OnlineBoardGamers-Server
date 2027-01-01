<script setup>
// What an action would cost, from a dry run of the engine; or why it is refused. Shown before the player confirms.
import { computed } from 'vue'
import { t } from '../i18n'
import { useModelStore } from '../stores/NTRstore'
import { errorText, sideKey, sideOfPlayer, sideOfSeat } from '../js/NTRui'

defineProps({ preview: { type: Object, default: null } })

const store = useModelStore()
const state = computed(() => store.engineState)
const side = (seat) => {
  const key = sideKey(sideOfSeat(state.value, seat))
  return key ? t('map.' + key) : ''
}
const sidePlayer = (playerId) => {
  const key = sideKey(sideOfPlayer(state.value, playerId))
  return key ? t('map.' + key) : ''
}
</script>

<template>
  <div v-if="preview" class="preview">
    <div v-if="!preview.ok" class="problem" role="alert">{{ errorText(preview.error, t) }}</div>
    <template v-else>
      <div v-for="(penalty, i) in preview.penalties" :key="'p' + i" class="cost">
        {{ t('cost.' + penalty.kind) }}: {{ sidePlayer(penalty.playerId) }} −{{ penalty.moraleLost }} {{ t('cost.morale') }}
      </div>
      <div v-if="preview.moraleDelta.some((delta) => delta !== 0)" class="cost">
        {{ t('cost.total') }}:
        <span v-for="(delta, seat) in preview.moraleDelta" :key="seat">
          <template v-if="delta !== 0">{{ side(seat) }} {{ delta > 0 ? '+' : '' }}{{ delta }} {{ t('cost.morale') }}. </template>
        </span>
      </div>
      <div v-if="preview.initialResult !== undefined" class="result">{{ t('cost.initial') }}: {{ preview.initialResult }}</div>
    </template>
  </div>
</template>

<style scoped>
.preview { margin: 6px 0; font-size: 0.8rem; text-align: left; }
.problem { padding: 4px 6px; background: #fdecea; color: #c0392b; border-radius: 4px; }
.cost { color: #8e5400; }
.result { color: #333; }
</style>
