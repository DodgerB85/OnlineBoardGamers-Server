<script setup>
// Deployment: every commander's corps, the French detachments and the fixed battery. The engine judges the whole draft.
import { computed, watchEffect } from 'vue'
import { useModelStore } from '../stores/NTRstore'
import * as controller from '../js/NTRcontroller'
import { t } from '../i18n'
import { commanderDefinition } from '../js/engine/pieces.js'
import { AUSTERLITZ } from '../js/engine/austerlitz.js'
import {
  ActionType, Scenario, Side, MAX_CORPS_UNITS, MAX_FRENCH_DETACHMENTS, approachName, commandersOf, deploymentOf, detachmentLocales, errorText, faceGlyph,
  initialDraft, localeName, previewAction, setupFacts, sideOfSetup,
} from '../js/NTRui'

const store = useModelStore()
const state = computed(() => store.engineState)
const side = computed(() => sideOfSetup(state.value))
const french = computed(() => side.value === Side.French)

watchEffect(() => {
  if (!store.draft.deploy) store.draft = { ...store.draft, deploy: initialDraft(state.value) }
})
const draft = computed(() => store.draft.deploy)

const commanders = computed(() => commandersOf(side.value))
const army = computed(() => state.value.units.filter((unit) => unit.playerId === store.viewerId).toSorted((a, b) => a.id.localeCompare(b.id)))
const corpsOf = (unitId) => commanders.value.find((commander) => draft.value.corps[commander.id].unitIds.includes(unitId))?.id
const facts = (commanderId) => setupFacts(commanderId)
const offMap = (commanderId) => draft.value.corps[commanderId].offMap === true
const mayChooseOffMap = computed(() => !french.value && state.value.scenario === Scenario.December1)

function assign(unitId, commanderId) {
  for (const commander of commanders.value) {
    const corps = draft.value.corps[commander.id]
    corps.unitIds = corps.unitIds.filter((id) => id !== unitId)
  }
  draft.value.corps[commanderId].unitIds.push(unitId)
  delete draft.value.detached[unitId]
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

const detachChoices = (unitId) => detachmentLocales(state.value, store.viewerId, corpsOf(unitId))
const isArtillery = (unit) => unit.face.type === 'Artillery'
const detachedCount = computed(() => Object.keys(draft.value.detached).length)

function setBattery(unitId) {
  const here = draft.value.detached[unitId]?.locale ?? facts(corpsOf(unitId)).home
  draft.value.battery = { unitId, approach: AUSTERLITZ.passableApproachesOf(here)[0]?.id }
}

const batteryApproaches = computed(() => {
  const battery = draft.value.battery
  if (!battery) return []
  const here = draft.value.detached[battery.unitId]?.locale ?? facts(corpsOf(battery.unitId)).home
  return AUSTERLITZ.passableApproachesOf(here).map((approach) => approach.id)
})

const action = computed(() => ({ type: ActionType.DeployArmy, playerId: store.viewerId, deployment: deploymentOf(draft.value) }))
const preview = computed(() => previewAction(state.value, action.value))

function suggested() {
  store.draft = { ...store.draft, deploy: initialDraft(state.value) }
}

function confirm() {
  controller.act({ type: ActionType.DeployArmy, deployment: action.value.deployment })
}

const nameOf = (commanderId) => commanderDefinition(commanderId).name
</script>

<template>
  <div class="setupPanel">
    <p class="hint">{{ t('setup.hint') }}</p>

    <div v-for="commander in commanders" :key="commander.id" class="corpsCard">
      <strong>{{ nameOf(commander.id) }}</strong>
      <span class="count" :class="{ bad: draft.corps[commander.id].unitIds.length < facts(commander.id).minimumUnits || draft.corps[commander.id].unitIds.length > MAX_CORPS_UNITS }">
        {{ draft.corps[commander.id].unitIds.length }} / {{ facts(commander.id).minimumUnits }}–{{ MAX_CORPS_UNITS }}
      </span>
      <span v-if="facts(commander.id).reinforcement" class="note">{{ t('setup.reinforcement') }}</span>
      <template v-else-if="!offMap(commander.id)">
        <span class="note">{{ t('setup.locale') }} {{ localeName(facts(commander.id).home) }}</span>
        <div class="stand" role="group" :aria-label="t('setup.stand')">
          <span>{{ t('setup.stand') }}</span>
          <button v-for="id in [undefined, ...facts(commander.id).approaches]" :key="id ?? 'reserve'" type="button" :aria-pressed="draft.corps[commander.id].approach === id" @click="draft.corps[commander.id].approach = id">{{ id === undefined ? t('setup.reserve') : approachName(id) }}</button>
        </div>
      </template>
      <label v-if="mayChooseOffMap">
        <input type="checkbox" :checked="offMap(commander.id)" @change="setOffMap(commander.id, $event.target.checked)" /> {{ t('setup.offMap') }}
      </label>
    </div>

    <table class="units">
      <thead>
        <tr>
          <th>{{ t('setup.unit') }}</th>
          <th>{{ t('setup.corps') }}<template v-if="french"> / {{ t('setup.detach') }} ({{ detachedCount }}/{{ MAX_FRENCH_DETACHMENTS }})</template></th>
          <th v-if="french">{{ t('setup.battery') }}</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="unit in army" :key="unit.id">
          <td>{{ faceGlyph(unit.face) }}</td>
          <td>
            <select :value="corpsOf(unit.id)" :aria-label="t('setup.corps')" @change="assign(unit.id, $event.target.value)">
              <option v-for="commander in commanders" :key="commander.id" :value="commander.id">{{ nameOf(commander.id) }}</option>
            </select>
            <select v-if="french && !offMap(corpsOf(unit.id)) && !facts(corpsOf(unit.id)).reinforcement" :value="draft.detached[unit.id]?.locale ?? ''" :aria-label="t('setup.detach')" @change="detach(unit.id, $event.target.value)">
              <option value="">{{ t('setup.withCorps') }}</option>
              <option v-for="locale in detachChoices(unit.id)" :key="locale" :value="locale">{{ localeName(locale) }}</option>
            </select>
            <select v-if="draft.detached[unit.id] && draft.battery?.unitId !== unit.id" :value="draft.detached[unit.id].approach ?? ''" :aria-label="t('setup.stand')" @change="setDetachedApproach(unit.id, $event.target.value)">
              <option value="">{{ t('setup.reserve') }}</option>
              <option v-for="approach in AUSTERLITZ.passableApproachesOf(draft.detached[unit.id].locale)" :key="approach.id" :value="approach.id">{{ approachName(approach.id) }}</option>
            </select>
          </td>
          <td v-if="french">
            <input v-if="isArtillery(unit)" type="radio" name="battery" :checked="draft.battery?.unitId === unit.id" :aria-label="t('setup.battery')" @change="setBattery(unit.id)" />
          </td>
        </tr>
      </tbody>
    </table>

    <label v-if="french && draft.battery" class="batteryLine">
      {{ t('setup.batteryBlocks') }}
      <select :value="draft.battery.approach" @change="draft.battery.approach = Number($event.target.value)">
        <option v-for="id in batteryApproaches" :key="id" :value="id">{{ approachName(id) }}</option>
      </select>
    </label>

    <div v-if="!preview.ok" class="problem" role="alert">{{ errorText(preview.error, t) }}</div>
    <div class="buttons">
      <button class="actionsLineButton" @click="suggested">{{ t('action.suggestedDeployment') }}</button>
      <button class="actionsLineButton" :disabled="!preview.ok" @click="confirm">{{ t('setup.confirm') }}</button>
    </div>
  </div>
</template>

<style scoped>
.setupPanel { text-align: left; }
.hint { margin: 0 0 8px; }
.corpsCard { display: flex; flex-wrap: wrap; gap: 6px 10px; align-items: center; padding: 6px 0; border-bottom: 1px solid #c4b894; }
.count.bad { color: #a40000; font-weight: bold; }
.note { color: #555; }
.units { width: 100%; table-layout: fixed; border-collapse: collapse; margin-top: 8px; }
.units th:first-child { width: 3.5em; }
.units th:nth-child(3) { width: 5em; }
.units td select { width: 100%; min-width: 0; }
.units th, .units td { overflow-wrap: anywhere; }
.units th { text-align: left; font-weight: normal; color: #555; }
.units td { padding: 2px 4px 2px 0; }
.batteryLine { display: block; margin-top: 6px; }
.problem { margin-top: 8px; padding: 6px 8px; background: #fdecea; color: #a40000; border-radius: 4px; }
.buttons { display: flex; flex-wrap: wrap; }
.actionsLineButton { margin: 4px 6px 0 0; }
/* URR's controls: cream fill, its button border, a drawn chevron instead of the browser's */
.stand { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; }
select { appearance: none; min-height: 36px; box-sizing: border-box; max-width: 100%; font: inherit; padding: 4px 28px 4px 8px; border: 1px solid #998a67; border-radius: 3px; background: #fffdf4 url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='8'%3E%3Cpath d='M1 1l5 5 5-5' fill='none' stroke='%23302f27' stroke-width='2'/%3E%3C/svg%3E") no-repeat right 8px center; cursor: pointer; }
input[type=checkbox], input[type=radio] { width: 20px; height: 20px; margin: 0 4px 0 0; vertical-align: middle; accent-color: #177daf; cursor: pointer; }
select:focus-visible, input:focus-visible { outline: 2px solid #177daf; outline-offset: 2px; }
</style>
