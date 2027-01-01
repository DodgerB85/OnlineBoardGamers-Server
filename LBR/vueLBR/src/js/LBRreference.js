// LBR (Land Between Rivers) constants and board.

const ROWS = 11;
export const COLS = 16;
export const CELLS = ROWS * COLS;

// Board geometry in map units. The artwork is eight times these.
export const MAP_W = 240;
export const MAP_H = 160;
export const CELL_W = 12;
export const PITCH = 13;
export const MAP_LEFT = 17;
export const MAP_TOP = 8;

// The board draws at most 950px wide, shrinking to fit a narrower page.
export const BOARD_WIDTH = 950;

// Tile codes stored in state.tiles.
const T_RED = 1;
const T_BLUE = 2;
const T_GREEN = 3;
const T_BLACK = 4;

export const COLOURS = ["R", "B", "G", "K"];
export const COLOUR_CODE = { R: T_RED, B: T_BLUE, G: T_GREEN, K: T_BLACK };
export const CODE_COLOUR = { 1: "R", 2: "B", 3: "G", 4: "K" };

// Monument pairs use colour letters. Order matches the donor sprite strip.
export const MONUMENT_TYPES = ["RB", "KG", "KB", "KR", "GB", "RG"];

// Seat colours for turn-order chips and names.
export const SEAT_COLOURS = ["#8a5a2b", "#4a6fa5", "#b08a2e", "#3f7d4f"];

// Compact history: oldest-first [event, playerIndex, deltaSeconds, params?].
// Event codes and parameter layouts are mirrored in LBR/history.py and
// LBR/LBRconstants.py; append new actions only.
export const HIST_START = 0;
export const HIST_REFRESH = 1;
export const HIST_KICK = 2;
export const HIST_LEAVE = 3;
export const HIST_REWIND = 4;
export const HIST_OVER_BAG = 5;
export const HIST_OVER_TREASURES = 6;
export const HIST_OVER_LAST_PLAYER = 7;
export const HIST_OVER = HIST_OVER_BAG;
export const HIST_OVER_CODES = {
	bag: HIST_OVER_BAG,
	treasures: HIST_OVER_TREASURES,
	lastPlayer: HIST_OVER_LAST_PLAYER,
};
export const HIST_OVER_REASONS = Object.fromEntries(
	Object.entries(HIST_OVER_CODES).map(([reason, code]) => [code, reason]),
);
export const HIST_ACTION_BASE = 16;
export const HISTORY_ACTION_NAMES = [
	"tile",
	"leader",
	"withdraw",
	"cat",
	"swap",
	"pass",
	"endTurn",
	"treasure",
	"warOrder",
	"support",
	"monument",
	"declineMonument",
	"war",
	"revolt",
	"evict",
];
export const HISTORY_SYSTEM_CODES = {
	start: HIST_START,
	refresh: HIST_REFRESH,
	kick: HIST_KICK,
	leave: HIST_LEAVE,
	rewind: HIST_REWIND,
	over: HIST_OVER,
};
export const HISTORY_ACTION_CODES = Object.fromEntries(
	HISTORY_ACTION_NAMES.map((name, index) => [name, HIST_ACTION_BASE + index]),
);
export const HISTORY_EVENT_NAMES = {
	...Object.fromEntries(Object.entries(HISTORY_SYSTEM_CODES).map(([name, code]) => [code, name])),
	...Object.fromEntries(Object.keys(HIST_OVER_REASONS).map((code) => [Number(code), "over"])),
	...Object.fromEntries(HISTORY_ACTION_NAMES.map((name, index) => [HIST_ACTION_BASE + index, name])),
};
export const OVER_REASONS = ["bag", "treasures", "lastPlayer"];

// Display names: real AI seats play the trained policy; a departed seat is
// replaced by the pass-only bot.
export const BOT_NAME = "LBR AI";
export const PASS_BOT_NAME = "LBR Bot";
export const AI_LABELS = {
	LBRAI: BOT_NAME,
	LBRAI2: `${BOT_NAME} 2`,
	LBRAI3: `${BOT_NAME} 3`,
	LBRAI4: `${BOT_NAME} 4`,
};

// Board layouts from the donor engine. Row 0 is the top; x = river, t =
// starting temple + treasure. Every board keeps the 16-column storage stride;
// width/height are the playable corner of it. Keys are stored in the game state,
// so they must match the Rust policy registry in `LBR/engine/src/maps.rs`.
const BOARD_ROWS = [
	"....xxxxx.t.x...",
	".t..x.......x..t",
	"...xxt......xx..",
	"xxxx.........xxx",
	".............txx",
	"..............x.",
	"xxxx.....t..xxx.",
	".t.xxxxx....x...",
	".......xxxxxx.t.",
	"......t.........",
	"..........t.....",
];

const MAP_DEFS = {
	default: { width: 16, height: 11, rows: BOARD_ROWS },
	"twin-bends": {
		width: 14,
		height: 11,
		rows: [
			"..t..x.xx..t....",
			".....xx.x.......",
			"......xxx.......",
			"....txx......t..",
			".....xx.........",
			".t.....t........",
			"..........xxxx..",
			"..........x.....",
			"..........x..t..",
			"....t.....x.....",
			"........t.x.....",
		],
	},
	"long-bend": {
		width: 15,
		height: 8,
		rows: [
			"....xt..........",
			".t..x......t....",
			"....xx..........",
			".....xx.......t.",
			"......xx........",
			".......x..t.....",
			"t......xxxxxx...",
			"....t..xx...xt..",
		],
	},
	"the-fork": {
		width: 13,
		height: 10,
		rows: [
			"..t.x..xxx......",
			"....xx...x..t...",
			".....x...x......",
			"t....x...x......",
			".....x.t.x......",
			".....x.xxx......",
			"....txxxx...t...",
			".....x.x........",
			"t....x.x........",
			".....x.xx.t.....",
		],
	},
};

const MAP_NAMES = Object.keys(MAP_DEFS);

function buildMap(name, def) {
	const river = new Uint8Array(CELLS);
	const temples = new Uint8Array(CELLS);
	let templeCount = 0;
	for (let row = 0; row < def.height; row++) {
		for (let col = 0; col < def.width; col++) {
			const ch = def.rows[row][col];
			const i = row * COLS + col;
			river[i] = ch === "x" ? 1 : 0;
			temples[i] = ch === "t" ? 1 : 0;
			if (ch === "t") templeCount += 1;
		}
	}
	return { ...def, name, river, temples, templeCount };
}

const MAPS = Object.fromEntries(MAP_NAMES.map((name) => [name, buildMap(name, MAP_DEFS[name])]));

export function getMap(name) {
	return MAPS[name] || MAPS.default;
}

export function idx(row, col) {
	return row * COLS + col;
}

export function rowOf(i) {
	return Math.floor(i / COLS);
}

export function colOf(i) {
	return i % COLS;
}

// Seat marks: row in the leader sheet (Eye of Horus, Winged Sun Disc,
// Corinthian Helmet, Chinese Dragon).
export const KICKOUT_SOLO_DELAY_MS = 2 * 24 * 60 * 60 * 1000;

export function seatMarkRow(seat) {
	return seat >= 0 && seat < 4 ? seat : 0;
}

// Leader sheet columns: blue, green, red, black.
export const LEADER_COL = { B: 0, G: 1, R: 2, K: 3 };
