<script setup>
// What the bars on the map are: the units of the group last clicked (or of the selection), with their faces where the viewer may see them.
import { computed } from 'vue'
import { useModelStore } from '../stores/NTRstore'
import { t } from '../i18n'
import * as view from '../js/NTRview'
import { commanderDefinition } from '../js/engine/pieces.js'
import { localeName } from '../js/NTRui'

const store = useModelStore()
const pieces = computed(() => {
  const ids = store.inspected.length ? store.inspected : [store.selection.commanderId, ...store.selection.units].filter(Boolean)
  return ids.map((id) => store.board.units.find((piece) => piece.id === id)).filter(Boolean)
})
const where = computed(() => (pieces.value.length ? localeName(Number(pieces.value[0].locale)) : ''))

const describe = (piece) => {
  if (piece.kind === 'commander') return commanderDefinition(piece.id).name
  if (piece.type === '?') return t('inspector.hidden')
  const type = t('units.' + (piece.guard ? 'GUARD_INFANTRY' : piece.type.toUpperCase()))
  return `${type}, ${t('map.strength', { n: piece.strength })}`
}
const flags = (piece) => (piece.kind === 'commander' ? [] : [
  (piece.mine ? piece.seen : piece.type !== '?') && t('inspector.revealed'),
  piece.moved && t('map.moved'),
  piece.fixed && t('map.fixed'),
].filter(Boolean))
</script>

<template>
  <section id="inspector" class="inspectorPanel">
    <h3>{{ t('inspector.title') }}<span v-if="where"> · {{ where }}</span></h3>
    <p v-if="!pieces.length" class="inspectorEmpty">{{ t('inspector.empty') }}</p>
    <ul v-else class="pieceList">
      <li v-for="piece in pieces" :key="piece.id">
        <svg class="swatch" viewBox="-8 -30 16 60" aria-hidden="true"><rect x="-5" y="-28" width="10" height="56" rx="2" :fill="view.getMoraleColor(piece.side.toLowerCase())" /></svg>
        <span><b>{{ describe(piece) }}</b><span v-if="flags(piece).length"> · {{ flags(piece).join(' · ') }}</span></span>
      </li>
    </ul>
    <details class="legendBox">
      <summary>{{ t('inspector.marks') }}</summary>
    <ul class="legend">
      <li><svg viewBox="-8 -30 16 60" aria-hidden="true"><rect x="-5" y="-28" width="10" height="56" rx="2" class="barKey" /><circle cx="0" cy="-22" r="3.5" class="markMoved" /></svg>{{ t('map.moved') }}</li>
      <li><svg viewBox="-8 -30 16 60" aria-hidden="true"><rect x="-5" y="-28" width="10" height="56" rx="2" class="barKey" /><circle r="3.5" class="markRevealed" /></svg>{{ t('inspector.revealed') }}</li>
      <li><svg viewBox="-8 -30 16 60" aria-hidden="true"><rect x="-5" y="-28" width="10" height="56" rx="2" class="barKey" /><rect x="-5" y="19" width="10" height="9" rx="2" class="markFixed" /></svg>{{ t('map.fixed') }}</li>
    </ul>
    </details>
  </section>
</template>

<style scoped>
.inspectorPanel { box-sizing: border-box; padding: 12px; background: #fff9e9; border: 1px solid #aa9b77; border-radius: 5px; text-align: left; font-size: 16px; font-weight: 400; }
h3 { margin: 0 0 8px; padding-bottom: 8px; border-bottom: 1px solid #c4b894; font-size: 17px; }
.legendBox { margin-top: 12px; }
summary { cursor: pointer; font-weight: bold; font-size: 17px; }
.inspectorEmpty { margin: 0; }
ul { margin: 0; padding: 0; list-style: none; }
li { display: flex; align-items: center; gap: 8px; margin: 3px 0; }
svg { flex: none; width: 16px; height: 32px; }
.legend svg { width: 28px; height: 64px; }
.legend li { gap: 12px; margin: 6px 0; }
.barKey { fill: #c9c9c9; }
.markMoved { fill: #111; }
.markRevealed { fill: #fff; stroke: #111; stroke-width: 1.5; }
.markFixed { fill: #f3d36a; stroke: #111; stroke-width: 1.5; }
</style>
