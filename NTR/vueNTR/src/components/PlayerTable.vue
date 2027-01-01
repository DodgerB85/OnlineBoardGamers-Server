<script setup>
import { useModelStore } from '../stores/NTRstore'
import { t } from '../i18n'
import { STARTING_MORALE } from '../js/engine/pieces.js'
import { computed } from 'vue'
import { roundInfo, sideKey, sideOfSeat, startingMoraleOf } from '../js/NTRui'
import * as view from '../js/NTRview'

const store = useModelStore()
const state = computed(() => store.viewState)

const round = computed(() => (state.value ? roundInfo(state.value) : null))
const sideOf = (seat) => sideKey(sideOfSeat(state.value, seat))
const sideColor = (seat) => {
  const side = sideOf(seat)
  return side ? view.getMoraleColor(side) : '#95a5a6'
}
const moraleLabel = (seat) => (sideOf(seat) === 'allied' ? t('player.alliedMorale') : sideOf(seat) === 'french' ? t('player.frenchMorale') : '')

function getMoralePercent(seat) {
  const side = sideOf(seat)
  if (!side) return 0
  const start = startingMoraleOf(state.value, seat) || STARTING_MORALE[side === 'allied' ? 'Allied' : 'French']
  return Math.max(0, (store.board.morale[side] / start) * 100)
}
</script>

<template>
  <div id="playerTable" class="playerTable">
    <div v-if="round && !store.isGameOver" class="roundLine">{{ t('command.round', { number: round.number, total: round.total, label: round.label }) }}<span v-if="round.night"> · {{ t('command.night') }}</span></div>
    <div class="playerRow" v-for="(player, idx) in store.players" :key="idx" :class="['player' + idx, sideOf(idx), { acting: store.activeSeats.includes(idx) && !store.isGameOver }]">
      <div class="playerColor" :style="{ backgroundColor: sideColor(idx) }"></div>
      <div class="playerInfo">
        <div class="playerName">
          {{ player.name || player.username }}
          <span v-if="store.viewerSeat === idx" class="youBadge">{{ t('player.you') }}</span>
          <span v-if="player.username === 'NtrBot'" class="missingBadge">{{ t('player.missing') }}</span>
          <span v-if="store.activeSeats.includes(idx) && !store.isGameOver && store.viewerSeat !== idx" class="actingBadge">{{ t('player.acting') }}</span>
        </div>
        <div class="playerCorps">{{ sideOf(idx) ? t('map.' + sideOf(idx)) : t('player.choosingSides') }}</div>
      </div>
      <div v-if="sideOf(idx)" class="playerMorale" :class="sideOf(idx)">
        <div class="moraleLabel">{{ moraleLabel(idx) }}</div>
        <div class="moraleBar">
          <div class="moraleFill" :style="{ width: getMoralePercent(idx) + '%', backgroundColor: sideColor(idx) }"></div>
        </div>
        <div class="moraleValue">{{ store.board.morale[sideOf(idx)] }}</div>
      </div>
      <div v-else class="playerMorale pending">—</div>
    </div>

  </div>
</template>

<style scoped>
.roundLine { margin-bottom: 6px; padding-bottom: 4px; border-bottom: 1px solid #c4b894; font-weight: bold; }

.playerTable {
  background: #fff9e9;
  border: 1px solid #aa9b77;
  border-radius: 5px;
  padding: 12px;
  text-align: left;
  font-size: 16px;
  font-weight: 400;
}

.playerRow {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 6px 0;
  border-bottom: 1px solid #f0f0f0;
}

.playerRow:last-child { border-bottom: none; }

.playerColor {
  width: 12px;
  height: 12px;
  border-radius: 50%;
  flex-shrink: 0;
}

.playerInfo { flex: 1; min-width: 0; }
.playerName { font-weight: bold; color: #2c3e50; }
.playerCorps { font-size: 0.75rem; color: #7f8c8d; }

.youBadge { font-size: 0.65rem; background: #333; color: white; padding: 1px 4px; border-radius: 3px; margin-left: 6px; }
.actingBadge { font-size: 0.65rem; background: #2e7d32; color: white; padding: 1px 4px; border-radius: 3px; margin-left: 6px; }
.missingBadge { font-size: 0.65rem; background: #a40000; color: white; padding: 1px 4px; border-radius: 3px; margin-left: 6px; }
.acting { box-shadow: inset 3px 0 0 #2e7d32; padding-left: 6px; }

.playerMorale {
  text-align: right;
  min-width: 100px;
}

.moraleLabel { font-size: 0.7rem; color: #7f8c8d; margin-bottom: 2px; }
.moraleBar {
  height: 8px;
  background: #ecf0f1;
  border-radius: 4px;
  overflow: hidden;
  margin-bottom: 2px;
}
.moraleFill { height: 100%; transition: width 0.3s; }
.moraleValue { font-size: 0.7rem; color: #2c3e50; font-family: monospace; }

</style>