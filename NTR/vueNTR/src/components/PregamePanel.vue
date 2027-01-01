<script setup>
// Pre-game side choice and morale auction: the active seat chooses a side or bids, everyone else reads the state.
import { computed, ref, watch } from 'vue'
import { useModelStore } from '../stores/NTRstore'
import * as controller from '../js/NTRcontroller'
import { t } from '../i18n'
import { ActionType, MAX_BID, MachineState, Side } from '../js/engine/index.js'
import { STARTING_MORALE } from '../js/engine/pieces.js'
import { errorText, previewAction, sideKey } from '../js/NTRui'

const store = useModelStore()
const state = computed(() => store.engineState)
const machine = computed(() => state.value.machineState)
const sideChoice = computed(() => state.value.sideChoice)
const active = computed(() => state.value.activePlayerIds.includes(store.viewerId))
const globalSideChoice = computed(() => sideChoice.value?.mode === 'auction')
const highBid = computed(() => sideChoice.value?.highBid ?? 0)
const maxBid = computed(() => state.value.maxBid ?? MAX_BID)
const bid = computed(() => (globalSideChoice.value ? highBid.value : 0))
const amount = ref(1)

watch(
  () => [machine.value, sideChoice.value?.highBid, sideChoice.value?.actorId, maxBid.value],
  () => {
    amount.value = Math.min(maxBid.value, highBid.value + 1)
  },
  { immediate: true }
)

const nameOfSeat = (seat) => store.players[Number(seat)]?.name || store.players[Number(seat)]?.username || ''
const actorName = computed(() => nameOfSeat(state.value.activePlayerIds[0]))
const highBidderName = computed(() =>
  sideChoice.value?.highBidderId === undefined ? '' : nameOfSeat(sideChoice.value.highBidderId)
)
const sides = [Side.Allied, Side.French]
const handicapFor = (side) => (side === Side.Allied ? store.handicap.allied : store.handicap.french)
const moraleAfter = (side) => STARTING_MORALE[side] - handicapFor(side) - bid.value
const canChoose = (side) => active.value && moraleAfter(side) >= 1
const sideName = (side) => t('map.' + sideKey(side))

const bidActions = computed(() => (active.value && machine.value === MachineState.Bidding ? [{ type: ActionType.PlaceBid, playerId: store.viewerId, amount: Number(amount.value) }, { type: ActionType.PassBid, playerId: store.viewerId }] : []))
const bidPreview = computed(() => {
  if (!active.value || machine.value !== MachineState.Bidding) return null
  return previewAction(state.value, { type: ActionType.PlaceBid, playerId: store.viewerId, amount: Number(amount.value) })
})
const canPass = computed(() => bidActions.value.some((action) => action.type === ActionType.PassBid) && previewAction(state.value, { type: ActionType.PassBid, playerId: store.viewerId }).ok)

function placeBid() {
  if (!bidPreview.value?.ok) return
  controller.act({ type: ActionType.PlaceBid, amount: Number(amount.value) })
}
function pass() {
  if (canPass.value) controller.act({ type: ActionType.PassBid })
}
function choose(side) {
  if (canChoose(side)) controller.act({ type: ActionType.ChooseSide, side })
}
</script>

<template>
  <div class="pregamePanel">
    <template v-if="machine === MachineState.Bidding">
      <p v-if="highBid < maxBid" class="hint">{{ t('pregame.bidHint', { min: highBid + 1, max: maxBid }) }}</p>
      <div class="bidLine">
        <span>{{ t('pregame.highBid') }}:</span>
        <strong v-if="highBid > 0">{{ highBid }}</strong>
        <strong v-else>{{ t('pregame.noBid') }}</strong>
        <span v-if="highBidderName">— {{ highBidderName }}</span>
      </div>
      <p v-if="!active" class="waiting">{{ t('pregame.waitingBid', { name: actorName }) }}</p>
      <template v-else>
        <div class="bidControls">
          <template v-if="highBid < maxBid">
            <label>
              {{ t('pregame.bid') }}
              <input v-model.number="amount" type="number" :min="highBid + 1" :max="maxBid" step="1" :aria-label="t('pregame.bid')" />
            </label>
            <button type="button" class="actionsLineButton" :disabled="!bidPreview?.ok" @click="placeBid">{{ t('pregame.bid') }}</button>
          </template>
          <button type="button" class="actionsLineButton" :disabled="!canPass" @click="pass">{{ t('pregame.pass') }}</button>
        </div>
        <div v-if="highBid < maxBid && bidPreview && !bidPreview.ok" class="problem" role="alert">{{ errorText(bidPreview.error, t) }}</div>
      </template>
    </template>

    <template v-else-if="machine === MachineState.ChoosingSide">
      <p class="hint">
        {{ globalSideChoice && bid > 0 ? t('pregame.wonAuction', { name: actorName, bid }) : t('pregame.chooseHint', { name: actorName }) }}
      </p>
      <p v-if="!active" class="waiting">{{ t('pregame.waitingChoose', { name: actorName }) }}</p>
      <div v-else class="sideChoices">
        <button
          v-for="side in sides"
          :key="side"
          type="button"
          class="actionsLineButton sideChoiceButton"
          :disabled="!canChoose(side)"
          @click="choose(side)"
        >
          {{ t('pregame.commandSide', { side: sideName(side), morale: moraleAfter(side) }) }}
        </button>
      </div>
      <p v-if="globalSideChoice && bid > 0 && active" class="hint">{{ t('pregame.bidApplies', { bid }) }}</p>
    </template>
  </div>
</template>

<style scoped>
.pregamePanel { text-align: left; font-size: 14px; }
.hint { margin: 4px 0; color: #555; font-size: 13px; }
.waiting { margin: 8px 0; text-align: center; font-style: italic; color: #555; }
.bidLine { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px; margin: 6px 0; }
.bidControls { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin: 6px 0; }
.bidControls label { display: inline-flex; align-items: center; gap: 4px; }
.bidControls input { width: 4.5em; min-height: 30px; box-sizing: border-box; font: inherit; padding: 2px 4px; border: 1px solid #998a67; border-radius: 3px; background: #fffdf4; }
.sideChoices { display: flex; flex-direction: column; gap: 6px; margin-top: 8px; }
.sideChoiceButton { width: 100%; margin: 0; }
.problem { margin: 6px 0; padding: 4px 6px; border-radius: 4px; background: #fdecea; color: #c0392b; font-size: 13px; }
.actionsLineButton { margin: 0; }
button:focus-visible, input:focus-visible { outline: 2px solid #177daf; outline-offset: 2px; }
</style>
