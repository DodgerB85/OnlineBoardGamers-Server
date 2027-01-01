import { describe, expect, it } from 'vitest'
import { actionDetail, historyPhaseLabel, markHistoryHeaders, phaseHistoryRows } from './NTRui.js'

const t = (key, params) => `${key}${params ? JSON.stringify(params) : ''}`

describe('history phases and headers', () => {
  const rows = [
    { action: 'PlaceBid' },
    { action: 'ChooseSide' },
    { action: 'DeployArmy' },
    { action: 'DeployArmy' },
    { action: 'Move' },
    { action: 'EndTurn' },
    { action: 'Move' },
  ]

  it('tags pre-game, setup and numbered turns in oldest-first order', () => {
    const tagged = phaseHistoryRows(rows)
    expect(tagged.map((row) => [row.phase, row.turnNumber])).toEqual([
      ['pregame', undefined],
      ['pregame', undefined],
      ['setup', undefined],
      ['setup', undefined],
      ['turn', 1],
      ['turn', 1],
      ['turn', 2],
    ])
    expect(historyPhaseLabel(tagged[3], t)).toBe('history.setupHeader')
    expect(historyPhaseLabel(tagged[4], t)).toBe('history.turnHeader{"number":1}')
  })

  it('shows a header only when the phase or turn changes in display order', () => {
    const newestFirst = markHistoryHeaders([{ welcome: true }, ...phaseHistoryRows(rows)].toReversed())
    expect(newestFirst.filter((row) => row.showHeader).map((row) => row.historyHeaderKey)).toEqual([
      'turn-2',
      'turn-1',
      'setup',
      'pregame',
    ])
  })

  it('builds one-line details for pre-game actions', () => {
    expect(actionDetail({ type: 'PlaceBid', amount: 6 }, t)).toBe('→ 6')
    expect(actionDetail({ type: 'ChooseSide', side: 'Allied' }, t)).toBe('→ map.allied')
    expect(actionDetail({ type: 'PassBid' }, t)).toBe('')
  })
})
