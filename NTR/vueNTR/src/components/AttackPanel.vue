<script setup>
// One panel for the whole attack: threat answered, feint or press, lead the defense, declare, counter-attack, losses, retreat, occupy.
// Controls appear only for the player the engine waits for; everyone else reads the status.
import { computed, watch } from 'vue'
import { useModelStore } from '../stores/NTRstore'
import * as controller from '../js/NTRcontroller'
import { t } from '../i18n'
import ActionPreview from './ActionPreview.vue'
import { validActionTypes, visibleFace } from '../js/engine/index.js'
import { commanderDefinition } from '../js/engine/pieces.js'
import { AUSTERLITZ } from '../js/engine/austerlitz.js'
import {
  ActionType, MachineState, approachName, attackCommand, attackerGroups, counterCandidates, defaultRetreat, defenseChoices, defenseLeaderCandidates,
  faceGlyph, localeName, mayPress, previewAction, retreatFacts,
} from '../js/NTRui'

const store = useModelStore()
const state = computed(() => store.engineState)
const attack = computed(() => state.value.attack)
const machine = computed(() => state.value.machineState)
const me = computed(() => store.viewerId)
const mine = computed(() => store.myMove && state.value.activePlayerIds.includes(me.value))
const valid = computed(() => (mine.value ? validActionTypes(state.value, me.value) : []))
const draft = computed(() => store.draft)
const set = (patch) => (store.draft = { ...store.draft, ...patch })

const unitById = (id) => state.value.units.find((unit) => unit.id === id)
const glyph = (id) => {
  const unit = unitById(id)
  return unit ? faceGlyph(visibleFace(state.value, unit, me.value)) : '?'
}
const standing = (ids) => ids.filter(unitById) // a leader may have been eliminated in the combat
const nameOf = (id) => commanderDefinition(id).name
const sideName = (playerId) => (playerId === state.value.players[0].playerId ? t('map.allied') : t('map.french'))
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
const groups = computed(() => (mine.value && picks.value ? attackerGroups(state.value, mayRide.value) : []))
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
    const ids = attackerGroups(state.value, mayRide.value).flatMap((group) => group.unitIds)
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
watch(retreating, (on) => on && set({ plan: defaultRetreat(state.value) }), { immediate: true })
const walkers = computed(() => (facts.value ? facts.value.unitIds.filter((id) => unitById(id).face.type !== 'Artillery') : []))
const owesLoss = (id) => facts.value.groups.some((group) => group.unitIds.includes(id))
const groupOf = (group) => `${group.unitIds.map(glyph).join(' ')}: ${group.unitIds.reduce((sum, id) => sum + (plan.value.losses[id] ?? 0), 0)} / ${group.steps}`
const retreatPreview = computed(() => (plan.value ? prev(ActionType.Retreat, { losses: plan.value.losses, destinations: plan.value.destinations, kept: plan.value.kept }) : null))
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
      <div v-if="attack.defendingUnitIds.length">{{ t('attack.defenders') }}: {{ attack.defendingUnitIds.length }}<span v-if="standing(attack.defenseLeaderIds).length"> · {{ t('attack.defenseLeaders') }}: {{ standing(attack.defenseLeaderIds).map(glyph).join(' ') }}</span></div>
      <div v-if="standing(attack.attackLeaderIds).length">{{ t('attack.attackLeaders') }}: {{ standing(attack.attackLeaderIds).map(glyph).join(' ') }}</div>
      <div v-if="attack.feint">{{ t('attack.feinted') }}</div>
    </div>

    <p v-if="!mine" class="hint">{{ t('attack.waiting', { side: sideName(state.activePlayerIds[0]) }) }}</p>

    <!-- Defense response: defend with reserve pieces, or retreat -->
    <div v-else-if="machine === MachineState.DefenseResponse && !draft.retreat" class="step">
      <p class="hint">{{ t('attack.defendHint') }}</p>
      <label v-for="id in choices.unitIds" :key="id" class="pick"><input type="checkbox" :checked="has('defendUnits', id)" @change="toggle('defendUnits', id)" /> {{ glyph(id) }}</label>
      <label v-for="id in choices.commanderIds" :key="id" class="pick"><input type="checkbox" :checked="has('defendCommanders', id)" @change="toggle('defendCommanders', id)" /> {{ nameOf(id) }}</label>
      <ActionPreview :preview="defendPreview" />
      <button class="actionsLineButton" :disabled="!defendPreview?.ok" @click="act(ActionType.DeclareDefense, { unitIds: draft.defendUnits, commanderIds: draft.defendCommanders ?? [] })">{{ t('attack.defend') }}</button>
      <button v-if="valid.includes(ActionType.Retreat)" class="actionsLineButton" @click="set({ retreat: true })">{{ t('attack.retreatInstead') }}</button>
    </div>

    <!-- Feint or press -->
    <div v-else-if="machine === MachineState.FeintDecision" class="step">
      <p class="hint">{{ t('attack.feintHint') }}</p>
    </div>

    <!-- Defense leaders -->
    <div v-else-if="machine === MachineState.DefenseDeclaration" class="step">
      <p class="hint">{{ t('attack.leadHint') }}</p>
      <label v-for="id in leaderChoices" :key="id" class="pick"><input type="checkbox" :checked="has('lead', id)" @change="toggle('lead', id)" /> {{ glyph(id) }}</label>
      <ActionPreview :preview="leadPreview" />
      <button class="actionsLineButton" :disabled="!leadPreview?.ok" @click="act(ActionType.LeadDefense, { leaderIds: draft.lead ?? [] })">{{ (draft.lead ?? []).length ? t('attack.lead') : t('attack.leadNone') }}</button>
    </div>

    <!-- Counter-attack -->
    <div v-else-if="machine === MachineState.CounterAttackDecision" class="step">
      <p class="hint">{{ t('attack.counterHint') }}</p>
      <label v-for="id in counters" :key="id" class="pick"><input type="checkbox" :checked="has('counter', id)" :disabled="!has('counter', id) && draft.counter?.length >= 2" @change="toggle('counter', id)" /> {{ glyph(id) }}</label>
      <ActionPreview :preview="counterPreview" />
      <button class="actionsLineButton" :disabled="counterPreview && !counterPreview.ok" @click="act(ActionType.CounterAttack, { unitIds: draft.counter ?? [] })">{{ (draft.counter ?? []).length ? t('attack.counter') : t('attack.counterNone') }}</button>
    </div>

    <!-- Losses, regroup, advance -->
    <div v-else-if="decision" class="step">
      <template v-if="decision.kind === 'OddLoss'">
        <p class="hint">{{ t('attack.oddLoss') }}</p>
        <label v-for="id in decision.unitIds" :key="id" class="pick"><input type="radio" name="odd" :checked="draft.odd === id" @change="set({ odd: id })" /> {{ glyph(id) }}</label>
        <ActionPreview :preview="lossPreview" />
        <button class="actionsLineButton" :disabled="!lossPreview?.ok" @click="act(ActionType.AssignLosses, { allocation: { [draft.odd]: 1 } })">{{ t('attack.assign') }}</button>
      </template>
      <template v-else-if="decision.kind === 'ExcessLosses'">
        <p class="hint">{{ t('attack.excessLoss', { amount: owed }) }} ({{ lossSum }} / {{ owed }})</p>
        <label v-for="id in decision.unitIds" :key="id" class="pick">{{ glyph(id) }}
          <input type="number" min="0" :max="unitById(id).face.strength" :value="losses[id] ?? 0" :aria-label="glyph(id)" @input="set({ losses: { ...losses, [id]: Math.max(0, Number($event.target.value) || 0) } })" />
        </label>
        <ActionPreview :preview="lossPreview" />
        <button class="actionsLineButton" :disabled="!lossPreview?.ok" @click="act(ActionType.AssignLosses, { allocation })">{{ t('attack.assign') }}</button>
      </template>
      <template v-else-if="decision.kind === 'Regroup'">
        <p class="hint">{{ t('attack.regroupHint') }}</p>
        <label v-for="choice in keepChoices" :key="choice.commanderId" class="pick">{{ nameOf(choice.commanderId) }}
          <select :value="keep[choice.commanderId]" @change="set({ keep: { ...keep, [choice.commanderId]: $event.target.value } })">
            <option v-for="id in choice.unitIds" :key="id" :value="id">{{ glyph(id) }}</option>
          </select>
        </label>
        <ActionPreview :preview="regroupPreview" />
        <button class="actionsLineButton" :disabled="!regroupPreview?.ok" @click="act(ActionType.Regroup, { keep })">{{ t('attack.regroup') }}</button>
      </template>
      <template v-else>
        <p class="hint">{{ t('attack.advanceHint') }}</p>
        <label v-for="id in decision.unitIds" :key="id" class="pick"><input type="checkbox" :checked="has('advance', id)" @change="toggle('advance', id)" /> {{ glyph(id) }}</label>
        <label v-for="id in advanceCommanders" :key="id" class="pick"><input type="checkbox" :checked="has('advanceCommanders', id)" @change="toggle('advanceCommanders', id)" /> {{ nameOf(id) }}</label>
        <ActionPreview :preview="advancePreview" />
        <button class="actionsLineButton" :disabled="!advancePreview?.ok" @click="act(ActionType.Advance, { unitIds: draft.advance, commanderIds: draft.advanceCommanders ?? [] })">{{ t('attack.advance') }}</button>
      </template>
    </div>

    <!-- Retreat plan (before or after combat) -->
    <div v-if="retreating && plan" class="step">
      <p class="hint">{{ t('attack.retreatHint') }}</p>
      <div v-for="(group, i) in facts.groups" :key="i" class="hint">{{ t('attack.owes') }} {{ groupOf(group) }}</div>
      <div v-for="id in walkers" :key="id" class="pick">
        {{ glyph(id) }}
        <input v-if="owesLoss(id)" type="number" min="0" :max="unitById(id).face.strength" :value="plan.losses[id] ?? 0" :aria-label="t('attack.loss')" @input="setLoss(id, $event.target.value)" />
        <select :value="plan.destinations[id] ?? ''" :aria-label="t('attack.destination')" @change="setDestination(id, $event.target.value)">
          <option value="">{{ t('attack.lost') }}</option>
          <option v-for="room in facts.room" :key="room.locale" :value="room.locale">{{ localeName(room.locale) }} ({{ room.free }})</option>
        </select>
      </div>
      <div v-for="[commanderId, ids] in movingCorps" :key="commanderId" class="pick">
        {{ t('attack.keepWith', { name: nameOf(commanderId) }) }}
        <select :value="plan.kept[commanderId]" @change="setKept(commanderId, $event.target.value)">
          <option v-for="id in ids" :key="id" :value="id">{{ glyph(id) }}</option>
        </select>
      </div>
      <ActionPreview :preview="retreatPreview" />
      <button class="actionsLineButton" :disabled="!retreatPreview?.ok" @click="doRetreat">{{ t('attack.retreat') }}</button>
      <button v-if="draft.retreat" class="actionsLineButton" @click="set({ retreat: false })">{{ t('common.cancel') }}</button>
    </div>

    <!-- Pieces picked on the map or here: feint, declare, occupy -->
    <div v-if="mine && picks" class="step picker">
      <p v-if="machine === MachineState.AttackDeclaration" class="hint">{{ t('attack.declareHint') }}</p>
      <p v-else-if="machine === MachineState.Occupying" class="hint">{{ t('attack.occupyHint') }}</p>
      <div v-for="group in groups" :key="group.label">
        <div class="hint">{{ t('attack.group.' + group.label) }}</div>
        <label v-for="id in group.unitIds" :key="id" class="pick">
          <input type="checkbox" :checked="has('attackers', id)" @change="toggle('attackers', id)" /> {{ glyph(id) }}
          <label v-if="machine === MachineState.AttackDeclaration && has('attackers', id)" class="lead"><input type="checkbox" :checked="has('leaders', id)" :disabled="!has('leaders', id) && leaders.length >= 2" @change="toggle('leaders', id)" /> {{ t('attack.leads') }}</label>
        </label>
      </div>
      <div v-if="command.options.length" class="kindSwitch" role="group" :aria-label="t('command.kind')">
        <button v-for="kind in command.options" :key="kind" class="actionsLineButton" :class="{ on: command.chosen === kind }" :aria-pressed="command.chosen === kind" @click="set({ command: kind })">{{ t('command.' + kind) }}</button>
      </div>
      <p v-if="command.roadHalt" class="hint">{{ t('attack.roadHalt') }}</p>

      <template v-if="machine === MachineState.FeintDecision">
        <label class="pick">{{ t('attack.feintEnd') }}
          <select :value="draft.end ?? 'Reserve'" @change="set({ end: $event.target.value })">
            <option value="Reserve">{{ t('setup.reserve') }}</option>
            <option value="Approach">{{ t('attack.onApproach') }}</option>
          </select>
        </label>
        <ActionPreview :preview="feintPreview" />
        <button class="actionsLineButton" :disabled="!feintPreview?.ok" @click="act(ActionType.DeclareFeint, { orders, end: draft.end ?? 'Reserve' })">{{ t('attack.feint') }}</button>
        <button class="actionsLineButton" :disabled="!valid.includes(ActionType.PressAttack) || !mayPress(state)" @click="act(ActionType.PressAttack)">{{ t('attack.press') }}</button>
      </template>

      <template v-else-if="machine === MachineState.AttackDeclaration">
        <div v-if="wideApproach" class="kindSwitch" role="group" :aria-label="t('attack.width')">
          <button class="actionsLineButton" :class="{ on: wide }" :aria-pressed="wide" @click="set({ wide: true })">{{ t('approach.wide') }}</button>
          <button class="actionsLineButton" :class="{ on: !wide }" :aria-pressed="!wide" @click="set({ wide: false })">{{ t('approach.narrow') }}</button>
        </div>
        <label v-if="needsTarget" class="pick">{{ t('attack.target') }}
          <select :value="target" @change="set({ target: $event.target.value })"><option v-for="id in struck" :key="id" :value="id">{{ glyph(id) }}</option></select>
        </label>
        <ActionPreview :preview="declarePreview" />
        <button class="actionsLineButton" :disabled="!declarePreview?.ok" @click="act(ActionType.DeclareAttack, { orders, wide, leaderIds: leaders, ...(needsTarget ? { targetLeaderId: target } : {}) })">{{ t('attack.attack') }}</button>
      </template>

      <template v-else>
        <label class="pick"><input type="checkbox" :checked="draft.artilleryStays" @change="set({ artilleryStays: $event.target.checked })" /> {{ t('attack.artilleryStays') }}</label>
        <ActionPreview :preview="occupyPreview" />
        <button class="actionsLineButton" :disabled="!occupyPreview?.ok" @click="act(ActionType.Occupy, { orders, artilleryStays: draft.artilleryStays === true })">{{ t('attack.occupy') }}</button>
      </template>
    </div>
  </div>
</template>

<style scoped>
.attackPanel { text-align: left; font-size: 0.85rem; }
.summary { padding: 4px 6px; margin-bottom: 8px; background: #fbeeee; border-radius: 4px; }
.hint { margin: 4px 0; color: #666; font-size: 0.8rem; }
.pick { display: flex; align-items: center; gap: 6px; margin: 3px 0; }
.lead { margin-left: auto; font-size: 0.75rem; }
.step { margin-top: 6px; }
.kindSwitch { display: flex; gap: 4px; margin: 6px 0; }
.kindSwitch button { flex: 1; margin: 0; }
.kindSwitch button.on { background: lightblue; }
input[type='number'] { width: 3.5em; }
.actionsLineButton { margin: 4px 6px 0 0; }
</style>
