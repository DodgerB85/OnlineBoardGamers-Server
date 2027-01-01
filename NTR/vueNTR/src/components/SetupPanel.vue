<script setup>
// Deployment: every commander's corps, the French detachments and the fixed battery. The engine judges the whole draft.
// The map draws the draft; pick a block here to move it to another corps or detach it.
import { computed, ref, watchEffect } from 'vue'
import { useModelStore } from '../stores/NTRstore'
import * as controller from '../js/NTRcontroller'
import { t } from '../i18n'
import { commanderDefinition } from '../js/engine/pieces.js'
import { AUSTERLITZ, SANTON_LOCALE } from '../js/engine/austerlitz.js'
import UnitBlock from './UnitBlock.vue'
import {
  ActionType, Scenario, Side, MAX_CORPS_UNITS, MAX_FRENCH_DETACHMENTS, approachName, commandersOf, deploymentOf, detachmentLocales, errorText,
  initialDraft, localeName, previewAction, setupFacts, sideOfSetup,
} from '../js/NTRui'

const store = useModelStore()
const state = computed(() => store.engineState)
const side = computed(() => sideOfSetup(state.value))
const french = computed(() => side.value === Side.French)
const mySide = computed(() => (side.value === Side.French ? 'french' : 'allied'))

watchEffect(() => {
  if (!store.draft.deploy) store.draft = { ...store.draft, deploy: initialDraft(state.value) }
})
const draft = computed(() => store.draft.deploy)

const commanders = computed(() => commandersOf(side.value))
const focused = computed({
  get: () => {
    const current = store.viewSettings.setupFocus
    return commanders.value.some((commander) => commander.id === current) ? current : (commanders.value[0]?.id ?? null)
  },
  set: (value) => { store.viewSettings.setupFocus = value },
})
watchEffect(() => {
  if (commanders.value.length && focused.value !== store.viewSettings.setupFocus) store.viewSettings.setupFocus = focused.value
})
const army = computed(() => state.value.units.filter((unit) => unit.playerId === store.viewerId).toSorted((a, b) => a.id.localeCompare(b.id)))
const unitById = (id) => army.value.find((unit) => unit.id === id)
const corpsOf = (unitId) => commanders.value.find((commander) => draft.value.corps[commander.id].unitIds.includes(unitId))?.id
const facts = (commanderId) => setupFacts(commanderId)
const offMap = (commanderId) => draft.value.corps[commanderId].offMap === true
const mayChooseOffMap = computed(() => !french.value && state.value.scenario === Scenario.December1)
const selectedUnit = ref(null)
const detachedCount = computed(() => Object.keys(draft.value.detached).length)
const selected = computed(() => (selectedUnit.value ? unitById(selectedUnit.value) : null))
const selectedCorps = computed(() => (selectedUnit.value ? corpsOf(selectedUnit.value) : null))
const selectedDetached = computed(() => (selectedUnit.value ? draft.value.detached[selectedUnit.value] : null))
const selectedDetachChoices = computed(() => (selectedUnit.value ? detachmentLocales(state.value, store.viewerId, selectedCorps.value) : []))
const selectedDetachApproaches = computed(() => (selectedDetached.value ? AUSTERLITZ.passableApproachesOf(selectedDetached.value.locale).map((approach) => approach.id) : []))
const artillery = computed(() => army.value.filter((unit) => unit.face?.type === 'Artillery'))
const batteryChoices = computed(() =>
  artillery.value.filter((unit) => {
    if (draft.value.detached[unit.id]) return true
    const commanderId = corpsOf(unit.id)
    return commanderId && facts(commanderId).home !== undefined && !draft.value.corps[commanderId].offMap
  }),
)
const batteryLocation = computed(() => {
  const battery = draft.value?.battery
  if (!battery) return undefined
  return draft.value.detached[battery.unitId]?.locale ?? facts(corpsOf(battery.unitId)).home
})
const batteryInReserve = computed(() => state.value.santon === true && batteryLocation.value === SANTON_LOCALE)

const standText = (commanderId) => {
  const approach = draft.value.corps[commanderId]?.approach
  return approach === undefined ? t('setup.reserve') : approachName(approach)
}
function unitAria(unit) {
  if (!unit?.face) return t('inspector.hidden')
  const key = unit.face.guard ? 'GUARD_INFANTRY' : String(unit.face.type).toUpperCase()
  return `${t('units.' + key)} ${unit.face.strength}`
}
function unitFace(id) {
  return unitById(id)?.face ?? null
}
function isDetached(id) {
  return Boolean(draft.value.detached[id])
}

function assign(unitId, commanderId) {
  for (const commander of commanders.value) {
    const corps = draft.value.corps[commander.id]
    corps.unitIds = corps.unitIds.filter((id) => id !== unitId)
  }
  draft.value.corps[commanderId].unitIds.push(unitId)
  delete draft.value.detached[unitId]
  selectedUnit.value = null
}

function setOffMap(commanderId, on) {
  const corps = draft.value.corps[commanderId]
  corps.offMap = on
  corps.approach = undefined
}

function detach(unitId, value) {
  if (value === '') delete draft.value.detached[unitId]
  else draft.value.detached[unitId] = { locale: Number(value) }
}

function setDetachedApproach(unitId, value) {
  const { locale } = draft.value.detached[unitId]
  draft.value.detached[unitId] = value === '' ? { locale } : { locale, approach: Number(value) }
}

function selectUnit(unitId) {
  selectedUnit.value = selectedUnit.value === unitId ? null : unitId
}

function setBattery(unitId) {
  const here = draft.value.detached[unitId]?.locale ?? facts(corpsOf(unitId)).home
  if (here === undefined) return
  draft.value.battery = state.value.santon === true && here === SANTON_LOCALE ? { unitId } : { unitId, approach: AUSTERLITZ.passableApproachesOf(here)[0]?.id }
}

const batteryApproaches = computed(() => {
  const battery = draft.value.battery
  if (!battery || batteryInReserve.value) return []
  const here = batteryLocation.value
  if (here === undefined) return []
  return AUSTERLITZ.passableApproachesOf(here).map((approach) => approach.id)
})

watchEffect(() => {
  const battery = draft.value?.battery
  if (!battery) return
  if (batteryInReserve.value) {
    if (battery.approach !== undefined) draft.value.battery = { unitId: battery.unitId }
    return
  }
  const here = batteryLocation.value
  if (here === undefined) return
  const approaches = AUSTERLITZ.passableApproachesOf(here)
  if (!approaches.some((approach) => approach.id === battery.approach)) {
    draft.value.battery = { unitId: battery.unitId, approach: approaches[0]?.id }
  }
})

const action = computed(() => ({ type: ActionType.DeployArmy, playerId: store.viewerId, deployment: deploymentOf(draft.value) }))
const preview = computed(() => previewAction(state.value, action.value))

function suggested() {
  store.draft = { ...store.draft, deploy: initialDraft(state.value) }
  selectedUnit.value = null
}

function confirm() {
  controller.act({ type: ActionType.DeployArmy, deployment: action.value.deployment })
}

const nameOf = (commanderId) => commanderDefinition(commanderId).name
</script>

<template>
  <div class="setupPanel">
    <p class="hint">{{ t('setup.hint') }}</p>

    <div v-if="selected" class="holding" role="group" :aria-label="t('setup.moving')">
      <div class="holdingHead">
        <UnitBlock :face="selected.face" :side="mySide" size="sm" />
        <span>{{ t('setup.moving') }}</span>
        <button type="button" class="actionsLineButton small" @click="selectedUnit = null">{{ t('common.cancel') }}</button>
      </div>
      <div v-if="!selectedDetached || selectedCorps" class="choiceGrid">
        <button v-for="commander in commanders" :key="commander.id" type="button" class="actionsLineButton small" :class="{ on: selectedCorps === commander.id }" :disabled="selectedCorps === commander.id && !selectedDetached" @click="assign(selectedUnit, commander.id)">
          {{ nameOf(commander.id) }}
        </button>
        <button v-if="selectedDetached" type="button" class="actionsLineButton small" @click="assign(selectedUnit, selectedCorps)">{{ t('setup.withCorps') }}</button>
      </div>
      <label v-if="french" class="detachLine">
        {{ t('setup.detach') }}
        <select :value="selectedDetached?.locale ?? ''" @change="detach(selectedUnit, $event.target.value)">
          <option value="">{{ t('setup.withCorps') }}</option>
          <option v-for="locale in selectedDetachChoices" :key="locale" :value="locale">{{ localeName(locale) }}</option>
        </select>
      </label>
      <label v-if="selectedDetached" class="detachLine">
        {{ t('setup.stand') }}
        <select :value="selectedDetached.approach ?? ''" @change="setDetachedApproach(selectedUnit, $event.target.value)">
          <option value="">{{ t('setup.reserve') }}</option>
          <option v-for="approach in selectedDetachApproaches" :key="approach" :value="approach">{{ approachName(approach) }}</option>
        </select>
      </label>
    </div>

    <div v-for="commander in commanders" :key="commander.id" class="corpsCard" :class="{ focused: focused === commander.id }">
      <button type="button" class="corpsHead" :aria-expanded="focused === commander.id" @click="focused = commander.id">
        <strong>{{ nameOf(commander.id) }}</strong>
        <span class="count" :class="{ bad: draft.corps[commander.id].unitIds.length < facts(commander.id).minimumUnits || draft.corps[commander.id].unitIds.length > MAX_CORPS_UNITS }">
          {{ draft.corps[commander.id].unitIds.length }} / {{ facts(commander.id).minimumUnits }}–{{ MAX_CORPS_UNITS }}
        </span>
        <span v-if="facts(commander.id).reinforcement" class="note">{{ t('setup.reinforcement') }}</span>
        <span v-else class="note">{{ localeName(facts(commander.id).home) }}<template v-if="!offMap(commander.id)"> · {{ standText(commander.id) }}</template></span>
      </button>

      <template v-if="focused === commander.id && !facts(commander.id).reinforcement && !offMap(commander.id)">
        <div class="stand" role="group" :aria-label="t('setup.stand')">
          <span class="standLabel">{{ t('setup.stand') }}</span>
          <button v-for="id in [undefined, ...facts(commander.id).approaches]" :key="id ?? 'reserve'" type="button" class="actionsLineButton small" :aria-pressed="draft.corps[commander.id].approach === id" @click="draft.corps[commander.id].approach = id">{{ id === undefined ? t('setup.reserve') : approachName(id) }}</button>
        </div>
      </template>
      <label v-if="mayChooseOffMap && focused === commander.id" class="offMapLine">
        <input type="checkbox" :checked="offMap(commander.id)" @change="setOffMap(commander.id, $event.target.checked)" /> {{ t('setup.offMap') }}
      </label>

      <div class="unitChips">
        <button v-for="unitId in draft.corps[commander.id].unitIds" :key="unitId" type="button" class="unitChip" :class="{ picked: selectedUnit === unitId, detached: isDetached(unitId) }" :aria-label="unitAria(unitById(unitId)) + (isDetached(unitId) ? ' · ' + t('setup.detached') : '')" :title="unitAria(unitById(unitId))" @click="selectUnit(unitId)">
          <UnitBlock :face="unitFace(unitId)" :side="mySide" size="sm" />
          <span v-if="isDetached(unitId)" class="detachedTag">{{ t('setup.detached') }}</span>
        </button>
      </div>
    </div>

    <div v-if="french" class="batterySection">
      <div class="corpsHead"><strong>{{ t('setup.battery') }}</strong></div>
      <div class="batteryChoices" role="group" :aria-label="t('setup.battery')">
        <button v-for="unit in batteryChoices" :key="unit.id" type="button" class="batteryChoice" :class="{ on: draft.battery?.unitId === unit.id }" :aria-pressed="draft.battery?.unitId === unit.id" :aria-label="unitAria(unit)" @click="setBattery(unit.id)">
          <UnitBlock :face="unit.face" :side="mySide" size="sm" />
          <span v-if="isDetached(unit.id)">{{ localeName(draft.detached[unit.id].locale) }}</span>
        </button>
      </div>
      <p v-if="draft.battery && batteryInReserve" class="batteryReserve">{{ t('setup.santonReserve') }}</p>
      <label v-else-if="draft.battery" class="batteryLine">
        {{ t('setup.batteryBlocks') }}
        <select :value="draft.battery.approach" @change="draft.battery.approach = Number($event.target.value)">
          <option v-for="id in batteryApproaches" :key="id" :value="id">{{ approachName(id) }}</option>
        </select>
      </label>
    </div>

    <div v-if="!preview.ok" class="problem" role="alert">{{ errorText(preview.error, t) }}</div>
    <div class="buttons">
      <button type="button" class="actionsLineButton" @click="suggested">{{ t('action.suggestedDeployment') }}</button>
      <button type="button" class="actionsLineButton" :disabled="!preview.ok" @click="confirm">{{ t('setup.confirm') }}</button>
    </div>
    <p class="detachCount" v-if="french">{{ t('setup.detachedCount', { n: detachedCount, max: MAX_FRENCH_DETACHMENTS }) }}</p>
  </div>
</template>

<style scoped>
.setupPanel { text-align: left; font-size: 14px; }
.hint { margin: 0 0 8px; color: #555; font-size: 13px; }
.corpsCard { padding: 6px 0; border-bottom: 1px solid #c4b894; }
.corpsCard.focused { background: #f2f8ff; }
.corpsHead { display: flex; flex-wrap: wrap; gap: 4px 8px; align-items: baseline; width: 100%; padding: 0; border: 0; background: none; text-align: left; font: inherit; color: inherit; cursor: pointer; }
.corpsHead:focus-visible { outline: 2px solid #177daf; outline-offset: 2px; }
.count { font-size: 13px; }
.count.bad { color: #a40000; font-weight: bold; }
.note { color: #666; font-size: 12px; }
.stand { display: flex; flex-wrap: wrap; align-items: center; gap: 3px; margin-top: 4px; }
.standLabel { color: #555; font-size: 12px; }
.offMapLine { display: inline-flex; align-items: center; gap: 4px; margin-top: 4px; font-size: 13px; }
.unitChips { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 5px; }
.unitChip, .batteryChoice { position: relative; display: inline-flex; align-items: center; gap: 3px; padding: 2px 3px; min-height: 0; background: #fff; border: 1px solid #cfc3a6; border-radius: 4px; cursor: pointer; }
.unitChip.picked, .batteryChoice.on { border-color: #177daf; box-shadow: 0 0 0 2px #177daf; }
.unitChip.detached { border-style: dashed; }
.detachedTag { font-size: 10px; color: #8e5400; max-width: 60px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.holding { margin: 0 0 8px; padding: 6px; border: 1px solid #177daf; border-radius: 4px; background: #edf6fd; }
.holdingHead { display: flex; align-items: center; gap: 5px; margin-bottom: 4px; font-weight: bold; }
.holdingHead .small { margin-left: auto; }
.choiceGrid { display: flex; flex-wrap: wrap; gap: 3px; margin: 4px 0; }
.actionsLineButton { margin: 0; }
.actionsLineButton.small { padding: 2px 5px; font-size: 12px; font-weight: normal; }
.detachLine, .batteryLine { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; margin: 4px 0; font-size: 13px; }
.batteryReserve { margin: 4px 0; padding: 4px 6px; border-radius: 4px; background: #eef5fb; color: #24506f; font-size: 13px; }
.batterySection { margin-top: 8px; padding-top: 6px; border-top: 2px solid #c4b894; }
.batteryChoices { display: flex; flex-wrap: wrap; gap: 4px; margin: 4px 0; }
.problem { margin-top: 8px; padding: 6px 8px; background: #fdecea; color: #a40000; border-radius: 4px; font-size: 13px; }
.buttons { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 6px; }
.detachCount { margin: 4px 0 0; color: #666; font-size: 12px; }
select { min-height: 30px; box-sizing: border-box; max-width: 100%; font: inherit; font-size: 13px; padding: 2px 22px 2px 6px; border: 1px solid #998a67; border-radius: 3px; background: #fffdf4; }
input[type=checkbox] { width: 18px; height: 18px; margin: 0 4px 0 0; vertical-align: middle; accent-color: #177daf; }
select:focus-visible, input:focus-visible, button:focus-visible { outline: 2px solid #177daf; outline-offset: 2px; }
</style>
