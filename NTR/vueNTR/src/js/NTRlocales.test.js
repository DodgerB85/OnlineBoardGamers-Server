import { describe, expect, it } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import { messages } from '../locales/index.js'

const flat = (object, prefix = '') => Object.entries(object).flatMap(([key, value]) => (typeof value === 'object' ? flat(value, `${prefix}${key}.`) : [`${prefix}${key}`]))
const sources = ['../components', '../App.vue', './NTRui.js', './NTRcontroller.js'].flatMap((path) => {
  const full = new URL(path, import.meta.url)
  return path.endsWith('components') ? readdirSync(full).map((name) => readFileSync(new URL(`${path}/${name}`, import.meta.url), 'utf8')) : [readFileSync(full, 'utf8')]
})

describe('NTR translations', () => {
  it('has every key of English in every language', () => {
    const english = flat(messages.en)
    for (const [language, tree] of Object.entries(messages)) {
      const have = new Set(flat(tree))
      expect(english.filter((key) => !have.has(key)), language).toEqual([])
    }
  })

  it('defines every literal key the components ask for', () => {
    const have = new Set(flat(messages.en))
    const used = sources.flatMap((text) => [...text.matchAll(/\bt\('([A-Za-z][\w.]*[\w])'/g)].map((match) => match[1]))
    expect([...new Set(used)].filter((key) => !have.has(key))).toEqual([])
  })
})
