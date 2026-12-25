// NTRboardLayout.js - where pieces stand on the 5100x6600 board (pure geometry; no rules, no saved state)
// Pieces are the printed size: a unit is a bar 10.8 x 58 map pixels, 16 apart, measured on the printed set-up symbols in map.jpg
// (NTR/tools/detect_printed_marks.py measures the printed marks that groups keep clear of).

export const BAR_W = 10.8
export const BAR_H = 58
export const PITCH = 16
const NAME_W = 30 // room for the commander's name (or "det."), turned like the print
const COMMANDER_D = 22
const GAP = 12

export const inside = (polygon, x, y) => {
  let in_ = false
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [xi, yi] = polygon[i]
    const [xj, yj] = polygon[j]
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) in_ = !in_
  }
  return in_
}

// One corps together, its commander first; detached units last.
export const orderPieces = (pieces) => pieces.toSorted((a, b) => (a.commanderId ?? '~').localeCompare(b.commanderId ?? '~') || (a.kind === 'commander' ? -1 : 0) - (b.kind === 'commander' ? -1 : 0) || a.id.localeCompare(b.id))

// A reserve group (a corps with its commander, or detached units) in its own coordinates, centred on its box:
// bars side by side, the commander's name to their right. `bars` are bar centres.
export function groupGeometry(units, commander) {
  const barsW = units > 0 ? (units - 1) * PITCH + BAR_W : COMMANDER_D
  const w = barsW + 8 + NAME_W
  const bars = Array.from({ length: units }, (_, i) => ({ x: -w / 2 + BAR_W / 2 + i * PITCH, y: 0 }))
  return { w, h: BAR_H, bars, commander: commander ? { x: units > 0 ? bars[0].x : -w / 2 + COMMANDER_D / 2, y: units > 0 ? -BAR_H / 2 : 0 } : null, label: { x: w / 2 - NAME_W / 2, y: 0 } }
}

// The printed marks ({x, y, w, h}, centres) in or within reach of a locale.
export function printedNear(marks, polygon) {
  const xs = polygon.map((p) => p[0])
  const ys = polygon.map((p) => p[1])
  return marks.filter(([x, y]) => x > Math.min(...xs) - 150 && x < Math.max(...xs) + 150 && y > Math.min(...ys) - 150 && y < Math.max(...ys) + 150).map(([x, y, w, h]) => ({ x, y, w, h }))
}

// Centres for boxes {w, h} inside the polygon, nearest the reserve spot, clear of each other and of `obstacles` ({x, y, w, h}).
// shortcut: if a locale cannot hold them, the nearest clear spots outside it are used; boxes never overlap.
export function placeGroups(polygon, centre, sizes, obstacles = []) {
  const xs = polygon.map((p) => p[0])
  const ys = polygon.map((p) => p[1])
  const boxes = [...obstacles]
  const clear = (x, y, size) => boxes.every((b) => Math.abs(x - b.x) >= (size.w + b.w) / 2 + GAP || Math.abs(y - b.y) >= (size.h + b.h) / 2 + GAP)
  const wholly = (x, y, size) => [[-1, -1], [1, -1], [-1, 1], [1, 1], [0, 0]].every(([dx, dy]) => inside(polygon, x + (dx * size.w) / 2, y + (dy * size.h) / 2))
  const order = sizes.map((_, i) => i).toSorted((a, b) => sizes[b].w - sizes[a].w)
  const spots = []
  for (const i of order) {
    const size = sizes[i]
    let spot = null
    for (let y = Math.min(...ys) - 150; y <= Math.max(...ys) + 150; y += 8) for (let x = Math.min(...xs) - 150; x <= Math.max(...xs) + 150; x += 8) {
      const d = Math.hypot(x - centre.x, y - centre.y)
      if ((spot?.in && d >= spot.d) || !clear(x, y, size)) continue
      const within = wholly(x, y, size)
      if (!spot || (within === spot.in ? d < spot.d : within)) spot = { x, y, d, in: within }
    }
    spots[i] = { x: spot.x, y: spot.y }
    boxes.push({ ...spots[i], w: size.w, h: size.h })
  }
  return spots
}

// Blockers stand in single file along the approach (a narrow one is one bar wide, a wide one two), each bar turned along it,
// on their own side of the line (`home` is their locale's reserve spot). Coordinates are local to {x, y, angle}; `box` is the axis-aligned footprint.
export function blockLayout(line, wide, count, home) {
  const [[x1, y1], [x2, y2]] = line
  const mid = { x: (x1 + x2) / 2, y: (y1 + y2) / 2 }
  const lineAngle = (Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI
  const angle = ((((lineAngle - 90) % 180) + 180) % 180) || 180 // text reads upward-right, never upside down
  const [ax, ay] = [Math.cos((angle * Math.PI) / 180), Math.sin((angle * Math.PI) / 180)] // across the line
  const lanes = wide ? 2 : 1
  const rows = Math.ceil(count / lanes)
  const side = (home.x - mid.x) * ax + (home.y - mid.y) * ay < 0 ? -1 : 1
  const shift = side * ((lanes * PITCH) / 2 + 8)
  const bars = Array.from({ length: count }, (_, i) => ({ x: shift + ((i % lanes) - (lanes - 1) / 2) * PITCH, y: (Math.floor(i / lanes) - (rows - 1) / 2) * (BAR_H + GAP) }))
  const w = lanes * PITCH + 8
  const h = rows * (BAR_H + GAP)
  const [ex, ey] = [Math.abs(ax) * w + Math.abs(ay) * h, Math.abs(ay) * w + Math.abs(ax) * h] // footprint of the turned rectangle
  return { x: mid.x, y: mid.y, angle, bars, label: { x: shift + side * (lanes * PITCH / 2 + 14) }, hit: { x: shift, w: w + NAME_W, h }, box: { x: mid.x + shift * ax, y: mid.y + shift * ay, w: ex, h: ey } }
}
