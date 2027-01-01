<script setup>
// What an action would cost, from a dry run of the engine; or why it is refused. Shown before the player confirms.
import { computed } from 'vue'
import { t } from '../i18n'
import { useModelStore } from '../stores/NTRstore'
import { errorText, faceGlyph, sideKey, sideOfPlayer } from '../js/NTRui'

defineProps({ preview: { type: Object, default: null } })

const faceList = (term) => (term.faces ?? []).map(faceGlyph).join(' ')
const signed = (value) => (value > 0 ? `+${value}` : String(value))

const store = useModelStore()
const state = computed(() => store.engineState)
const side = (index) => {
  const key = sideKey(state.value?.players?.[index]?.side)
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
      <div v-if="preview.account?.length" class="account">
        <div class="accountTitle">{{ t('attack.initialAccount') }}</div>
        <div v-for="(term, i) in preview.account" :key="'a' + i" class="accountLine">
          <span class="accountName">{{ t('account.' + term.kind) }}</span>
          <span v-if="term.faces?.length" class="accountFaces">{{ faceList(term) }}</span>
          <b class="accountValue">{{ signed(term.value) }}</b>
        </div>
      </div>
      <div v-if="preview.finalResult !== undefined" class="result finalResult">
        {{ t('attack.finalResult', { result: preview.finalResult }) }}
        <span v-if="preview.attackerWon !== undefined"> — {{ t(preview.attackerWon ? 'attack.attackerWins' : 'attack.defenderWins') }}</span>
      </div>
      <div v-if="preview.losses?.length" class="losses">
        <div class="lossTitle">{{ t('attack.lossBreakdown') }}</div>
        <div v-for="(loss, i) in preview.losses" :key="'loss' + i" class="lossLine">
          <span>{{ faceGlyph(loss.face) }}</span>
          <b>−{{ loss.steps }}</b>
        </div>
      </div>
    </template>
  </div>
</template>

<style scoped>
.preview { margin: 6px 0; font-size: 0.8rem; text-align: left; }
.problem { padding: 4px 6px; background: #fdecea; color: #c0392b; border-radius: 4px; }
.cost { color: #8e5400; }
.result { color: #333; margin-top: 3px; }
.finalResult { font-weight: bold; }
.account { margin: 4px 0; padding: 4px 6px; border: 1px solid #d5c8a8; border-radius: 4px; background: rgba(255, 255, 255, .55); }
.accountTitle { margin-bottom: 2px; font-weight: bold; color: #4d442f; }
.accountLine { display: flex; align-items: baseline; gap: 5px; padding: 1px 0; }
.accountName { flex: 1; }
.accountFaces { color: #5b533f; font-family: monospace; font-size: 0.8rem; }
.accountValue { min-width: 2em; text-align: right; font-variant-numeric: tabular-nums; }
.losses { margin: 4px 0; padding: 4px 6px; border: 1px solid #e0c5c1; border-radius: 4px; background: rgba(255, 255, 255, .55); }
.lossTitle { margin-bottom: 2px; font-weight: bold; color: #7a2c22; }
.lossLine { display: flex; align-items: baseline; gap: 6px; }
</style>
