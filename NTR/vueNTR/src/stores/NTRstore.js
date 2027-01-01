import { defineStore } from 'pinia'
import { reactive, ref, shallowRef, computed } from 'vue'
import { MachineState, Side, SideSelection, visibleFace } from '../js/engine/index.js'
import { handoffSeats, playerIdOfSeat } from '../js/NTRsave'
import * as rf from '../js/NTRreference'
import { emptySelection, enginePlayerIdForSeat, sideKey, sideOfPlayer, sideOfSeat } from '../js/NTRui'

export const useModelStore = defineStore('model', () => {
  // Game metadata
  const gameID = ref(0)
  const gameName = ref('')
  const gameData = ref('')
  const finishedGame = ref(false)
  const latestUpdate = ref(0)
  const pov = ref(-99) // -99=observer, -9=authenticated non-player, -1=admin, 0-7=player seat

  // Player data
  const players = ref([])
  const playerNames = ref([])
  const currentPlayers = ref([])
  const scenario = ref('dec_01')
  const santon = ref(false)
  const sideSelection = ref(SideSelection.Random)
  const handicap = ref({ allied: 0, french: 0 })
  const teamSize = ref(1)
  const teamRules = ref('shared')
  const practice = ref(false) // one user plays both seats

  // Engine position (plain JSON) and the actions applied from the opening state.
  // savedActions = how many of them the server already has; undoStack = states before each local action since the last barrier.
  const engineState = shallowRef(null)
  const actions = shallowRef([])
  const savedActions = ref(0)
  const undoStack = shallowRef([])
  // A position being reviewed in the replay; null while playing live
  const replayState = shallowRef(null)

  // View settings
  const viewSettings = ref({
    showChat: false,
    showBug: false,
    showNotes: false,
    showHistory: false,
    showRewindPanel: false,
    showResignPanel: false,
    confirmingResign: false,
    setupFocus: null,
    showReplay: false,
    isSendingChat: false,
    isSavingNotes: false,
    mapView: { x: 0, y: 0, scale: 1 },
    mapAids: { orientation: 'north', localeNumbers: false, capacities: false, objectives: false, approachBars: false, hideUnits: false, turnMoves: false },
    generatingReplay: false,
    replayProgress: 0,
    replayAtBottom: false,
    performingRewind: false,
    showLoader: false,
  })

  // Kickout data
  const secondsToNextKickout = ref(0)
  const kickoutRequired = ref(0)
  const kickoutFlexiData = ref([]) // [[username, flexi seconds used], ...]

  // Votes
  const deleteVotesData = ref({})
  const statsExcludeVotesData = ref({})

  const chatData = ref([]) // [name, ms, text], newest first
  const connected = ref(true) // the live socket is open, or the last poll reached the server
  const notes = ref('')

  const replayIndex = ref(-1)
  const historyHighlights = reactive({ unitIds: [], commanderIds: [], locales: [], approaches: [], moves: [] })
  function clearHistoryHighlights() {
    historyHighlights.unitIds.splice(0)
    historyHighlights.commanderIds.splice(0)
    historyHighlights.locales.splice(0)
    historyHighlights.approaches.splice(0)
    historyHighlights.moves.splice(0)
  }

  // Shared by the map and the panel: the pieces picked to move (kind Corps/Detach/Unit) and the approach to threaten.
  const selection = ref(emptySelection())
  // Ids of the group of pieces last clicked on the map, listed by the inspector (any side)
  const inspected = ref([])
  // Choices being made in the panel (deployment, attack declaration, retreat...), dropped whenever the position changes.
  const draft = ref({})
  // When a game ends: {winner: 'allied'|'french'}, from the position, or from the server when a player left it unfinished
  const positionVictory = ref(null)
  const winnerSeats = ref([])
  const victory = computed({
    get: () => positionVictory.value ?? (finishedGame.value && winnerSeats.value.length ? { winner: sideKey(sideOfSeat(engineState.value, winnerSeats.value[0])) } : null),
    set: (value) => (positionVictory.value = value),
  })
  // Save/sync feedback shown to the player
  const gameMessages = reactive({ errorText: '', successText: '', chatErrorText: '', notesErrorText: '' })

  // The live position or the one being replayed
  const viewState = computed(() => replayState.value ?? engineState.value)
  const activeSeats = computed(() => (engineState.value ? handoffSeats(engineState.value) : []))
  const turn = computed(() => Math.max(1, engineState.value?.rounds.count ?? 1))
  const isPregame = computed(() => [MachineState.Bidding, MachineState.ChoosingSide].includes(engineState.value?.machineState))
  const isGameOver = computed(() => finishedGame.value || engineState.value?.machineState === MachineState.EndOfGame)
  // The server's phase column: the side whose turn it is (not who must answer an attack inside that turn).
  const phase = computed(() => {
    if (isGameOver.value) return rf.PHASE_GAME_OVER
    const state = engineState.value
    const setup = state && [MachineState.AlliedSetup, MachineState.FrenchSetup].includes(state.machineState)
    const side = !setup && state?.turnPlayerId !== undefined ? sideOfPlayer(state, state.turnPlayerId) : sideOfSeat(state, activeSeats.value[0])
    if (side) return side === Side.French ? rf.PHASE_FRENCH_TURN : rf.PHASE_ALLIED_TURN
    const turnSeat = setup || state?.turnPlayerId === undefined ? activeSeats.value[0] : Number(state.turnPlayerId)
    return turnSeat === 1 ? rf.PHASE_FRENCH_TURN : rf.PHASE_ALLIED_TURN
  })
  const isAlliedTurn = computed(() => phase.value === rf.PHASE_ALLIED_TURN)
  const canResign = computed(() => pov.value >= 0 && !isGameOver.value && !practice.value)
  const myMove = computed(() => {
    if (isGameOver.value || viewSettings.value.showReplay || pov.value < 0 || !players.value[pov.value]) return false
    return practice.value || activeSeats.value.includes(pov.value)
  })
  // The seat "you" are: the acting seat in a practice game, else your own (negative for a spectator)
  const viewerSeat = computed(() => (practice.value && pov.value >= 0 ? (activeSeats.value[0] ?? 0) : pov.value))
  // Whose blocks the browser may show: the acting seat in a practice game, the viewer's own seat, nobody's for a spectator.
  const viewerId = computed(() => {
    return viewerSeat.value >= 0 ? enginePlayerIdForSeat(engineState.value, viewerSeat.value) : undefined
  })

  // Units and commanders on the map as the viewer sees them; a face the viewer may not know is shown as unknown.
  const board = computed(() => {
    const state = viewState.value
    if (!state) return { units: [], morale: { allied: 0, french: 0 } }
    const sideOf = (playerId) => sideKey(sideOfPlayer(state, playerId))
    const units = state.units.filter((unit) => unit.position).map((unit) => {
      const face = visibleFace(state, unit, viewerId.value)
      return {
        id: unit.id, kind: 'unit', side: sideOf(unit.playerId), locale: String(unit.position.locale), approach: unit.position.approach,
        commanderId: unit.commanderId, type: face?.type ?? '?', strength: face?.strength ?? 0, guard: face?.guard === true,
        fixed: unit.fixed === true, moved: (unit.movesThisTurn ?? 0) > 0, seen: unit.shown !== undefined, mine: unit.playerId === viewerId.value,
      }
    })
    const commanders = state.commanders.filter((commander) => commander.position && !commander.eliminated).map((commander) => ({
      id: commander.id, kind: 'commander', side: sideOf(commander.playerId), locale: String(commander.position.locale), approach: commander.position.approach,
      commanderId: commander.id, type: 'Commander', strength: 0, mine: commander.playerId === viewerId.value,
    }))
    const moraleOf = (side) => state.players.find((player) => player.side === side)?.morale ?? 0
    return { units: [...units, ...commanders], morale: { allied: moraleOf(Side.Allied), french: moraleOf(Side.French) } }
  })

  // One row per action applied, oldest first. `raw` keeps the action for replay details; `report` is the combat record.
  const history = computed(() => actions.value.map((action) => {
    const seat = action.seat ?? Number(action.playerId)
    return {
      player: players.value[seat]?.name ?? '',
      action: action.type,
      side: sideKey(sideOfPlayer(engineState.value, action.playerId)) ?? sideKey(sideOfSeat(engineState.value, seat)),
      report: action.report,
      at: action.at,
      raw: action,
    }
  }))

  // Practice games name their shadow seats: {username: alias}
  const displayNames = ref({})
  function setPlayers(playerList) {
    players.value = playerList.map((player) => ({ ...player, name: displayNames.value[player.username] || player.name }))
    playerNames.value = playerList.map(p => p.name || p.username)
  }

  return {
    // State
    gameID, gameName, gameData, finishedGame,
    latestUpdate, pov, players, playerNames, currentPlayers,
    scenario, santon, sideSelection, handicap, teamSize, teamRules, practice, engineState, actions, savedActions, undoStack, replayState,
    viewSettings, secondsToNextKickout, kickoutRequired, kickoutFlexiData,
    deleteVotesData, statsExcludeVotesData, chatData, connected, notes, replayIndex,
    historyHighlights, clearHistoryHighlights,
    selection, inspected, draft, victory, winnerSeats, displayNames, gameMessages,
    // Computed
    viewState, activeSeats, turn, phase, isPregame, isAlliedTurn, isGameOver, canResign, myMove, viewerSeat, viewerId, board, history,
    // Actions
    setPlayers,
  }
})
