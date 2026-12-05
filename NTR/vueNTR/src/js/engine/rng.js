// Not ported: a small seeded generator (sfc32) whose four-word state lives in the game state, so replays are deterministic.

function hashSeed(seed) {
  let h = 1779033703 ^ String(seed).length
  for (const char of String(seed)) {
    h = Math.imul(h ^ char.charCodeAt(0), 3432918353)
    h = (h << 13) | (h >>> 19)
  }
  const next = () => {
    h = Math.imul(h ^ (h >>> 16), 2246822507)
    h = Math.imul(h ^ (h >>> 13), 3266489909)
    return (h ^= h >>> 16) >>> 0
  }
  return [next(), next(), next(), next()]
}

export function seedRng(seed) {
  const rng = hashSeed(seed)
  for (let i = 0; i < 12; i++) nextRandom(rng)
  return rng
}

/** Advances rng (an array of four uint32, mutated in place) and returns a float in [0, 1). */
export function nextRandom(rng) {
  let [a, b, c, d] = rng
  const t = (((a + b) >>> 0) + d) >>> 0
  d = (d + 1) >>> 0
  a = b ^ (b >>> 9)
  b = (c + (c << 3)) >>> 0
  c = (c << 21) | (c >>> 11)
  c = (c + t) >>> 0
  rng[0] = a
  rng[1] = b
  rng[2] = c
  rng[3] = d
  return t / 4294967296
}

/** Fisher-Yates, in place. */
export function shuffle(items, random) {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    ;[items[i], items[j]] = [items[j], items[i]]
  }
  return items
}
