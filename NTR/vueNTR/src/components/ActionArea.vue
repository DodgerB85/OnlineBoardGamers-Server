<script setup>
import { computed } from 'vue'
import { useModelStore } from '../stores/NTRstore'
import * as controller from '../js/NTRcontroller'
import { MachineState } from '../js/engine/index.js'
import { stepKey } from '../js/NTRui'
import SetupPanel from './SetupPanel.vue'
import CommandPanel from './CommandPanel.vue'
import AttackPanel from './AttackPanel.vue'
import { t } from '../i18n'

const store = useModelStore()

const state = computed(() => store.engineState)
const setup = computed(() => [MachineState.AlliedSetup, MachineState.FrenchSetup].includes(state.value.machineState))
const commanding = computed(() => [MachineState.Commanding, MachineState.EndingRide, MachineState.RideRevealed].includes(state.value.machineState))
const canUndo = computed(() => store.undoStack.length > 0 && !store.viewSettings.showLoader)
const winnerName = computed(() => (store.victory ? store.players[store.victory.winner === 'ALLIED' ? 0 : 1]?.name : ''))
const actingNames = computed(() => store.currentPlayers.join(', '))
const errorText = computed(() => store.gameMessages.errorText)
</script>

<template>
  <div id="actionArea" class="actionArea" :class="{ disabled: store.legacySave }">
    <div class="actionHeader">
      <h3>{{ store.isGameOver ? t('action.gameOver') : t(stepKey(state)) }}</h3>
    </div>

    <div v-if="store.legacySave" class="notYourTurn">{{ t('action.legacySave') }}</div>

    <div v-else-if="store.isGameOver" class="gameOver">
      <div v-if="winnerName" class="victoryText">{{ t('victory.winner', { name: winnerName }) }}</div>
    </div>

    <div v-else-if="store.viewSettings.showReplay" class="notYourTurn">{{ t('replay.readOnly') }}</div>

    <template v-else>
      <div v-if="!store.myMove" class="notYourTurn">
        {{ store.isAlliedTurn ? t('action.alliedTurn') : t('action.frenchTurn') }}<span v-if="actingNames"> · {{ actingNames }}</span>
        <span v-if="store.pov >= 0"> - {{ t('action.waiting') }}</span>
      </div>
      <div v-if="errorText" class="gameError" role="alert">{{ errorText }}</div>

      <AttackPanel v-if="state.attack" />
      <template v-else-if="store.myMove">
        <SetupPanel v-if="setup" />
        <CommandPanel v-else-if="commanding" />
      </template>

      <div v-if="store.myMove" class="actionButtons">
        <button @click="controller.undo" :disabled="!canUndo" class="actionsLineButton">{{ t('action.undo') }}</button>
        <button @click="controller.reset" :disabled="!canUndo" class="actionsLineButton">{{ t('action.reset') }}</button>
        <button v-if="store.canResign" class="actionsLineButton" @click="store.viewSettings.showResignPanel = !store.viewSettings.showResignPanel">{{ t('resign.title') }}</button>
      </div>
    </template>
  </div>
</template>

<style scoped>
.actionArea {
  width: 330px;
  flex: none;
  position: sticky;
  top: 12px;
  max-height: var(--map-height);
  overflow-y: auto;
  box-sizing: border-box;
  background: #fff9e9;
  border: 1px solid #aa9b77;
  border-radius: 5px;
  padding: 12px;
  font-size: 16px;
  font-weight: 400;
  text-align: left;
}
.actionArea.disabled { opacity: 0.6; pointer-events: none; }
.actionHeader { margin-bottom: 10px; padding-bottom: 10px; border-bottom: 1px solid #c4b894; }
.actionHeader h3 { margin: 0; font-size: 17px; }
.actionsLineButton { margin: 0; }
.notYourTurn, .gameOver { padding: 12px 6px; color: #7f8c8d; font-style: italic; text-align: center; }
.victoryText { color: #2c3e50; font-style: normal; font-weight: bold; }
.gameError { margin: 8px 0; padding: 6px 8px; border-radius: 4px; background: #fdecea; color: #c0392b; font-size: 0.8rem; }
.actionButtons { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 12px; }
</style>
