<script setup>
// What the bars on the map are: the units of the group last clicked (or of the selection), with their faces where the viewer may see them.
import { computed } from 'vue'
import { useModelStore } from '../stores/NTRstore'
import { t } from '../i18n'
import UnitBlock from './UnitBlock.vue'
import { commanderDefinition } from '../js/engine/pieces.js'
import { localeName } from '../js/NTRui'

const store = useModelStore()
const pieces = computed(() => {
  const ids = store.inspected.length ? store.inspected : [store.selection.commanderId, ...store.selection.units].filter(Boolean)
  return ids.map((id) => store.board.units.find((piece) => piece.id === id)).filter(Boolean)
})
const where = computed(() => (pieces.value.length ? localeName(Number(pieces.value[0].locale)) : ''))

const typeName = (piece) => {
  if (piece.kind === 'commander') return commanderDefinition(piece.id).name
  if (piece.type === '?') return t('inspector.hidden')
  return t('units.' + (piece.guard ? 'GUARD_INFANTRY' : piece.type.toUpperCase()))
}
const faceOf = (piece) => (piece.kind === 'commander' ? { type: 'Commander', strength: 0 } : piece.type === '?' ? { type: '?', strength: 0 } : { type: piece.type, strength: piece.strength, guard: piece.guard })
const flags = (piece) => (piece.kind === 'commander' ? [] : [
  (piece.mine ? piece.seen : piece.type !== '?') && t('inspector.revealed'),
  piece.moved && t('map.moved'),
  piece.fixed && t('map.fixed'),
].filter(Boolean))

// Street: collapse identical blocks in one stack, keeping different marks apart.
const groups = computed(() => {
  const byKey = new Map()
  for (const piece of pieces.value) {
    const key = piece.kind === 'commander' ? `commander|${piece.id}` : `${piece.side}|${piece.type}|${piece.strength}|${piece.guard}|${piece.moved}|${piece.fixed}|${piece.mine ? piece.seen : piece.type !== '?'}`
    const found = byKey.get(key)
    if (found) found.count += 1
    else byKey.set(key, { key, piece, count: 1, flags: flags(piece) })
  }
  return [...byKey.values()]
})
</script>

<template>
  <section id="inspector" class="inspectorPanel">
    <h3>{{ t('inspector.title') }}<span v-if="where"> · {{ where }}</span></h3>
    <p v-if="!groups.length" class="inspectorEmpty">{{ t('inspector.empty') }}</p>
    <ul v-else class="pieceList">
      <li v-for="group in groups" :key="group.key">
        <UnitBlock :face="faceOf(group.piece)" :side="group.piece.side.toLowerCase()" :hidden="group.piece.type === '?'" :count="group.count" size="sm" :moved="group.piece.moved" :fixed="group.piece.fixed" />
        <span class="pieceText">
          <b>{{ typeName(group.piece) }}<template v-if="group.count > 1"> ×{{ group.count }}</template></b>
          <span v-if="group.piece.kind !== 'commander' && group.piece.type !== '?'" class="strength"> · {{ t('map.strength', { n: group.piece.strength }) }}</span>
          <span v-if="group.flags.length" class="flagLine"> · {{ group.flags.join(' · ') }}</span>
        </span>
      </li>
    </ul>
    <details class="legendBox">
      <summary>{{ t('inspector.marks') }}</summary>
      <ul class="legend">
        <li><svg viewBox="-8 -30 16 60" aria-hidden="true"><rect x="-5" y="-28" width="10" height="56" rx="2" class="barKey" /><circle cx="0" cy="-22" r="3.5" class="markMoved" /></svg>{{ t('map.moved') }}</li>
        <li><svg viewBox="-8 -30 16 60" aria-hidden="true"><rect x="-5" y="-28" width="10" height="56" rx="2" class="barKey" /><circle r="3.5" class="markRevealed" /></svg>{{ t('map.seen') }}</li>
        <li><svg viewBox="-8 -30 16 60" aria-hidden="true"><rect x="-5" y="-28" width="10" height="56" rx="2" class="barKey" /><rect x="-5" y="19" width="10" height="9" rx="2" class="markFixed" /></svg>{{ t('map.fixed') }}</li>
      </ul>
    </details>
  </section>
</template>

<style scoped>
.inspectorPanel { box-sizing: border-box; padding: 10px 12px; background: #fff9e9; border: 1px solid #aa9b77; border-radius: 5px; text-align: left; font-size: 15px; font-weight: 400; }
h3 { margin: 0 0 8px; padding-bottom: 6px; border-bottom: 1px solid #c4b894; font-size: 16px; }
.inspectorEmpty { margin: 0; color: #555; font-size: 14px; }
ul { margin: 0; padding: 0; list-style: none; }
.pieceList li { display: flex; align-items: center; gap: 8px; margin: 4px 0; }
.pieceText { font-size: 14px; min-width: 0; }
.strength, .flagLine { color: #555; font-weight: normal; }
.legendBox { margin-top: 10px; }
summary { cursor: pointer; font-weight: bold; font-size: 14px; }
.legend li { display: flex; align-items: center; gap: 8px; margin: 4px 0; font-size: 13px; color: #555; }
svg { flex: none; width: 22px; height: 44px; }
.barKey { fill: #9a9a9a; }
.markMoved { fill: #111; }
.markRevealed { fill: #fff; stroke: #111; stroke-width: 1.5; }
.markFixed { fill: #f3d36a; stroke: #111; stroke-width: 1.5; }
</style>
