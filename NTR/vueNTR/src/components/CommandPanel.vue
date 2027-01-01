<script setup>
// Commanding: pick a corps or a detached unit on the map, choose how it is commanded, then click a lit destination.
import { computed, ref } from 'vue'
import { useModelStore } from '../stores/NTRstore'
import * as controller from '../js/NTRcontroller'
import { t } from '../i18n'
import { commanderDefinition } from '../js/engine/pieces.js'
import UnitBlock from './UnitBlock.vue'
import {
  ActionType, CommandKind, MachineState, arrivalLabel, arrivalRound, attachOptions, approachName, commandsLeftOf, effectiveSelection,
  errorText, guardCandidates, localeName, orderOf, previewAction, routeLabel, sideKey, sideOfSeat,
} from '../js/NTRui'
import { validActionTypes } from '../js/engine/index.js'
import { canSeatCommandCommander, canSeatCommandUnit } from '../js/engine/teamRules.js'

const store = useModelStore()
const state = computed(() => store.engineState)
const me = computed(() => store.viewerId)
const valid = computed(() => validActionTypes(state.value, me.value))
const left = computed(() => commandsLeftOf(state.value, me.value))
const sel = computed(() => effectiveSelection(state.value, store.selection))
const riding = computed(() => state.value.machineState === MachineState.EndingRide)
const confirmingEnd = ref(false)

const mySide = computed(() => sideKey(sideOfSeat(state.value, store.viewerSeat)) ?? 'allied')
const sideName = (index) => {
  const key = sideKey(state.value?.players?.[index]?.side)
  return key ? t('map.' + key) : ''
}
const nameOf = (id) => commanderDefinition(id).name
const unitById = (id) => state.value.units.find((unit) => unit.id === id)
const unitLabel = (unit) => {
  if (!unit?.face) return t('inspector.hidden')
  const key = unit.face.guard ? 'GUARD_INFANTRY' : String(unit.face.type).toUpperCase()
  return `${t('units.' + key)} ${unit.face.strength}`
}
const kinds = [CommandKind.Corps, CommandKind.Detach, CommandKind.Unit]
const kindDisabled = (kind) => sel.value.units.length === 0 || riding.value || (kind !== CommandKind.Unit && !sel.value.commanderId)

// Reinforcements and anything else not yet on the map
const offMap = computed(() => {
  const current = state.value
  const seat = store.viewerSeat
  const commanders = current.commanders.filter(
    (commander) => commander.playerId === me.value && !commander.position && !commander.eliminated && canSeatCommandCommander(current, seat, commander.id)
  )
  const units = current.units.filter(
    (unit) => unit.playerId === me.value && !unit.position && !unit.commanderId && canSeatCommandUnit(current, seat, unit)
  )
  return { commanders, units }
})
const corpsUnits = (commanderId) => state.value.units.filter((unit) => unit.commanderId === commanderId)
// The round label while a French reinforcement corps is still waiting; null once it may come on (and for corps with no arrival round)
const arrives = (commanderId) => {
  try {
    return state.value.rounds.count - 1 < arrivalRound(state.value, commanderId) ? arrivalLabel(state.value, commanderId) : null
  } catch {
    return null
  }
}

// Threaten an attack across the approach chosen on the map
const threat = computed(() => store.selection.threat)
const guards = computed(() => (threat.value === null ? [] : guardCandidates(state.value, me.value, threat.value, store.viewerSeat)))
const guardUnit = ref('')
const threatAction = computed(() => {
  if (threat.value === null) return null
  const plan = orderOf(state.value, sel.value)
  return { type: ActionType.ThreatenAttack, approach: threat.value, ...(guardUnit.value ? { guardUnitId: guardUnit.value } : {}), ...(plan ? { plan } : {}), playerId: me.value }
})
const threatPreview = computed(() => (threatAction.value ? previewAction(state.value, threatAction.value) : null))
function threaten() {
  controller.act({ ...threatAction.value, playerId: undefined })
  guardUnit.value = ''
}

const attaches = computed(() => (valid.value.includes(ActionType.Attach) ? attachOptions(state.value, me.value, store.viewerSeat) : []))
function endTurn() {
  confirmingEnd.value = false
  controller.act({ type: ActionType.EndTurn })
}
</script>

<template>
  <div class="commandPanel">
    <div class="commandsLeft" aria-live="polite">
      <span>{{ t('command.corpsLeft') }}: <strong>{{ Number.isFinite(left.corps) ? left.corps : t('command.unlimited') }}</strong></span>
      <span>{{ t('command.independentLeft') }}: <strong>{{ left.independent }}</strong></span>
    </div>

    <template v-if="state.machineState === MachineState.RideRevealed">
      <p class="hint">{{ t('command.revealedRide') }}</p>
      <button type="button" class="actionsLineButton" @click="controller.act({ type: ActionType.AcknowledgeReveal })">{{ t('command.acknowledge') }}</button>
    </template>

    <template v-else>
      <p v-if="riding" class="hint">{{ t('command.endRide') }}</p>
      <p v-else-if="sel.units.length === 0" class="hint">{{ t('command.pick') }}</p>
      <div v-else class="selected">
        <span v-if="sel.commanderId && sel.kind !== CommandKind.Unit" class="commanderName">{{ nameOf(sel.commanderId) }}</span>
        <UnitBlock v-for="id in sel.units" :key="id" :face="unitById(id)?.face" :side="mySide" size="sm" />
      </div>

      <div v-if="sel.units.length" class="kindSwitch" role="group" :aria-label="t('command.kind')">
        <button v-for="kind in kinds" :key="kind" type="button" class="actionsLineButton" :class="{ on: sel.kind === kind }" :disabled="kindDisabled(kind)" :aria-pressed="sel.kind === kind" @click="controller.setCommandKind(kind)">
          {{ t('command.' + kind) }}
        </button>
      </div>

      <!-- Two roads to one place can leave different things behind (rule 10), so the map click defers to these labelled buttons. -->
      <div v-if="sel.route" class="routes" role="group" :aria-label="t('command.route')">
        <div class="hint">{{ t('command.routeTo', { place: localeName(sel.route.to.locale) }) }}</div>
        <div class="routeChoices">
          <button v-for="route in sel.route.routes" :key="routeLabel(route.order)" type="button" class="actionsLineButton" @click="controller.moveTo({ to: sel.route.to, order: route.order })">{{ routeLabel(route.order) }}</button>
          <button type="button" class="actionsLineButton" @click="controller.cancelRoute()">{{ t('common.cancel') }}</button>
        </div>
      </div>

      <div v-if="threatAction" class="threat">
        <div class="threatText">{{ t('command.threatenAcross', { approach: approachName(threat) }) }}</div>
        <label v-if="guards.length" class="guardLine">
          {{ t('command.guardAttack') }}
          <select v-model="guardUnit">
            <option value="">{{ t('command.noGuard') }}</option>
            <option v-for="id in guards" :key="id" :value="id">{{ unitLabel(unitById(id)) }}</option>
          </select>
        </label>
        <div v-if="threatPreview && !threatPreview.ok" class="problem" role="alert">{{ errorText(threatPreview.error, t) }}</div>
        <div v-else-if="threatPreview && threatPreview.moraleDelta.some((delta) => delta !== 0)" class="cost">{{ t('cost.morale') }}: {{ threatPreview.moraleDelta.map((delta, seat) => `${sideName(seat)} ${delta}`).join(', ') }}</div>
        <button type="button" class="actionsLineButton" :disabled="!threatPreview?.ok" @click="threaten">{{ t('command.threaten') }}</button>
      </div>

      <details v-if="attaches.length" class="attach">
        <summary>{{ t('command.attach') }}</summary>
        <button v-for="option in attaches" :key="option.unitId + option.commanderId" type="button" class="actionsLineButton attachOption" @click="controller.act({ type: ActionType.Attach, commanderId: option.commanderId, unitId: option.unitId })">
          <UnitBlock :face="unitById(option.unitId)?.face" :side="mySide" size="sm" />
          <span>→ {{ nameOf(option.commanderId) }}</span>
        </button>
      </details>

      <div v-if="offMap.commanders.length || offMap.units.length" class="offMap">
        <div class="hint">{{ t('command.offMap') }}</div>
        <template v-for="commander in offMap.commanders" :key="commander.id">
          <button type="button" class="actionsLineButton" :disabled="arrives(commander.id) !== null" @click="controller.clickPiece(commander.id, 'commander')">
            {{ nameOf(commander.id) }}<span v-if="arrives(commander.id)"> ({{ t('command.arrives') }} {{ arrives(commander.id) }})</span>
          </button>
          <div v-if="sel.commanderId === commander.id" class="entering" role="group" :aria-label="t('command.entering')">
            <div class="hint">{{ t('command.entering') }}</div>
            <button v-for="unit in corpsUnits(commander.id)" :key="unit.id" type="button" class="actionsLineButton unitPick" :class="{ on: sel.units.includes(unit.id) }" :aria-pressed="sel.units.includes(unit.id)" :aria-label="unitLabel(unit)" @click="controller.clickPiece(unit.id, 'unit')">
              <UnitBlock :face="unit.face" :side="mySide" size="sm" />
            </button>
          </div>
        </template>
        <button v-for="unit in offMap.units" :key="unit.id" type="button" class="actionsLineButton unitPick" :aria-label="unitLabel(unit)" @click="controller.clickPiece(unit.id, 'unit')">
          <UnitBlock :face="unit.face" :side="mySide" size="sm" />
        </button>
      </div>

      <div class="turnButtons">
        <button v-if="valid.includes(ActionType.StayInReserve)" type="button" class="actionsLineButton" @click="controller.act({ type: ActionType.StayInReserve })">{{ t('command.stay') }}</button>
        <template v-if="valid.includes(ActionType.EndTurn)">
          <button v-if="!confirmingEnd" type="button" class="actionsLineButton endTurnButton" @click="confirmingEnd = true">{{ t('action.endTurn') }}</button>
          <span v-else class="confirm">
            {{ t('action.confirmPass') }}
            <button type="button" class="actionsLineButton" @click="endTurn">{{ t('common.yes') }}</button>
            <button type="button" class="actionsLineButton" @click="confirmingEnd = false">{{ t('common.cancel') }}</button>
          </span>
        </template>
      </div>
    </template>
  </div>
</template>

<style scoped>
.commandPanel { text-align: left; font-size: 14px; }
.commandsLeft { display: flex; flex-wrap: wrap; gap: 2px 12px; padding: 4px 6px; margin-bottom: 8px; background: #eef5fb; border-radius: 4px; }
.hint { margin: 4px 0; color: #555; font-size: 13px; }
.selected { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; margin: 6px 0; }
.commanderName { font-weight: bold; margin-right: 4px; }
.kindSwitch { display: flex; flex-wrap: wrap; gap: 4px; margin: 6px 0; }
.kindSwitch button { flex: 1 1 auto; margin: 0; }
.kindSwitch button.on, .entering button.on { background: #e1edf5; border-color: #177daf; box-shadow: inset 0 0 0 1px #177daf; }
.threat { margin: 8px 0; padding: 6px; border: 1px solid #c0392b; border-radius: 4px; }
.threatText { font-weight: bold; margin-bottom: 4px; }
.guardLine { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; margin: 4px 0; }
.problem { margin: 4px 0; padding: 4px 6px; background: #fdecea; color: #c0392b; border-radius: 4px; }
.cost { margin: 4px 0; color: #8e5400; }
.attach, .offMap, .routes { margin: 8px 0; }
.routeChoices { display: flex; flex-wrap: wrap; gap: 4px; }
.attachOption, .unitPick { display: inline-flex; align-items: center; gap: 4px; margin: 3px 4px 0 0; }
.turnButtons { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; margin-top: 8px; padding-top: 8px; border-top: 1px solid #e2d8bf; }
.actionsLineButton { margin: 0; }
.endTurnButton { font-weight: bold; }
.confirm { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
</style>
