<script setup>
// A printed-style block for panels, lists and history: side colour, type emblem and strength number.
import { computed } from 'vue'
import { t } from '../i18n'
import * as view from '../js/NTRview'

const props = defineProps({
  face: { type: Object, default: null },
  side: { type: String, default: 'allied' },
  hidden: { type: Boolean, default: false },
  size: { type: String, default: 'md' },
  count: { type: Number, default: 0 },
  label: { type: String, default: '' },
  moved: { type: Boolean, default: false },
  revealed: { type: Boolean, default: false },
  fixed: { type: Boolean, default: false },
})

const colour = computed(() => view.getMoraleColor(props.side))
const typeKey = computed(() => {
  if (!props.face || props.hidden || props.face.type === '?') return 'UNKNOWN'
  if (props.face.type === 'Commander') return 'COMMANDER'
  if (props.face.guard) return 'GUARD_INFANTRY'
  return String(props.face.type).toUpperCase()
})
const description = computed(() => {
  if (props.label) return props.label
  const name = t('units.' + typeKey.value)
  if (!props.face || props.hidden || props.face.type === '?' || props.face.type === 'Commander') return name
  const strength = t('map.strength', { n: props.face.strength })
  const marks = [props.moved && t('map.moved'), props.revealed && t('inspector.revealed'), props.fixed && t('map.fixed')].filter(Boolean)
  return [name, strength, ...marks].join(' · ')
})
</script>

<template>
  <span class="unitBlock" :class="[size, typeKey.toLowerCase()]" :style="{ '--side-colour': colour }" role="img" :aria-label="description" :title="description">
    <svg viewBox="0 0 24 48" aria-hidden="true">
      <rect class="body" x="2" y="2" width="20" height="44" rx="3" />
      <template v-if="typeKey === 'INFANTRY' || typeKey === 'GUARD_INFANTRY'">
        <path class="emblem" d="M7 12 L17 26 M17 12 L7 26" />
        <path v-if="typeKey === 'GUARD_INFANTRY'" class="emblem" d="M7 32 L12 37 L17 32" />
      </template>
      <template v-else-if="typeKey === 'CAVALRY'">
        <path class="emblem" d="M7 13 L17 28 M9 29 L15 13" />
      </template>
      <template v-else-if="typeKey === 'ARTILLERY'">
        <circle class="emblemFill" cx="12" cy="18" r="4.5" />
        <path class="emblem" d="M7 29 H17" />
      </template>
      <template v-else-if="typeKey === 'COMMANDER'">
        <circle class="emblemFill" cx="12" cy="20" r="6" />
      </template>
      <text v-else class="unknown" x="12" y="24" text-anchor="middle">?</text>
      <text v-if="face && !hidden && face.type !== '?' && face.type !== 'Commander'" class="strength" x="12" y="43" text-anchor="middle">{{ face.strength }}</text>
    </svg>
    <span v-if="count > 1" class="count">×{{ count }}</span>
  </span>
</template>

<style scoped>
.unitBlock {
  --block-width: 22px;
  position: relative;
  display: inline-flex;
  flex: none;
  width: var(--block-width);
  vertical-align: middle;
  line-height: 0;
}
.unitBlock.sm { --block-width: 16px; }
.unitBlock.lg { --block-width: 30px; }
svg { display: block; width: 100%; height: auto; overflow: visible; }
.body { fill: var(--side-colour, #ad2d2a); stroke: #1c1c1c; stroke-width: 1.6; }
.emblem { fill: none; stroke: #fff; stroke-width: 2.2; stroke-linecap: round; stroke-linejoin: round; }
.emblemFill { fill: #fff; }
.unknown { fill: #fff; font: bold 16px Arial, sans-serif; }
.strength { fill: #fff; font: bold 11px Arial, sans-serif; paint-order: stroke; stroke: rgba(0,0,0,.65); stroke-width: 1px; }
.count { position: absolute; right: -4px; bottom: -5px; padding: 0 3px; border: 1px solid #1c1c1c; border-radius: 7px; background: #fffdf4; color: #222; font: bold 10px/14px Arial, sans-serif; }
</style>
