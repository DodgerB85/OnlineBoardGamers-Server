<script setup>
// One panel for the whole attack: threat answered, feint or press, lead the defense, declare, counter-attack, losses, retreat, occupy.
// Controls appear only for the player the engine waits for; everyone else reads the status.
import { computed, watch } from 'vue'
import { useModelStore } from '../stores/NTRstore'
import * as controller from '../js/NTRcontroller'
import { t } from '../i18n'
import ActionPreview from './ActionPreview.vue'
import UnitBlock from './UnitBlock.vue'
import { validActionTypes } from '../js/engine/index.js'
import { commanderDefinition } from '../js/engine/pieces.js'
import { AUSTERLITZ } from '../js/engine/austerlitz.js'
import {
  ActionType, MachineState, approachName, attackCommand, attackerGroups, counterCandidates, defaultRetreat, defenseChoices, defenseLeaderCandidates,
  localeName, mayPress, previewAction, retreatFacts, retreatSummary as retreatSummaryOf, sideKey, sideOfPlayer,
} from '../js/NTRui'

const store = useModelStore()
const state = computed(() => store.engineState)
const attack = computed(() => state.value.attack)
const machine = computed(() => state.value.machineState)
const attackSteps = [
  MachineState.DefenseResponse,
  MachineState.FeintDecision,
  MachineState.DefenseDeclaration,
  MachineState.AttackDeclaration,
  MachineState.CounterAttackDecision,
  MachineState.ResolvingAttack,
  MachineState.Retreating,
  MachineState.Occupying,
]
const attackStepIndex = computed(() => Math.max(0, attackSteps.indexOf(machine.value)))
const attackStepCount = computed(() => attackSteps.length)
const me = computed(() => store.viewerId)
const mine = computed(() => store.myMove && state.value.activePlayerIds.includes(me.value))
const valid = computed(() => (mine.value ? validActionTypes(state.value, me.value) : []))
const draft = computed(() => store.draft)
const set = (patch) => (store.draft = { ...store.draft, ...patch })

const unitById = (id) => state.value.units.find((unit) => unit.id === id)
const faceOf = (id) => unitById(id)?.face ?? null
const sideFor = (playerId) => sideKey(sideOfPlayer(state.value, playerId)) ?? 'allied'
const mySide = computed(() => sideFor(me.value))
const unitDescription = (id) => {
  const unit = unitById(id)
  if (!unit?.face) return t('inspector.hidden')
  const key = unit.face.guard ? 'GUARD_INFANTRY' : String(unit.face.type).toUpperCase()
  return `${t('units.' + key)} ${unit.face.strength}`
}
const standing = (ids) => ids.filter(unitById) // a leader may have been eliminated in the combat
const forceCounts = computed(() => {
  const current = attack.value
  if (!current) return { attacking: 0, defending: 0 }
  return {
    attacking: standing(current.attackingUnitIds).length,
    defending: standing(current.defendingUnitIds).length,
  }
})
const nameOf = (id) => commanderDefinition(id).name
const sideName = (playerId) => {
  const side = sideKey(sideOfPlayer(state.value, playerId))
  return side ? t('map.' + side) : ''
}
const toggle = (key, id) => {
  const list = draft.value[key] ?? []
  set({ [key]: list.includes(id) ? list.filter((other) => other !== id) : [...list, id] })
}
const has = (key, id) => (draft.value[key] ?? []).includes(id)

const act = (type, payload = {}) => controller.act({ type, ...payload })
const run = (type, payload = {}) => ({ type, playerId: me.value, ...payload })
const prev = (type, payload) => (mine.value ? previewAction(state.value, run(type, payload)) : null)

// ------------------------------------------------------------------ attackers (feint / declare / occupy)
const picks = computed(() => [MachineState.FeintDecision, MachineState.AttackDeclaration, MachineState.Occupying].includes(machine.value))
const mayRide = computed(() => machine.value !== MachineState.AttackDeclaration)
const groups = computed(() => (mine.value && picks.value ? attackerGroups(state.value, mayRide.value, store.viewerSeat) : []))
const attackers = computed(() => draft.value.attackers ?? [])
const command = computed(() => (picks.value ? attackCommand(state.value, attackers.value, draft.value.command, mayRide.value) : { options: [] }))
const orders = computed(() => command.value.orders)
const wideApproach = computed(() => attack.value && AUSTERLITZ.approach(attack.value.attackApproach).wide)
const wide = computed(() => (draft.value.wide ?? true) && wideApproach.value)
const leaders = computed(() => (draft.value.leaders ?? []).filter((id) => attackers.value.includes(id)))
const struck = computed(() => attack.value?.defenseLeaderIds ?? [])
const needsTarget = computed(() => !wide.value && struck.value.length === 2)
const target = computed(() => draft.value.target ?? struck.value[0])

// Start from the pieces named when the attack was threatened
watch(
  () => [machine.value, attack.value?.attackApproach],
  () => {
    if (!mine.value || !picks.value) return
    const planned = attack.value.attackPlan?.order?.unitIds ?? []
    const ids = attackerGroups(state.value, mayRide.value, store.viewerSeat).flatMap((group) => group.unitIds)
    set({ attackers: planned.filter((id) => ids.includes(id)), command: undefined, leaders: [], end: 'Reserve' })
  },
  { immediate: true },
)

const feintPreview = computed(() => (orders.value ? prev(ActionType.DeclareFeint, { orders: orders.value, end: draft.value.end ?? 'Reserve' }) : null))
const declarePreview = computed(() => (orders.value ? prev(ActionType.DeclareAttack, { orders: orders.value, wide: wide.value, leaderIds: leaders.value, ...(needsTarget.value ? { targetLeaderId: target.value } : {}) }) : null))
const occupyPreview = computed(() => (orders.value ? prev(ActionType.Occupy, { orders: orders.value, artilleryStays: draft.value.artilleryStays === true }) : null))

// ------------------------------------------------------------------ defense
const choices = computed(() => (mine.value && machine.value === MachineState.DefenseResponse ? defenseChoices(state.value) : null))
const defendPreview = computed(() => (choices.value && (draft.value.defendUnits ?? []).length ? prev(ActionType.DeclareDefense, { unitIds: draft.value.defendUnits, commanderIds: draft.value.defendCommanders ?? [] }) : null))
const leaderChoices = computed(() => (mine.value && machine.value === MachineState.DefenseDeclaration ? defenseLeaderCandidates(state.value) : []))
const leadPreview = computed(() => (mine.value && machine.value === MachineState.DefenseDeclaration ? prev(ActionType.LeadDefense, { leaderIds: draft.value.lead ?? [] }) : null))
const counters = computed(() => (mine.value && machine.value === MachineState.CounterAttackDecision ? counterCandidates(state.value) : []))
const counterPreview = computed(() => (counters.value.length ? prev(ActionType.CounterAttack, { unitIds: draft.value.counter ?? [] }) : null))

// ------------------------------------------------------------------ resolution
const decision = computed(() => (machine.value === MachineState.ResolvingAttack ? attack.value.pending[0] : null))
const owed = computed(() => decision.value?.amount ?? 0)
const losses = computed(() => draft.value.losses ?? {})
const lossSum = computed(() => Object.values(losses.value).reduce((sum, steps) => sum + steps, 0))
const allocation = computed(() => Object.fromEntries(Object.entries(losses.value).filter(([, steps]) => steps > 0)))
const lossPreview = computed(() => {
  if (!decision.value || !mine.value) return null
  if (decision.value.kind === 'OddLoss') return draft.value.odd ? prev(ActionType.AssignLosses, { allocation: { [draft.value.odd]: 1 } }) : null
  if (decision.value.kind === 'ExcessLosses') return prev(ActionType.AssignLosses, { allocation: allocation.value })
  return null
})
const keepChoices = computed(() => (decision.value?.kind === 'Regroup' ? decision.value.commanderIds.map((commanderId) => ({ commanderId, unitIds: state.value.units.filter((unit) => unit.commanderId === commanderId && attack.value.attackingUnitIds.includes(unit.id)).map((unit) => unit.id) })) : []))
const keep = computed(() => Object.fromEntries(keepChoices.value.map(({ commanderId, unitIds }) => [commanderId, draft.value.keep?.[commanderId] ?? unitIds[0]])))
const advanceCommanders = computed(() => {
  if (decision.value?.kind !== 'Advance') return []
  const corps = new Set((draft.value.advance ?? []).flatMap((id) => unitById(id)?.commanderId ?? []))
  return [...corps]
})
const advancePreview = computed(() => (decision.value?.kind === 'Advance' && (draft.value.advance ?? []).length ? prev(ActionType.Advance, { unitIds: draft.value.advance, commanderIds: draft.value.advanceCommanders ?? [] }) : null))
const regroupPreview = computed(() => (decision.value?.kind === 'Regroup' ? prev(ActionType.Regroup, { keep: keep.value }) : null))

// ------------------------------------------------------------------ retreat
const retreating = computed(() => mine.value && (machine.value === MachineState.Retreating || (machine.value === MachineState.DefenseResponse && draft.value.retreat)))
const facts = computed(() => (retreating.value ? retreatFacts(state.value) : null))
const plan = computed(() => draft.value.plan)
watch(retreating, (on) => {
  if (on) set({ plan: defaultRetreat(state.value), retreatUnit: null })
}, { immediate: true })
const retreatPreview = computed(() => (plan.value ? prev(ActionType.Retreat, { losses: plan.value.losses, destinations: plan.value.destinations, kept: plan.value.kept }) : null))
const retreatSummary = computed(() => (facts.value && plan.value ? retreatSummaryOf(state.value, plan.value) : null))
const walkers = computed(() => facts.value?.walkers ?? [])
const retreatRowText = (row) => {
  if (row.destroyed) return t('attack.artilleryLost')
  if (row.destination === undefined) return t('attack.lost')
  const loss = row.steps > 0 ? `${t('attack.loss')} ${row.steps} · ` : ''
  return `${loss}${localeName(row.destination)}`
}
const owesLoss = (id) => facts.value.groups.some((group) => group.unitIds.includes(id))
function selectUnit(id) {
  controller.selectRetreatUnit(id)
}
const movingCorps = computed(() => {
  if (!plan.value) return []
  const byCorps = {}
  for (const id of walkers.value) {
    const commanderId = unitById(id).commanderId
    if (commanderId && plan.value.destinations[id] !== undefined) (byCorps[commanderId] ??= []).push(id)
  }
  return Object.entries(byCorps).filter(([, ids]) => ids.length > 1)
})
function setLoss(id, value) {
  set({ plan: { ...plan.value, losses: { ...plan.value.losses, [id]: Math.max(0, Number(value) || 0) } } })
}
function setDestination(id, value) {
  const destinations = { ...plan.value.destinations }
  if (value === '') delete destinations[id]
  else destinations[id] = Number(value)
  set({ plan: { ...plan.value, destinations } })
}
function setKept(commanderId, id) {
  set({ plan: { ...plan.value, kept: { ...plan.value.kept, [commanderId]: id } } })
}
function doRetreat() {
  act(ActionType.Retreat, { losses: plan.value.losses, destinations: plan.value.destinations, kept: plan.value.kept })
}
</script>

<template>
  <div class="attackPanel">
    <div v-if="attack" class="summary">
      <div>{{ t('attack.across', { side: sideName(attack.attackerId), approach: approachName(attack.attackApproach) }) }}</div>
      <div v-if="attack.guardAttack"><strong>{{ t('attack.guardAttack') }}</strong></div>
      <div v-if="forceCounts.attacking" class="summaryUnits">
        <span>{{ t('attack.attackers') }}: {{ forceCounts.attacking }}</span>
      </div>
      <div v-if="forceCounts.defending" class="summaryUnits">
        <span>{{ t('attack.defenders') }}: {{ forceCounts.defending }}</span>
        <template v-if="standing(attack.defenseLeaderIds).length">
          <span>· {{ t('attack.defenseLeaders') }}:</span>
          <UnitBlock v-for="id in standing(attack.defenseLeaderIds)" :key="'dl' + id" :face="faceOf(id)" :side="sideFor(unitById(id)?.playerId)" size="sm" />
        </template>
      </div>
      <div v-if="standing(attack.attackLeaderIds).length" class="summaryUnits">
        <span>{{ t('attack.attackLeaders') }}:</span>
        <UnitBlock v-for="id in standing(attack.attackLeaderIds)" :key="'al' + id" :face="faceOf(id)" :side="sideFor(unitById(id)?.playerId)" size="sm" />
      </div>
      <div v-if="attack.feint">{{ t('attack.feinted') }}</div>
      <div class="attackProgress">
        <span>{{ t('attack.stepOf', { current: attackStepIndex + 1, total: attackStepCount }) }}</span>
        <div class="progressTrack" aria-hidden="true">
          <div class="progressFill" :style="{ width: `${((attackStepIndex + 1) / attackStepCount) * 100}%` }"></div>
        </div>
      </div>
    </div>

    <div v-if="mine && (picks || machine === MachineState.DefenseResponse || machine === MachineState.DefenseDeclaration || machine === MachineState.CounterAttackDecision)" class="mapPickLegend">
      <span><i class="pickDot eligible"></i>{{ t('attack.mapEligible') }}</span>
      <span><i class="pickDot picked"></i>{{ t('attack.mapPicked') }}</span>
      <span v-if="machine === MachineState.AttackDeclaration || machine === MachineState.DefenseDeclaration"><i class="pickDot leader"></i>{{ t('attack.mapLeader') }}</span>
      <span v-if="machine === MachineState.CounterAttackDecision"><i class="pickDot counter"></i>{{ t('attack.mapCounter') }}</span>
      <span v-if="machine === MachineState.AttackDeclaration && needsTarget"><i class="pickDot target"></i>{{ t('attack.mapTarget') }}</span>
    </div>

    <p v-if="!mine" class="hint waiting">{{ t('attack.waiting', { side: sideName(state.activePlayerIds[0]) }) }}</p>

    <!-- Defense response: defend with reserve pieces, or retreat -->
    <div v-else-if="machine === MachineState.DefenseResponse && !draft.retreat" class="step">
      <p class="hint">{{ t('attack.defendHint') }}</p>
      <div class="unitChips">
        <button v-for="id in choices.unitIds" :key="id" type="button" class="unitChip" :class="{ on: has('defendUnits', id) }" :aria-pressed="has('defendUnits', id)" :aria-label="unitDescription(id)" @click="toggle('defendUnits', id)">
          <UnitBlock :face="faceOf(id)" :side="mySide" size="sm" />
        </button>
        <button v-for="id in choices.commanderIds" :key="id" type="button" class="commanderChip" :class="{ on: has('defendCommanders', id) }" :aria-pressed="has('defendCommanders', id)" @click="toggle('defendCommanders', id)">{{ nameOf(id) }}</button>
      </div>
      <ActionPreview :preview="defendPreview" />
      <div class="buttonRow">
        <button type="button" class="actionsLineButton" :disabled="!defendPreview?.ok" @click="act(ActionType.DeclareDefense, { unitIds: draft.defendUnits, commanderIds: draft.defendCommanders ?? [] })">{{ t('attack.defend') }}</button>
        <button v-if="valid.includes(ActionType.Retreat)" type="button" class="actionsLineButton" @click="set({ retreat: true })">{{ t('attack.retreatInstead') }}</button>
      </div>
    </div>

    <!-- Feint or press -->
    <div v-else-if="machine === MachineState.FeintDecision" class="step">
      <p class="hint">{{ t('attack.feintHint') }}</p>
    </div>

    <!-- Defense leaders -->
    <div v-else-if="machine === MachineState.DefenseDeclaration" class="step">
      <p class="hint">{{ t('attack.leadHint') }}</p>
      <div class="unitChips">
        <button v-for="id in leaderChoices" :key="id" type="button" class="unitChip" :class="{ on: has('lead', id) }" :aria-pressed="has('lead', id)" :aria-label="unitDescription(id)" @click="toggle('lead', id)">
          <UnitBlock :face="faceOf(id)" :side="mySide" size="sm" />
        </button>
      </div>
      <ActionPreview :preview="leadPreview" />
      <button type="button" class="actionsLineButton" :disabled="!leadPreview?.ok" @click="act(ActionType.LeadDefense, { leaderIds: draft.lead ?? [] })">{{ (draft.lead ?? []).length ? t('attack.lead') : t('attack.leadNone') }}</button>
    </div>

    <!-- Counter-attack -->
    <div v-else-if="machine === MachineState.CounterAttackDecision" class="step">
      <p class="hint">{{ t('attack.counterHint') }}</p>
      <div class="unitChips">
        <button v-for="id in counters" :key="id" type="button" class="unitChip" :class="{ on: has('counter', id) }" :disabled="!has('counter', id) && (draft.counter?.length ?? 0) >= 2" :aria-pressed="has('counter', id)" :aria-label="unitDescription(id)" @click="toggle('counter', id)">
          <UnitBlock :face="faceOf(id)" :side="mySide" size="sm" />
        </button>
      </div>
      <ActionPreview :preview="counterPreview" />
      <button type="button" class="actionsLineButton" :disabled="counterPreview && !counterPreview.ok" @click="act(ActionType.CounterAttack, { unitIds: draft.counter ?? [] })">{{ (draft.counter ?? []).length ? t('attack.counter') : t('attack.counterNone') }}</button>
    </div>

    <!-- Losses, regroup, advance -->
    <div v-else-if="decision" class="step">
      <template v-if="decision.kind === 'OddLoss'">
        <p class="hint">{{ t('attack.oddLoss') }}</p>
        <div class="unitChips">
          <button v-for="id in decision.unitIds" :key="id" type="button" class="unitChip" :class="{ on: draft.odd === id }" :aria-pressed="draft.odd === id" :aria-label="unitDescription(id)" @click="set({ odd: id })">
            <UnitBlock :face="faceOf(id)" :side="mySide" size="sm" />
          </button>
        </div>
        <ActionPreview :preview="lossPreview" />
        <button type="button" class="actionsLineButton" :disabled="!lossPreview?.ok" @click="act(ActionType.AssignLosses, { allocation: { [draft.odd]: 1 } })">{{ t('attack.assign') }}</button>
      </template>
      <template v-else-if="decision.kind === 'ExcessLosses'">
        <p class="hint">{{ t('attack.excessLoss', { amount: owed }) }} ({{ lossSum }} / {{ owed }})</p>
        <div v-for="id in decision.unitIds" :key="id" class="lossRow">
          <UnitBlock :face="faceOf(id)" :side="mySide" size="sm" />
          <span class="unitName">{{ unitDescription(id) }}</span>
          <input type="number" min="0" :max="unitById(id).face.strength" :value="losses[id] ?? 0" :aria-label="t('attack.loss') + ' · ' + unitDescription(id)" @input="set({ losses: { ...losses, [id]: Math.max(0, Number($event.target.value) || 0) } })" />
        </div>
        <ActionPreview :preview="lossPreview" />
        <button type="button" class="actionsLineButton" :disabled="!lossPreview?.ok" @click="act(ActionType.AssignLosses, { allocation })">{{ t('attack.assign') }}</button>
      </template>
      <template v-else-if="decision.kind === 'Regroup'">
        <p class="hint">{{ t('attack.regroupHint') }}</p>
        <div v-for="choice in keepChoices" :key="choice.commanderId" class="keepRow">
          <span class="unitName">{{ nameOf(choice.commanderId) }}</span>
          <div class="unitChips">
            <button v-for="id in choice.unitIds" :key="id" type="button" class="unitChip" :class="{ on: keep[choice.commanderId] === id }" :aria-pressed="keep[choice.commanderId] === id" :aria-label="unitDescription(id)" @click="set({ keep: { ...keep, [choice.commanderId]: id } })">
              <UnitBlock :face="faceOf(id)" :side="mySide" size="sm" />
            </button>
          </div>
        </div>
        <ActionPreview :preview="regroupPreview" />
        <button type="button" class="actionsLineButton" :disabled="!regroupPreview?.ok" @click="act(ActionType.Regroup, { keep })">{{ t('attack.regroup') }}</button>
      </template>
      <template v-else>
        <p class="hint">{{ t('attack.advanceHint') }}</p>
        <div class="unitChips">
          <button v-for="id in decision.unitIds" :key="id" type="button" class="unitChip" :class="{ on: has('advance', id) }" :aria-pressed="has('advance', id)" :aria-label="unitDescription(id)" @click="toggle('advance', id)">
            <UnitBlock :face="faceOf(id)" :side="mySide" size="sm" />
          </button>
          <button v-for="id in advanceCommanders" :key="id" type="button" class="commanderChip" :class="{ on: has('advanceCommanders', id) }" :aria-pressed="has('advanceCommanders', id)" @click="toggle('advanceCommanders', id)">{{ nameOf(id) }}</button>
        </div>
        <ActionPreview :preview="advancePreview" />
        <button type="button" class="actionsLineButton" :disabled="!advancePreview?.ok" @click="act(ActionType.Advance, { unitIds: draft.advance, commanderIds: draft.advanceCommanders ?? [] })">{{ t('attack.advance') }}</button>
      </template>
    </div>

    <!-- Retreat plan (before or after combat) -->
    <div v-if="retreating && plan" class="step">
      <p class="hint">{{ t('attack.retreatHint') }}</p>
      <p class="hint">{{ t('attack.retreatMapHint') }}</p>
      <div v-if="retreatSummary" class="retreatSummary">
        <div class="summaryTitle">{{ t('attack.retreatSummary') }}</div>
        <div v-for="row in retreatSummary.rows" :key="'rs-' + row.id" class="retreatRow">
          <UnitBlock :face="faceOf(row.id)" :side="mySide" size="sm" />
          <span class="unitName">{{ unitDescription(row.id) }}</span>
          <span class="retreatOutcome">{{ retreatRowText(row) }}</span>
        </div>
        <div class="retreatTotal">{{ t('attack.retreatTotal', { steps: retreatSummary.steps }) }}</div>
      </div>
      <div v-for="(group, i) in facts.groups" :key="i" class="lossRow">
        <span class="unitName">{{ t('attack.owes') }}</span>
        <UnitBlock v-for="id in group.unitIds" :key="id" :face="faceOf(id)" :side="mySide" size="sm" />
        <span class="unitName">{{ group.unitIds.reduce((sum, id) => sum + (plan.losses[id] ?? 0), 0) }} / {{ group.steps }}</span>
      </div>
      <div v-for="id in walkers" :key="id" class="lossRow" :class="{ selected: draft.retreatUnit === id }">
        <button type="button" class="unitPick" :class="{ on: draft.retreatUnit === id }" :aria-pressed="draft.retreatUnit === id" :aria-label="t('attack.retreatSelect', { unit: unitDescription(id) })" @click="selectUnit(id)">
          <UnitBlock :face="faceOf(id)" :side="mySide" size="sm" />
          <span class="unitName">{{ unitDescription(id) }}</span>
        </button>
        <input v-if="owesLoss(id)" type="number" min="0" :max="unitById(id).face.strength" :value="plan.losses[id] ?? 0" :aria-label="t('attack.loss') + ' · ' + unitDescription(id)" @input="setLoss(id, $event.target.value)" />
        <select :value="plan.destinations[id] ?? ''" :aria-label="t('attack.destination') + ' · ' + unitDescription(id)" @change="setDestination(id, $event.target.value)">
          <option value="">{{ t('attack.lost') }}</option>
          <option v-for="room in facts.room" :key="room.locale" :value="room.locale">{{ localeName(room.locale) }} ({{ room.free }})</option>
        </select>
      </div>
      <div v-for="[commanderId, ids] in movingCorps" :key="commanderId" class="keepRow">
        <span class="unitName">{{ t('attack.keepWith', { name: nameOf(commanderId) }) }}</span>
        <div class="unitChips">
          <button v-for="id in ids" :key="id" type="button" class="unitChip" :class="{ on: plan.kept[commanderId] === id }" :aria-pressed="plan.kept[commanderId] === id" :aria-label="unitDescription(id)" @click="setKept(commanderId, id)">
            <UnitBlock :face="faceOf(id)" :side="mySide" size="sm" />
          </button>
        </div>
      </div>
      <ActionPreview :preview="retreatPreview" />
      <div class="buttonRow">
        <button type="button" class="actionsLineButton" :disabled="!retreatPreview?.ok" @click="doRetreat">{{ t('attack.retreat') }}</button>
        <button v-if="draft.retreat" type="button" class="actionsLineButton" @click="set({ retreat: false })">{{ t('common.cancel') }}</button>
      </div>
    </div>

    <!-- Pieces picked on the map or here: feint, declare, occupy -->
    <div v-if="mine && picks" class="step picker">
      <p v-if="machine === MachineState.AttackDeclaration" class="hint">{{ t('attack.declareHint') }}</p>
      <p v-else-if="machine === MachineState.Occupying" class="hint">{{ t('attack.occupyHint') }}</p>
      <div v-for="group in groups" :key="group.label">
        <div class="hint groupLabel">{{ t('attack.group.' + group.label) }}</div>
        <div class="unitChips">
          <template v-for="id in group.unitIds" :key="id">
            <button type="button" class="unitChip" :class="{ on: has('attackers', id) }" :aria-pressed="has('attackers', id)" :aria-label="unitDescription(id)" @click="toggle('attackers', id)">
              <UnitBlock :face="faceOf(id)" :side="mySide" size="sm" />
            </button>
            <button v-if="machine === MachineState.AttackDeclaration && has('attackers', id)" type="button" class="leadPill" :class="{ on: has('leaders', id) }" :disabled="!has('leaders', id) && leaders.length >= 2" :aria-pressed="has('leaders', id)" @click="toggle('leaders', id)">{{ t('attack.leads') }}</button>
          </template>
        </div>
      </div>
      <div v-if="command.options.length" class="segmented" role="group" :aria-label="t('command.kind')">
        <button v-for="kind in command.options" :key="kind" type="button" class="actionsLineButton" :class="{ on: command.chosen === kind }" :aria-pressed="command.chosen === kind" @click="set({ command: kind })">{{ t('command.' + kind) }}</button>
      </div>
      <p v-if="command.roadHalt" class="hint">{{ t('attack.roadHalt') }}</p>

      <template v-if="machine === MachineState.FeintDecision">
        <div class="fieldRow">
          <span>{{ t('attack.feintEnd') }}</span>
          <div class="segmented" role="group" :aria-label="t('attack.feintEnd')">
            <button type="button" class="actionsLineButton" :class="{ on: (draft.end ?? 'Reserve') === 'Reserve' }" :aria-pressed="(draft.end ?? 'Reserve') === 'Reserve'" @click="set({ end: 'Reserve' })">{{ t('setup.reserve') }}</button>
            <button type="button" class="actionsLineButton" :class="{ on: draft.end === 'Approach' }" :aria-pressed="draft.end === 'Approach'" @click="set({ end: 'Approach' })">{{ t('attack.onApproach') }}</button>
          </div>
        </div>
        <ActionPreview :preview="feintPreview" />
        <div class="buttonRow">
          <button type="button" class="actionsLineButton" :disabled="!feintPreview?.ok" @click="act(ActionType.DeclareFeint, { orders, end: draft.end ?? 'Reserve' })">{{ t('attack.feint') }}</button>
          <button type="button" class="actionsLineButton" :disabled="!valid.includes(ActionType.PressAttack) || !mayPress(state)" @click="act(ActionType.PressAttack)">{{ t('attack.press') }}</button>
        </div>
      </template>

      <template v-else-if="machine === MachineState.AttackDeclaration">
        <div v-if="wideApproach" class="segmented" role="group" :aria-label="t('attack.width')">
          <button type="button" class="actionsLineButton" :class="{ on: wide }" :aria-pressed="wide" @click="set({ wide: true })">{{ t('approach.wide') }}</button>
          <button type="button" class="actionsLineButton" :class="{ on: !wide }" :aria-pressed="!wide" @click="set({ wide: false })">{{ t('approach.narrow') }}</button>
        </div>
        <div v-if="needsTarget" class="fieldRow">
          <span>{{ t('attack.target') }}</span>
          <div class="unitChips">
            <button v-for="id in struck" :key="id" type="button" class="unitChip" :class="{ on: target === id }" :aria-pressed="target === id" :aria-label="unitDescription(id)" @click="set({ target: id })">
              <UnitBlock :face="faceOf(id)" :side="mySide" size="sm" />
            </button>
          </div>
        </div>
        <ActionPreview :preview="declarePreview" />
        <button type="button" class="actionsLineButton" :disabled="!declarePreview?.ok" @click="act(ActionType.DeclareAttack, { orders, wide, leaderIds: leaders, ...(needsTarget ? { targetLeaderId: target } : {}) })">{{ t('attack.attack') }}</button>
      </template>

      <template v-else>
        <button type="button" class="checkChip" :class="{ on: draft.artilleryStays === true }" :aria-pressed="draft.artilleryStays === true" @click="set({ artilleryStays: draft.artilleryStays !== true })">{{ t('attack.artilleryStays') }}</button>
        <ActionPreview :preview="occupyPreview" />
        <button type="button" class="actionsLineButton" :disabled="!occupyPreview?.ok" @click="act(ActionType.Occupy, { orders, artilleryStays: draft.artilleryStays === true })">{{ t('attack.occupy') }}</button>
      </template>
    </div>
  </div>
</template>

<style scoped>
.attackPanel { text-align: left; font-size: 14px; }
.summary { padding: 5px 7px; margin-bottom: 8px; background: #fbeeee; border-radius: 4px; font-size: 13px; }
.summaryUnits { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; margin-top: 3px; }
.attackProgress { margin-top: 6px; font-size: 11px; color: #555; }
.progressTrack { height: 5px; margin-top: 2px; border-radius: 3px; background: #e3d8c2; overflow: hidden; }
.progressFill { height: 100%; border-radius: 3px; background: #c0392b; transition: width .2s ease; }
.mapPickLegend { display: flex; flex-wrap: wrap; gap: 3px 8px; margin: 0 0 6px; font-size: 11px; color: #555; }
.pickDot { display: inline-block; width: 9px; height: 9px; margin-right: 3px; border: 2px solid; border-radius: 2px; vertical-align: middle; }
.pickDot.eligible { border-color: #fff; background: #ffd400; box-shadow: 0 0 0 1px #b8a230; }
.pickDot.picked { border-color: #ffd400; background: #fff9e9; }
.pickDot.leader { border-color: #16a085; background: #e8f8f4; }
.pickDot.counter { border-color: #e67e22; background: #fdf0e6; }
.pickDot.target { border-color: #c0392b; background: #fdecea; }
.hint { margin: 4px 0; color: #555; font-size: 13px; }
.waiting { text-align: center; }
.step { margin-top: 6px; }
.unitChips { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; margin: 4px 0; }
.unitChip, .commanderChip, .leadPill, .checkChip, .unitPick { display: inline-flex; align-items: center; gap: 3px; padding: 3px 5px; min-height: 0; border: 1px solid #cfc3a6; border-radius: 4px; background: #fffdf4; cursor: pointer; font-size: 13px; color: inherit; }
.unitChip.on, .commanderChip.on, .leadPill.on, .checkChip.on { border-color: #177daf; background: #e1edf5; box-shadow: inset 0 0 0 1px #177daf; }
.unitPick.on { border-color: #8e44ad; background: #f3e8f8; box-shadow: inset 0 0 0 2px #8e44ad; }
.lossRow.selected { background: #faf3fc; border-radius: 4px; }
.retreatSummary { margin: 4px 0 6px; padding: 4px 6px; border: 1px solid #d5c8a8; border-radius: 4px; background: rgba(255, 255, 255, .55); font-size: 12px; }
.summaryTitle { margin-bottom: 2px; font-weight: bold; color: #4d442f; }
.retreatRow { display: flex; align-items: center; gap: 5px; padding: 1px 0; }
.retreatOutcome { margin-left: auto; color: #555; text-align: right; }
.retreatTotal { margin-top: 3px; padding-top: 3px; border-top: 1px solid #e2d8bf; font-weight: bold; color: #7a2c22; }
.leadPill { font-size: 12px; padding: 2px 5px; }
.commanderChip { font-weight: bold; }
.segmented { display: flex; flex-wrap: wrap; gap: 4px; margin: 6px 0; }
.segmented button { flex: 1 1 auto; margin: 0; }
.segmented button.on { background: #e1edf5; border-color: #177daf; box-shadow: inset 0 0 0 1px #177daf; }
.fieldRow { display: flex; flex-wrap: wrap; align-items: center; gap: 5px; margin: 4px 0; }
.groupLabel { font-weight: bold; color: #333; margin-top: 6px; }
.buttonRow { display: flex; flex-wrap: wrap; gap: 5px; margin-top: 4px; }
.lossRow, .keepRow { display: flex; flex-wrap: wrap; align-items: center; gap: 5px; margin: 4px 0; }
.unitName { font-size: 13px; }
.lossRow input[type='number'] { width: 3.5em; font: inherit; padding: 2px 4px; border: 1px solid #998a67; border-radius: 3px; background: #fffdf4; }
select { min-height: 30px; max-width: 100%; font: inherit; font-size: 13px; padding: 2px 22px 2px 6px; border: 1px solid #998a67; border-radius: 3px; background: #fffdf4; }
.actionsLineButton { margin: 0; }
button:focus-visible, select:focus-visible, input:focus-visible { outline: 2px solid #177daf; outline-offset: 2px; }
</style>
