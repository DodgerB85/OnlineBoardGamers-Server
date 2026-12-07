/**
 * Serialization for the ROW game state (the persisted `gameData`).
 * Mirrors the field set of ROW.serialize but as a plain JSON document.
 */
import { ActionStack, JavaRandom, ROWError, ROWException, Unlockable, Worker } from "./ROWcore";
import { CattleMarket, Foresights, Game, JobMarket, KansasCitySupply, ObjectiveCards, PlayerState, RailroadTrack, Trail } from "./ROWengine";
import { OBJECTIVE_CARD_TYPES, STATIONS, cityStrip } from "./ROWdata";
import { COLOURS } from "./ROWreference";
import { deserializeGarth } from "./automa/garth";
function serializePlayerState(ps) {
    return {
        player: ps.player,
        drawStack: ps.drawStack,
        hand: ps.hand,
        discardPile: ps.discardPile,
        workers: ps.workers,
        buildings: ps.buildings,
        unlocked: ps.unlocked,
        objectives: ps.objectives,
        stationMasters: ps.stationMasters,
        teepees: ps.teepees,
        hazards: ps.hazards,
        bid: ps.bid,
        tempCertificates: ps.tempCertificates,
        balance: ps.balance,
        jobMarketToken: ps.jobMarketToken,
        numberOfCowboysUsedInTurn: ps.numberOfCowboysUsedInTurn,
        locationsActivatedInTurn: ps.locationsActivatedInTurn,
        turns: ps.turns,
        stops: ps.stops,
        lastEngineMove: ps.lastEngineMove,
        lastUpgradedStation: ps.lastUpgradedStation,
        pendingStationUpgrade: ps.pendingStationUpgrade,
        exchangeTokens: ps.exchangeTokens,
        branchlets: ps.branchlets,
        lastPlacedBranchlet: ps.lastPlacedBranchlet,
        automaState: ps.automaState ? ps.automaState.serialize() : null,
    };
}
function deserializePlayerState(obj) {
    const ps = new PlayerState(obj.player);
    ps.drawStack = obj.drawStack ?? [];
    ps.hand = obj.hand ?? [];
    ps.discardPile = obj.discardPile ?? [];
    ps.workers = obj.workers ?? ps.workers;
    ps.buildings = obj.buildings ?? [];
    ps.unlocked = obj.unlocked ?? ps.unlocked;
    ps.objectives = obj.objectives ?? [];
    ps.stationMasters = obj.stationMasters ?? [];
    ps.teepees = obj.teepees ?? [];
    ps.hazards = obj.hazards ?? [];
    ps.bid = obj.bid ?? null;
    ps.tempCertificates = obj.tempCertificates ?? 0;
    ps.balance = obj.balance ?? 0;
    ps.jobMarketToken = obj.jobMarketToken ?? false;
    ps.numberOfCowboysUsedInTurn = obj.numberOfCowboysUsedInTurn ?? 0;
    ps.locationsActivatedInTurn = obj.locationsActivatedInTurn ?? [];
    ps.turns = obj.turns ?? 0;
    ps.stops = obj.stops ?? {};
    ps.lastEngineMove = obj.lastEngineMove ?? 0;
    ps.lastUpgradedStation = obj.lastUpgradedStation ?? -1;
    ps.pendingStationUpgrade = obj.pendingStationUpgrade ?? null;
    // Payloads saved before exchange tokens existed still start with the one every player gets.
    ps.exchangeTokens = obj.exchangeTokens ?? 1;
    ps.branchlets = obj.branchlets ?? 15;
    ps.lastPlacedBranchlet = obj.lastPlacedBranchlet ?? null;
    ps.automaState = obj.automaState ? deserializeGarth(obj.player, obj.automaState) : null;
    return ps;
}
function serializeTrail(trail) {
    const locations = {};
    for (const [name, loc] of trail.locations) {
        locations[name] = { building: loc.building, teepee: loc.teepee, hazard: loc.hazard };
    }
    return { playerLocations: trail.playerLocations, locations };
}
function deserializeTrail(obj, edition) {
    const trail = new Trail(edition);
    trail.playerLocations = obj.playerLocations ?? {};
    for (const [name, data] of Object.entries(obj.locations ?? {})) {
        const loc = trail.locations.get(name);
        if (!loc)
            continue;
        if (data.building)
            // Java omits `player` on neutral buildings; ROW always keeps it as null or a player
            // name, and the engine compares with `=== null` all over.
            loc.building = { ...data.building, player: data.building.player ?? null };
        if (data.teepee)
            loc.teepee = data.teepee;
        if (data.hazard)
            loc.hazard = data.hazard;
    }
    return trail;
}
export function serializeGame(game, rng) {
    const s = game.state;
    const playerStates = {};
    for (const [name, ps] of Object.entries(s.playerStates))
        playerStates[name] = serializePlayerState(ps);
    return {
        v: 1,
        edition: s.edition,
        options: s.options,
        status: s.status,
        players: s.players,
        playerOrder: s.playerOrder,
        currentPlayer: s.currentPlayer,
        playerStates,
        trail: serializeTrail(s.trail),
        railroadTrack: {
            players: s.railroadTrack.players,
            cities: s.railroadTrack.cities,
            stations: s.railroadTrack.stations,
            branchlets: s.railroadTrack.branchlets,
            mediumTownTiles: s.railroadTrack.mediumTownTiles,
            bonusStationMasters: s.railroadTrack.stationMasters,
        },
        jobMarket: { rows: s.jobMarket.rows, currentRowIndex: s.jobMarket.currentRowIndex },
        cattleMarket: { drawStack: s.cattleMarket.drawStack, market: s.cattleMarket.market, simmental: s.cattleMarket.simmental },
        kcSupply: { piles: s.kcSupply.piles },
        foresights: { spaces: s.foresights.spaces },
        objectiveCards: { drawStack: s.objectiveCards.drawStack.map((c) => c.id), available: s.objectiveCards.available.map((c) => c.id) },
        startingObjectiveCards: s.startingObjectiveCards.map((c) => c.id),
        canUndo: s.canUndo,
        deliveryDisplayOnly: !!s.deliveryDisplayOnly,
        actionStack: s.actionStack.serialize(),
        rngState: rng instanceof JavaRandom ? rng.getState() : undefined,
    };
}
export function deserializeGame(obj) {
    if (!obj || obj.v !== 1)
        throw new ROWException(ROWError.NOT_IMPLEMENTED);
    // Callers pass live snapshots (reset/undo/replay). Detach them so the new
    // game cannot mutate the snapshot through shared nested arrays/objects.
    obj = JSON.parse(JSON.stringify(obj));
    const playerStates = {};
    for (const [name, ps] of Object.entries(obj.playerStates))
        playerStates[name] = deserializePlayerState(ps);
    const trail = deserializeTrail(obj.trail, obj.edition);
    const railroad = new RailroadTrack(obj.edition, !!obj.options?.railsToTheNorth);
    const rt = obj.railroadTrack;
    railroad.players = rt.players ?? {};
    railroad.cities = rt.cities ?? {};
    // A payload may carry only the mutable half of a station (Java's serializer does); the
    // printed cost/points/disc colours/space come from our own table, keyed by index.
    railroad.stations = (rt.stations ?? []).map((st, i) => ({ ...(STATIONS[i] ?? {}), ...st }));
    railroad.branchlets = rt.branchlets ?? {};
    railroad.mediumTownTiles = rt.mediumTownTiles ?? {};
    railroad.stationMasters = rt.bonusStationMasters ?? [];
    const jobMarket = new JobMarket();
    const jm = obj.jobMarket;
    if (jm) {
        jobMarket.rows = jm.rows ?? jobMarket.rows;
        jobMarket.currentRowIndex = jm.currentRowIndex ?? 0;
    }
    const cattleMarket = new CattleMarket(getBool(obj.cattleMarket, "simmental"));
    const cm = obj.cattleMarket;
    if (cm) {
        cattleMarket.drawStack = cm.drawStack ?? [];
        cattleMarket.market = cm.market ?? [];
    }
    const kcSupply = new KansasCitySupply();
    kcSupply.piles = obj.kcSupply?.piles ?? [[], [], []];
    const foresights = new Foresights();
    foresights.spaces = obj.foresights?.spaces ?? [[null, null], [null, null], [null, null]];
    const objectiveCards = new ObjectiveCardsFromData(obj.objectiveCards?.drawStack ?? [], obj.objectiveCards?.available ?? []);
    const state = {
        edition: obj.edition,
        options: obj.options,
        status: obj.status,
        players: obj.players,
        playerOrder: obj.playerOrder,
        currentPlayer: obj.currentPlayer,
        playerStates,
        trail,
        railroadTrack: railroad,
        jobMarket,
        cattleMarket,
        kcSupply,
        foresights,
        objectiveCards,
        startingObjectiveCards: (obj.startingObjectiveCards ?? []).map((id) => OBJECTIVE_CARD_TYPES[id]),
        actionStack: obj.actionStack ? ActionStack.deserialize(obj.actionStack) : new ActionStack([], []),
        canUndo: obj.canUndo ?? false,
        deliveryDisplayOnly: !!obj.deliveryDisplayOnly,
    };
    const game = new Game(state);
    // Older payloads (and fresh games) have no action stack: rebuild begin-turn
    // without counting it (the persisted `turns` counter is authoritative).
    if (!obj.actionStack)
        game.beginTurn(false);
    return game;
}
function getBool(obj, key) {
    return !!obj?.[key];
}
/** ObjectiveCards with an explicit serialized deck. */
class ObjectiveCardsFromData extends ObjectiveCards {
    constructor(drawStackIds, availableIds) {
        super({ next: () => 0, int: () => 0, boolean: () => false });
        this.drawStack = drawStackIds.map((id) => OBJECTIVE_CARD_TYPES[id]);
        this.available = availableIds.map((id) => OBJECTIVE_CARD_TYPES[id]);
    }
}

// ---------------------------------------------------------------------------
// Compact persisted form.
//
// `serializeGame` is the in-memory snapshot shape. Storage uses this tuple form
// instead: fixed slots, a player name inside its own state dropped, cattle cards
// and Kansas City tiles as value tuples, objective cards as static ids, and
// defaults that `deserializeGame` can rebuild left out. ROWfuncs compresses the
// result to gzip+base64.
// ---------------------------------------------------------------------------
export const ROW_EXPORT_VERSION = 1;

function compactCard(card) {
    if (typeof card === "string") return [3, card];
    if (card && typeof card === "object") {
        if (card.value !== undefined) return [0, card.type, card.points, card.value];
        if (card.id) return [1, card.id];
    }
    return [2, card];
}
function expandCard(card) {
    if (card?.[0] === 0) return { type: card[1], points: card[2], value: card[3] };
    if (card?.[0] === 1) return OBJECTIVE_CARD_TYPES[card[1]] ?? { id: card[1] };
    if (card?.[0] === 3) return card[1];
    return card?.[1] ?? null;
}
function compactCards(cards) {
    return (cards ?? []).map(compactCard);
}
function expandCards(cards) {
    return (cards ?? []).map(expandCard);
}

function compactTrail(trail) {
    return [
        trail.playerLocations ?? {},
        Object.entries(trail.locations ?? {})
            .filter(([, loc]) => loc.building || loc.teepee || loc.hazard)
            .map(([name, loc]) => [name, loc.building ?? null, loc.teepee ?? null, loc.hazard ?? null]),
    ];
}
function expandTrail(tuple) {
    const [playerLocations, locations] = tuple ?? [];
    return {
        playerLocations: playerLocations ?? {},
        locations: Object.fromEntries(
            (locations ?? []).map(([name, building, teepee, hazard]) => [
                name,
                { building: building ?? null, teepee: teepee ?? null, hazard: hazard ?? null },
            ]),
        ),
    };
}

function compactRailroadTrack(rt) {
    return [
        Object.fromEntries(Object.entries(rt.players ?? {}).filter(([, space]) => space !== "0")),
        Object.fromEntries(Object.entries(rt.cities ?? {}).filter(([, players]) => players.length > 0)),
        (rt.stations ?? []).map((st) =>
            st.upgradedBy?.length || st.stationMaster || st.worker
                ? [st.upgradedBy ?? [], st.stationMaster ?? null, st.worker ?? null]
                : null,
        ),
        rt.branchlets ?? {},
        rt.mediumTownTiles ?? {},
        rt.bonusStationMasters ?? [],
    ];
}
function expandRailroadTrack(tuple, playerNames, edition, railsToTheNorth) {
    const [players, cities, stations, branchlets, mediumTownTiles, bonusStationMasters] = tuple ?? [];
    const allCities = Object.fromEntries(cityStrip(edition, !!railsToTheNorth).map((city) => [city, []]));
    const allPlayers = Object.fromEntries((playerNames ?? []).map((name) => [name, "0"]));
    return {
        players: { ...allPlayers, ...(players ?? {}) },
        cities: { ...allCities, ...(cities ?? {}) },
        stations: (stations ?? []).map((st) => ({
            upgradedBy: st?.[0] ?? [],
            stationMaster: st?.[1] ?? null,
            worker: st?.[2] ?? null,
        })),
        branchlets: branchlets ?? {},
        mediumTownTiles: mediumTownTiles ?? {},
        bonusStationMasters: bonusStationMasters ?? [],
    };
}

function compactJobMarket(jm) {
    return [
        (jm.rows ?? []).map((row) => (row.takenSlots?.length ? [row.workers ?? [], row.takenSlots] : [row.workers ?? []])),
        jm.currentRowIndex ?? 0,
    ];
}
function expandJobMarket(tuple) {
    const [rows, currentRowIndex] = tuple ?? [];
    return {
        rows: (rows ?? []).map((row) =>
            row?.[1]?.length ? { workers: row[0] ?? [], takenSlots: row[1] } : { workers: row?.[0] ?? [] },
        ),
        currentRowIndex: currentRowIndex ?? 0,
    };
}

function compactCattleMarket(cm) {
    return [compactCards(cm.drawStack), compactCards(cm.market), cm.simmental ? 1 : 0];
}
function expandCattleMarket(tuple) {
    const [drawStack, market, simmental] = tuple ?? [];
    return { drawStack: expandCards(drawStack), market: expandCards(market), simmental: !!simmental };
}

function compactTile(tile) {
    if (tile.teepee) return [0, tile.teepee];
    if (tile.hazard) return [1, tile.hazard.type, tile.hazard.hand, tile.hazard.points];
    if (tile.worker) return [2, tile.worker];
    return null;
}
function expandTile(tile) {
    if (!tile) return null;
    if (tile[0] === 0) return { teepee: tile[1] };
    if (tile[0] === 1) return { hazard: { type: tile[1], hand: tile[2], points: tile[3] } };
    if (tile[0] === 2) return { worker: tile[1] };
    return null;
}

function compactPlayerState(ps) {
    return [
        compactCards(ps.drawStack),
        compactCards(ps.hand),
        compactCards(ps.discardPile),
        Object.values(Worker).map((w) => ps.workers?.[w] ?? 0),
        ps.buildings ?? [],
        Object.values(Unlockable).map((u) => ps.unlocked?.[u] ?? 0),
        ps.objectives ?? [],
        ps.stationMasters ?? [],
        ps.teepees ?? [],
        ps.hazards ?? [],
        ps.bid ?? null,
        ps.tempCertificates ?? 0,
        ps.balance ?? 0,
        ps.jobMarketToken ? 1 : 0,
        ps.numberOfCowboysUsedInTurn ?? 0,
        ps.locationsActivatedInTurn ?? [],
        ps.turns ?? 0,
        ps.stops ?? {},
        ps.lastEngineMove ?? 0,
        ps.lastUpgradedStation ?? -1,
        ps.pendingStationUpgrade ?? null,
        ps.exchangeTokens ?? 1,
        ps.branchlets ?? 15,
        ps.lastPlacedBranchlet ?? null,
        ps.automaState,
    ];
}
function expandPlayerState(tuple, player) {
    const [
        drawStack,
        hand,
        discardPile,
        workers,
        buildings,
        unlocked,
        objectives,
        stationMasters,
        teepees,
        hazards,
        bid,
        tempCertificates,
        balance,
        jobMarketToken,
        numberOfCowboysUsedInTurn,
        locationsActivatedInTurn,
        turns,
        stops,
        lastEngineMove,
        lastUpgradedStation,
        pendingStationUpgrade,
        exchangeTokens,
        branchlets,
        lastPlacedBranchlet,
        automaState,
    ] = tuple ?? [];
    return {
        player,
        drawStack: expandCards(drawStack),
        hand: expandCards(hand),
        discardPile: expandCards(discardPile),
        workers: Object.fromEntries(Object.values(Worker).map((w, i) => [w, workers?.[i] ?? 0])),
        buildings: buildings ?? [],
        unlocked: Object.fromEntries(Object.values(Unlockable).map((u, i) => [u, unlocked?.[i] ?? 0])),
        objectives: objectives ?? [],
        stationMasters: stationMasters ?? [],
        teepees: teepees ?? [],
        hazards: hazards ?? [],
        bid: bid ?? null,
        tempCertificates: tempCertificates ?? 0,
        balance: balance ?? 0,
        jobMarketToken: !!jobMarketToken,
        numberOfCowboysUsedInTurn: numberOfCowboysUsedInTurn ?? 0,
        locationsActivatedInTurn: locationsActivatedInTurn ?? [],
        turns: turns ?? 0,
        stops: stops ?? {},
        lastEngineMove: lastEngineMove ?? 0,
        lastUpgradedStation: lastUpgradedStation ?? -1,
        pendingStationUpgrade: pendingStationUpgrade ?? null,
        exchangeTokens: exchangeTokens ?? 1,
        branchlets: branchlets ?? 15,
        lastPlacedBranchlet: lastPlacedBranchlet ?? null,
        automaState: automaState ?? null,
    };
}

function compactActionStack(stack, forGameOver) {
    if (forGameOver || (!stack?.actions?.length && !stack?.immediateActions?.length)) return [];
    return [stack.actions, stack.immediateActions];
}
function expandActionStack(stack) {
    // Never return undefined: deserializeGame uses that to call beginTurn().
    return { actions: stack?.[0] ?? [], immediateActions: stack?.[1] ?? [] };
}

export function compactGameState(game, rng, options = {}) {
    return compactSerializedState(serializeGame(game, rng), options);
}

export function compactSerializedState(s, { forGameOver = false, keepRng = false } = {}) {
    return [
        s.edition,
        s.options,
        s.status,
        (s.players ?? []).map((p) => {
            const colour = COLOURS.indexOf(p.color);
            return [p.name, colour >= 0 ? colour : p.color, p.type === "COMPUTER" ? 1 : 0];
        }),
        s.playerOrder,
        s.currentPlayer,
        Object.entries(s.playerStates ?? {}).map(([name, ps]) => [name, compactPlayerState(ps)]),
        compactTrail(s.trail ?? {}),
        compactRailroadTrack(s.railroadTrack ?? {}),
        compactJobMarket(s.jobMarket ?? {}),
        compactCattleMarket(s.cattleMarket ?? {}),
        (s.kcSupply?.piles ?? []).map((pile) => (pile ?? []).map(compactTile)),
        (s.foresights?.spaces ?? []).map((col) => (col ?? []).map((tile) => (tile ? compactTile(tile) : null))),
        [s.objectiveCards?.drawStack ?? [], s.objectiveCards?.available ?? []],
        s.startingObjectiveCards,
        s.canUndo ? 1 : null,
        s.deliveryDisplayOnly ? 1 : null,
        compactActionStack(s.actionStack, forGameOver),
        forGameOver && !keepRng ? null : s.rngState,
    ];
}

export function expandGameState(tuple) {
    const [
        edition,
        options,
        status,
        players,
        playerOrder,
        currentPlayer,
        playerStates,
        trail,
        railroadTrack,
        jobMarket,
        cattleMarket,
        kcPiles,
        foresightSpaces,
        objectiveCards,
        startingObjectiveCards,
        canUndo,
        deliveryDisplayOnly,
        actionStack,
        rngState,
    ] = tuple ?? [];
    const expandedPlayers = (players ?? []).map((p) => ({
        name: p[0],
        color: typeof p[1] === "number" ? COLOURS[p[1]] : p[1],
        type: p[2] ? "COMPUTER" : "HUMAN",
    }));
    return {
        v: 1,
        edition,
        options,
        status,
        players: expandedPlayers,
        playerOrder,
        currentPlayer,
        playerStates: Object.fromEntries(
            (playerStates ?? []).map(([name, ps]) => [name, expandPlayerState(ps, name)]),
        ),
        trail: expandTrail(trail),
        railroadTrack: expandRailroadTrack(railroadTrack, expandedPlayers.map((p) => p.name), edition, options?.railsToTheNorth),
        jobMarket: expandJobMarket(jobMarket),
        cattleMarket: expandCattleMarket(cattleMarket),
        kcSupply: { piles: (kcPiles ?? []).map((pile) => (pile ?? []).map(expandTile)) },
        foresights: {
            spaces: (foresightSpaces ?? [[null, null], [null, null], [null, null]]).map((col) =>
                (col ?? []).map((tile) => (tile ? expandTile(tile) : null)),
            ),
        },
        objectiveCards: { drawStack: objectiveCards?.[0] ?? [], available: objectiveCards?.[1] ?? [] },
        startingObjectiveCards: startingObjectiveCards ?? [],
        canUndo: !!canUndo,
        deliveryDisplayOnly: !!deliveryDisplayOnly,
        actionStack: expandActionStack(actionStack),
        rngState: rngState ?? undefined,
    };
}
