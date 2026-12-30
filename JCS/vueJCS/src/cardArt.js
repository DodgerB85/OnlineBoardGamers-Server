// Art for every card, law, tile and token the engine can show. Ids are engine indices (see JCS/engine/src and
// JCS/engine/data). Each mapping was checked by eye against the card text; see JCS/assets/README.md "Frontend use".
import board from "../../engine/data/board.json" with { type: "json" };
import bridgeCards from "../../engine/data/bridge_cards.json" with { type: "json" };
import { seatColourNames } from "./art.js";

const urls = import.meta.glob(
	["../../assets/cards/*/*/*.webp", "../../assets/tiles/ganjifa/*/*.webp", "../../assets/punchboard/*/*.webp", "../../assets/pieces/**/*.webp"],
	{ eager: true, import: "default", query: "?url" },
);
const u = (path) => urls[`../../assets/${path}.webp`];
const bridge = (f) => u(`cards/bridge/fronts/${f}`);
const mini = (f) => u(`cards/minieuro/fronts/${f}`);

// London Season cards: index 0..9 blackmail, 10..19 spouses, 20..29 prestige enterprises (data.rs `london`).
const LONDON = ["p01-r1c1", "p01-r1c2", "p01-r1c3", "p01-r2c1", "p01-r2c2", "p01-r2c3", "p01-r3c1", "p01-r3c2", "p01-r3c3", "p02-r1c1", "p02-r1c2", "p02-r1c3", "p02-r2c1", "p02-r2c2", "p02-r2c3", "p02-r3c1", "p02-r3c2", "p02-r3c3", "p03-r1c1", "p03-r1c2", "p03-r1c3", "p03-r2c1", "p03-r2c2", "p03-r2c3", "p03-r3c1", "p03-r3c2", "p03-r3c3", "p04-r1c1", "p04-r1c2", "p04-r1c3"];
// Laws 0..19 then dilemmas 20..24 (data.rs `laws`).
const LAWS = ["p04-r2c1", "p04-r2c2", "p04-r2c3", "p04-r3c1", "p04-r3c2", "p04-r3c3", "p05-r1c1", "p05-r1c2", "p05-r1c3", "p05-r2c1", "p05-r2c2", "p05-r2c3", "p05-r3c1", "p05-r3c2", "p05-r3c3", "p06-r1c1", "p06-r1c2", "p06-r1c3", "p06-r2c1", "p06-r2c2", "p06-r2c3", "p06-r3c1", "p06-r3c2", "p06-r3c3", "p07-r1c1"];
const FAILURES = ["p09-r2c2", "p09-r2c3", "p09-r3c1", "p09-r3c2", "p09-r3c3", "p10-r1c1"];
// Office::ix order: Chairman, Trade, Shipping, Military, Presidents Bombay/Madras/Bengal, Governor General, China, then Governors by region index.
const OFFICES = ["p07-r1c3", "p07-r2c1", "p07-r2c2", "p07-r2c3", "p07-r3c1", "p07-r3c2", "p07-r3c3", "p08-r1c1", "p08-r1c2", "p08-r2c3", "p08-r3c1", "p08-r2c2", "p08-r1c3", "p08-r3c2", "p08-r3c3", "p09-r1c1", "p08-r2c1"];
const SCENARIOS = { 1710: "p09-r1c2", 1758: "p09-r1c3", 1813: "p09-r2c1", long1710: "p09-r1c2" };
// Mini cards: shipyard index = sy_owner/ships index (A..Z minus M, P, V, X); ship-N tokens use the same order (names checked).
const SHIPYARDS = ["p01-r1c1", "p01-r1c2", "p01-r1c3", "p01-r1c4", "p01-r2c1", "p01-r2c2", "p01-r2c3", "p01-r2c4", "p01-r3c1", "p01-r3c2", "p01-r3c3", "p01-r3c4", "p01-r4c1", "p01-r4c2", "p01-r4c3", "p01-r4c4", "p02-r1c1", "p02-r1c2", "p02-r1c3", "p02-r1c4", "p02-r2c1", "p02-r2c2"];
// Setup cards, all 54 in data.rs `setup` order (1710, 1758, 1813 scenarios, extras included).
const SETUP = ["p06-r3c1", "p06-r3c2", "p06-r3c3", "p06-r3c4", "p06-r4c1", "p06-r4c2", "p06-r4c3", "p06-r4c4", "p07-r1c1", "p07-r1c1", "p07-r1c3", "p07-r1c4", "p07-r2c1", "p07-r2c2", "p07-r2c3", "p07-r2c3", "p07-r2c4", "p07-r3c1", "p07-r3c3", "p07-r3c4", "p07-r4c1", "p07-r4c2", "p07-r4c3", "p07-r4c4", "p08-r1c1", "p08-r1c2", "p08-r1c3", "p08-r1c4", "p08-r2c1", "p08-r2c2", "p08-r2c3", "p08-r2c4", "p08-r2c4", "p08-r3c1", "p08-r3c2", "p08-r3c4", "p08-r4c1", "p08-r4c2", "p08-r4c3", "p08-r4c4", "p09-r1c1", "p09-r1c2", "p09-r1c3", "p09-r1c4", "p09-r2c1", "p09-r2c2", "p09-r2c3", "p09-r2c4", "p09-r3c1", "p09-r3c2", "p09-r3c3", "p09-r3c4", "p09-r4c1", "p09-r4c2"];
// Family cards keyed by seat colour (seatColourNames): the printed family colours are Hastings blue, Paxton gray, Walsh green, Benyon pink, Sykes purple, Larkins yellow.
// Promise: 5 cards per colour, in engine kind order (0 consent, 1 London, 2 take 2, 3 officeholder bonus, 4 vote).
const PROMISES = { yellow: ["p04-r3c3", "p04-r3c4", "p04-r4c1", "p04-r4c2", "p04-r4c3"], blue: ["p04-r4c4", "p05-r1c1", "p05-r1c2", "p05-r1c3", "p05-r1c4"], green: ["p05-r2c1", "p05-r2c2", "p05-r2c3", "p05-r2c4", "p05-r3c1"], pink: ["p05-r3c2", "p05-r3c3", "p05-r3c4", "p05-r4c1", "p05-r4c2"], purple: ["p05-r4c3", "p05-r4c4", "p06-r1c1", "p06-r1c2", "p06-r1c3"], gray: ["p06-r1c4", "p06-r2c1", "p06-r2c2", "p06-r2c3", "p06-r2c4"] };
// Firm strategy per colour, indexed by Strat.zone + 1: [Hobnob (None), West 0, South 1, East 2].
const FIRMS = { blue: ["p10-r1c2", "p09-r4c3", "p10-r1c1", "p09-r4c4"], pink: ["p10-r2c2", "p10-r1c3", "p10-r2c1", "p10-r1c4"], gray: ["p10-r3c2", "p10-r2c3", "p10-r3c1", "p10-r2c4"], yellow: ["p10-r4c2", "p10-r3c3", "p10-r4c1", "p10-r3c4"], green: ["p11-r1c2", "p10-r4c3", "p11-r1c1", "p10-r4c4"], purple: ["p11-r2c2", "p11-r1c3", "p11-r2c1", "p11-r1c4"] };
const FIRM_BACKS = { blue: "p09-r4c1", pink: "p10-r1c1", gray: "p10-r2c1", yellow: "p10-r3c1", green: "p10-r4c1", purple: "p11-r1c1" };

const colour = (seat) => seatColourNames[seat];
export const londonCard = (id) => bridge(LONDON[id]);
export const lawCard = (id) => bridge(LAWS[id]);
export const deregulationCard = () => bridge("p07-r1c2"); // the Deregulation vote (law index None)
export const failureCard = (id) => bridge(FAILURES[id]);
export const officeCard = (ix) => bridge(OFFICES[ix]);
export const scenarioCard = (scenario) => bridge(SCENARIOS[scenario]);
export const shipyardCard = (i) => mini(SHIPYARDS[i]);
export const luxuryCard = () => mini("p02-r2c3"); // all 16 luxuries are the same card
export const workshopCard = () => mini("p03-r2c3"); // all 20 workshops are the same card
export const setupCard = (i) => mini(SETUP[i]);
export const promiseCard = (seat, kind) => mini(PROMISES[colour(seat)][kind]);
export const firmCard = (seat, zone) => mini(FIRMS[colour(seat)][zone == null ? 0 : zone + 1]);
// Family boards: the back is the firm charter. Hastings blue, Benyon pink, Paxton gray, Larkins yellow, Walsh green, Sykes purple.
const CHARTERS = { blue: "p01-13", pink: "p02-13", gray: "p03-13", yellow: "p04-13", green: "p05-18", purple: "p06-18" };
export const firmCharter = (seat) => u(`punchboard/backs/${CHARTERS[colour(seat)]}`);
export const firmBack = (seat) => u(`cards/minieuro/backs/${FIRM_BACKS[colour(seat)]}`);
const REFERENCE = { pocketGuide: "p10-r1c2", commanderActions: "p11-r2c1" };
export const reference = (name) => bridge(REFERENCE[name]);
// The Crown's AI cards 1-10 are engine index 0..9; several share a back, which shows the Presidencies and directions.
const AI_CARDS = bridgeCards.filter((card) => card.subkind === "ai_card");
export const aiFront = (id) => urls[`../../assets/cards/bridge/${AI_CARDS[id].file}`];
export const aiBack = (id) => urls[`../../assets/cards/bridge/${AI_CARDS[id].back}`];

// Facedown card backs. 1710/1758/1813 are the scenario setup-card backs.
const BACKS = {
	blackmail: "cards/bridge/backs/page-01",
	london: "cards/bridge/backs/page-03", // spouses and prestige enterprises
	law: "cards/bridge/backs/p04-r2c1", // laws and dilemmas
	failure: "cards/bridge/backs/p09-r2c1",
	workshop: "cards/minieuro/backs/p03-r2c1", // "invested workshop" (ws_invested)
	1710: "cards/minieuro/backs/p07-r1c2",
	1758: "cards/minieuro/backs/p07-r3c2",
	1813: "cards/minieuro/backs/p08-r4c2",
};
export const back = (deck) => u(BACKS[deck]);

// Ganjifa tiles, engine tile index 0..19 = tile number 1..20 in data/board.json. Front = region picture (what the draw stack shows),
// back = the event side printed on the other face.
const TILE_FRONTS = ["p01-r1c1", "p01-r1c2", "p01-r2c1", "p01-r2c2", "p01-r3c1", "p01-r3c2", "p02-r1c1", "p02-r1c2", "p02-r2c1", "p02-r2c2", "p02-r3c1", "p02-r3c2", "p03-r1c1", "p03-r1c2", "p03-r2c1", "p03-r2c2", "p03-r3c1", "p03-r3c2", "p04-r1c1", "p04-r1c2"];
const TILE_BACKS = ["p01-r1c2", "p01-r1c1", "p01-r2c2", "p01-r2c1", "p01-r3c2", "p01-r3c1", "p02-r1c2", "p02-r1c1", "p02-r2c2", "p02-r2c1", "p02-r3c2", "p02-r3c1", "p03-r1c2", "p03-r1c1", "p03-r2c2", "p03-r2c1", "p03-r3c2", "p03-r3c1", "p04-r1c2", "p04-r1c1"];
export const tileFront = (id) => u(`tiles/ganjifa/fronts/${TILE_FRONTS[id]}`);
export const tileBack = (id) => u(`tiles/ganjifa/backs/${TILE_BACKS[id]}`);
// The draw stack's top tile, known only by its region (view.tileTop): same-region tiles share the region side.
const TILE_REGIONS = board.event_tiles.tiles.map((tile) => board.regions.findIndex((r) => r.name === tile.region));
export const regionTile = (region) => tileFront(TILE_REGIONS.indexOf(region));

// Punchboard tokens: token(name) is the face to show, tokenBack(name) the other side. Region ids are region indices (0 Punjab .. 7 Madras).
const pair = (n) => [u(`punchboard/fronts/${n}`), u(`punchboard/backs/${n}`)];
const flip = ([a, b]) => [b, a];
const SHIP_FILES = ["p05-04", "p05-02", "p05-09", "p05-06", "p05-14", "p05-11", "p05-20", "p05-16", "p06-04", "p06-02", "p06-09", "p06-06", "p06-14", "p06-11", "p06-20", "p06-16", "p07-06", "p07-08", "p07-10", "p07-12", "p07-14", "p07-16"];
const ALLY_FILES = ["p05-25", "p05-28", "p05-27", "p06-27", "p05-31", "p06-25", "p06-31"]; // Nizam, Arcot, Jagat Seths, Awadh, Orissa, Rajput Prince, Sikhs
// Delhi = spears and shield (grey, 8), Maratha = crossed sabres (orange, 3): per the Governor office cards and board colours.
const LOOT_FILES = ["p01-20", "p02-20", "p03-20", "p04-20", "p05-23", "p05-26", "p05-22", "p05-30"];
const GOVERNOR_FILES = ["p08-28", "p08-19", "p05-34", "p06-34", "p08-24", "p08-20", "p08-26", "p08-18"];
const TOKENS = {
	coin1: flip(pair("p01-01")), coin2: flip(pair("p01-03")), coin5: flip(pair("p01-17")), coin10: flip(pair("p05-01")),
	"power-social": pair("p07-03"), "power-shares": pair("p07-04"), "power-shipping": pair("p07-01"), "power-manufacturing": pair("p07-02"),
	"company-ship": pair("p07-18"), "extra-ship": flip(pair("p07-18")), // one two-sided token: Company front, Extra back
	regiment: pair("p05-29"),
	trophy: pair("p07-31"), "passed-law": flip(pair("p07-31")),
	"order-filled": pair("p01-22"), "order-closed": flip(pair("p01-22")),
	dial: pair("p08-05"), "dial-arm": pair("p08-27"),
	chairman: pair("p08-09"), "opposition-leader": pair("p08-17"),
	"governor-general": pair("p08-21"), "china-superintendent": pair("p08-06"),
	"share-vp": pair("p07-05"), // front 2 / -2, back 3 / -3 (share_vp 2 or 3; 1 is printed on the board)
};
SHIP_FILES.forEach((f, i) => (TOKENS[`ship-${i}`] = pair(f))); // front unfatigued, back fatigued
ALLY_FILES.forEach((f, i) => (TOKENS[`ally-${i}`] = pair(f)));
LOOT_FILES.forEach((f, i) => (TOKENS[`loot-${i}`] = pair(f))); // front value, back region icon
GOVERNOR_FILES.forEach((f, i) => (TOKENS[`governor-${i}`] = pair(f))); // governor overlay, also the Presidency control token
export const token = (name) => TOKENS[name]?.[0];
export const tokenBack = (name) => TOKENS[name]?.[1];
// Ship tokens printed upside down on the sheet: rotate 180 degrees.
export const upsideDown = new Set([1, 3, 5, 7, 9, 11, 13, 15, 17, 20].map((i) => `ship-${i}`));

// Hard pieces. No art by design: orange unrest/fatigue cubes (#b2511d), firm cubes (player colour, FirmCharter.vue and the Balance track), negative VP (printed on the board). Family portrait n is 0..17; the VP marker art is the +20 side (the plain side is drawn as a disc).
export const familyPiece = (seat, n) => u(`pieces/family/${colour(seat)}-${String(n + 1).padStart(2, "0")}`);
export const vpMarker = (seat) => u(`pieces/vp/${colour(seat)}`);
export const pawn = (name) => u(`pieces/pawns/${name}`); // red: Standing/Balance/Debt, black: turn and votes, silver: phase
export const stormDie = (face) => u(`pieces/storm-die/${face}`); // "4" | "2e" | "1" | "3s" | "2w"
// Flag ids are interchangeable empire identities; gold/silver/bronze is our own pick.
export const flag = (id, capital) => u(`pieces/flags/${["gold", "silver", "bronze"][id]}-${capital ? "large" : "small"}`);
// heading 0..7: facing 0, 45, ... 315 degrees, 0 = east, anticlockwise.
export const elephant = (heading) => u(`pieces/elephant-${heading}`);
export const dome = () => u("pieces/dome");
export const towerLevel = () => u("pieces/tower-level");
