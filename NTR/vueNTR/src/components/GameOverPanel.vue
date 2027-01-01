<script setup>
// Finished-game summary: who won, why, and both armies' final morale.
import { computed } from 'vue'
import { useModelStore } from '../stores/NTRstore'
import { t } from '../i18n'
import * as view from '../js/NTRview'
import { sideKey, sideOfSeat } from '../js/NTRui'
import { winnerSeatsOf } from '../js/NTRsave'

const store = useModelStore()
const state = computed(() => store.engineState)
const winnerSeats = computed(() => {
  if (store.winnerSeats?.length) return store.winnerSeats.map(Number)
  if (state.value?.winningPlayerIds?.length) return winnerSeatsOf(state.value)
  if (store.victory?.winner) {
    return store.players.map((_, seat) => seat).filter((seat) => sideKey(sideOfSeat(state.value, seat)) === store.victory.winner)
  }
  return []
})
const winnerNames = computed(() => winnerSeats.value.map((seat) => store.players[seat]?.name).filter(Boolean))
const kind = computed(() => state.value?.victory ?? (store.finishedGame ? 'resignation' : null))
const rows = computed(() => {
  return store.players.map((_, seat) => {
    const side = sideKey(sideOfSeat(state.value, seat))
    const enginePlayer = state.value?.players?.find((player) => player.side === sideOfSeat(state.value, seat))
    return {
      seat,
      side,
      name: store.players[seat]?.name ?? store.playerNames[seat] ?? '',
      morale: enginePlayer?.morale ?? (side ? store.board.morale[side] : 0) ?? 0,
      lost: enginePlayer?.moraleLost ?? 0,
      winner: winnerSeats.value.includes(seat),
    }
  })
})
</script>

<template>
  <div class="gameOverPanel">
    <p v-if="winnerNames.length" class="winnerLine">{{ t('victory.winner', { name: winnerNames.join(', ') }) }}</p>
    <p v-if="kind" class="kindLine">{{ t('victory.' + kind) }}</p>
    <div class="results">
      <div v-for="row in rows" :key="row.seat" class="resultRow" :class="{ winner: row.winner }">
        <span class="sideChip" :style="{ backgroundColor: row.side ? view.getMoraleColor(row.side) : '#95a5a6' }"></span>
        <div class="who">
          <b>{{ row.name }}</b>
          <span>{{ row.side ? t('map.' + row.side) : t('player.choosingSides') }}<template v-if="row.winner"> · {{ t('victory.winnerBadge') }}</template></span>
        </div>
        <div v-if="row.side" class="morale">
          <span class="label">{{ t('player.' + row.side + 'Morale') }}</span>
          <b>{{ row.morale }}</b>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.gameOverPanel { text-align: left; }
.winnerLine { margin: 0 0 4px; font-size: 18px; font-weight: bold; color: #1c1c1c; }
.kindLine { margin: 0 0 10px; color: #555; }
.results { display: flex; flex-direction: column; gap: 8px; }
.resultRow { display: flex; align-items: center; gap: 8px; padding: 6px 8px; border: 1px solid #c4b894; border-radius: 4px; background: #fffdf4; }
.resultRow.winner { border-color: #2e7d32; box-shadow: inset 0 0 0 1px #2e7d32; }
.sideChip { width: 14px; height: 14px; border: 1px solid #1c1c1c; border-radius: 50%; flex: none; }
.who { display: flex; flex-direction: column; min-width: 0; flex: 1; }
.who span { color: #666; font-size: 12px; }
.morale { display: flex; flex-direction: column; align-items: flex-end; }
.morale .label { color: #666; font-size: 11px; }
.morale b { font-size: 18px; }
</style>
