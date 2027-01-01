<script setup>
import { computed } from 'vue'
import { useModelStore } from '../stores/NTRstore'
import * as controller from '../js/NTRcontroller'
import * as view from '../js/NTRview'
import * as IO from '../backend/NTR_IO'
import { broadcastGameUpdate } from '../backend/NTRwebsocket'
import { MachineState } from '../js/engine/index.js'
import { stepKey } from '../js/NTRui'
import { t } from '../i18n'
import SetupPanel from './SetupPanel.vue'
import CommandPanel from './CommandPanel.vue'
import AttackPanel from './AttackPanel.vue'
import GameOverPanel from './GameOverPanel.vue'
import PregamePanel from './PregamePanel.vue'

const store = useModelStore()

const state = computed(() => store.engineState)
const pregame = computed(() => [MachineState.Bidding, MachineState.ChoosingSide].includes(state.value.machineState))
const setup = computed(() => [MachineState.AlliedSetup, MachineState.FrenchSetup].includes(state.value.machineState))
const commanding = computed(() => [MachineState.Commanding, MachineState.EndingRide, MachineState.RideRevealed].includes(state.value.machineState))
const canUndo = computed(() => store.undoStack.length > 0 && !store.viewSettings.showLoader)
const actingNames = computed(() => store.currentPlayers.join(', '))
const errorText = computed(() => store.gameMessages.errorText)
const resigning = computed(() => store.viewSettings.showResignPanel && store.canResign)
const confirmingResign = computed({
  get: () => store.viewSettings.confirmingResign === true,
  set: (value) => { store.viewSettings.confirmingResign = value },
})

async function resign() {
  confirmingResign.value = true
  try {
    const result = await IO.resign(store.gameID, store.latestUpdate, store.players[store.pov]?.username)
    if (result?.syncError) {
      store.gameMessages.errorText = t('resign.sync')
      return
    }
    if (!result) return
    store.latestUpdate = result.latestUpdate
    store.savedActions = store.actions.length
    broadcastGameUpdate()
    window.location.reload()
  } catch (error) {
    console.error('Error resigning:', error)
    store.gameMessages.errorText = t('resign.failed')
  } finally {
    confirmingResign.value = false
  }
}
</script>

<template>
  <div id="actionArea" class="actionArea">
    <div class="actionHeader">
      <h3>{{ store.isGameOver ? t('action.gameOver') : resigning ? t('resign.title') : t(stepKey(state)) }}</h3>
    </div>

    <GameOverPanel v-if="store.isGameOver" />

    <div v-else-if="store.viewSettings.showReplay" class="notYourTurn">{{ t('replay.readOnly') }}</div>

    <template v-else-if="resigning">
      <div class="resignConfirm" role="alertdialog" :aria-label="t('resign.title')">
        <p class="resignQuestion">{{ t('resign.question') }}</p>
        <p>{{ t('resign.carryOn') }}</p>
        <p>{{ t('resign.aim') }}</p>
        <img class="resignImage" :src="view.getImage('resign')" :alt="t('resign.title')" />
        <div class="resignButtons">
          <button type="button" class="actionsLineButton" @click="store.viewSettings.showResignPanel = false">{{ t('resign.keepPlaying') }}</button>
          <button type="button" class="actionsLineButton" :disabled="confirmingResign || store.viewSettings.showLoader" :title="t('resign.resignGame')" @click="resign">{{ t('resign.confirm') }}</button>
        </div>
      </div>
    </template>

    <template v-else>
      <div v-if="!store.myMove && !state.attack && !pregame" class="notYourTurn">
        <span v-if="actingNames">{{ actingNames }}</span>
        <span v-if="store.pov >= 0"> — {{ t('action.waiting') }}</span>
      </div>
      <div v-if="errorText" class="gameError" role="alert">{{ errorText }}</div>

      <PregamePanel v-if="pregame" />
      <AttackPanel v-else-if="state.attack" />
      <template v-else-if="store.myMove">
        <SetupPanel v-if="setup" />
        <CommandPanel v-else-if="commanding" />
      </template>

      <div v-if="store.myMove" class="actionButtons">
        <template v-if="!pregame">
          <button type="button" class="actionsLineButton" @click="controller.undo" :disabled="!canUndo">{{ t('action.undo') }}</button>
          <button type="button" class="actionsLineButton" @click="controller.reset" :disabled="!canUndo">{{ t('action.reset') }}</button>
        </template>
        <button v-if="store.canResign" type="button" class="actionsLineButton resignButton" @click="store.viewSettings.showResignPanel = !store.viewSettings.showResignPanel">{{ t('resign.title') }}</button>
      </div>
    </template>
  </div>
</template>

<style scoped>
.actionArea {
  width: 300px;
  flex: 0 1 300px;
  position: sticky;
  top: 8px;
  max-height: var(--map-height);
  overflow-y: auto;
  box-sizing: border-box;
  background: #fff9e9;
  border: 1px solid #aa9b77;
  border-radius: 5px;
  padding: 10px;
  font-size: 15px;
  font-weight: 400;
  text-align: left;
}
.actionHeader { margin-bottom: 8px; padding-bottom: 8px; border-bottom: 1px solid #c4b894; }
.actionHeader h3 { margin: 0; font-size: 17px; }
.actionsLineButton { margin: 0; }
.notYourTurn { padding: 10px 4px; color: #5f6b6d; font-style: italic; text-align: center; }
.gameError { margin: 8px 0; padding: 6px 8px; border-radius: 4px; background: #fdecea; color: #c0392b; font-size: 0.85rem; }
.actionButtons { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; padding-top: 8px; border-top: 1px solid #e2d8bf; align-items: center; }
.resignButton { margin-left: auto; }
.resignConfirm { text-align: center; }
.resignQuestion { font-weight: bold; }
.resignImage { width: 180px; max-width: 100%; height: auto; margin: 8px auto; border: 1px solid #aa9b77; display: block; }
.resignButtons { display: flex; flex-wrap: wrap; justify-content: center; gap: 8px; }
.resignButtons .actionsLineButton { margin: 0; }
</style>
