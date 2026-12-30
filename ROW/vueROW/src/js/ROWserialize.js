/**
 * Serialization for the ROW game state (the persisted `gameData`).
 * Mirrors the field set of ROW.serialize but as a plain JSON document.
 */
import { ActionStack, JavaRandom, ROWError, ROWException } from "./ROWcore";
import { CattleMarket, Foresights, Game, JobMarket, KansasCitySupply, ObjectiveCards, PlayerState, RailroadTrack, Trail } from "./ROWengine";
import { JOB_MARKET_COST, OBJECTIVE_CARD_TYPES, STATIONS, cityStrip } from "./ROWdata";
import * as rf from "./ROWreference";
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
        objectiveCards: { drawStack: s.objectiveCards.drawStack.map((c) => c?.id), available: s.objectiveCards.available.map((c) => c?.id) },
        startingObjectiveCards: s.startingObjectiveCards.map((c) => c?.id),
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
// `serializeGame` is the in-memory snapshot shape. Storage uses fixed slots and
// indexes into the ROWreference tables instead: player names appear only in the
// player list, enum names become indexes, cards/tiles become value tuples, and
// defaults that `deserializeGame` can rebuild are left out. ROWfuncs compresses
// the result to gzip+base64.
// ---------------------------------------------------------------------------
function indexAt(table, value) {
    const index = table.indexOf(value);
    return index >= 0 ? index : value;
}
function valueAt(table, value) {
    return typeof value === "number" ? table[value] : value;
}
function valuesAt(table, values) {
    return (values ?? []).map((value) => indexAt(table, value));
}
function namesAt(table, values) {
    return (values ?? []).map((value) => valueAt(table, value));
}
function playerIndexOf(playerIndex, name) {
    return playerIndex.get(name) ?? -1;
}
/** Drop trailing defaults; import fills them from the constructor/slot default. */
function trimTrailing(values) {
    while (values.length > 0 && (values[values.length - 1] === null || values[values.length - 1] === undefined)) values.pop();
    return values;
}
/** Same, for optional slots that use -1 instead of null. */
function trimTrailingDefaults(values) {
    while (values.length > 1 && [null, undefined, -1].includes(values[values.length - 1])) values.pop();
    return values;
}

function compactCard(card) {
    if (card == null) return null;
    if (typeof card === "string") return [rf.CARD_STRING, card];
    if (card && typeof card === "object") {
        const type = rf.CATTLE_TYPE_VALUES.indexOf(card.type);
        if (type >= 0) {
            const value = card.value ?? rf.CATTLE_CARD_VALUE[card.type] ?? 0;
            const tuple = [rf.CARD_CATTLE, type, card.points ?? 0];
            if (value !== rf.CATTLE_CARD_VALUE[card.type] || card.added) tuple.push(value);
            if (card.added) tuple.push(1);
            return tuple;
        }
        const objective = rf.OBJECTIVE_ID_VALUES.indexOf(card.id);
        if (objective >= 0) return [rf.CARD_OBJECTIVE, objective];
    }
    return [rf.CARD_RAW, card];
}
function expandCard(card) {
    if (card?.[0] === rf.CARD_CATTLE) {
        const type = rf.CATTLE_TYPE_VALUES[card[1]];
        const expanded = { type, points: card[2], value: card[3] ?? rf.CATTLE_CARD_VALUE[type] ?? 0 };
        if (card[4]) expanded.added = true;
        return expanded;
    }
    if (card?.[0] === rf.CARD_OBJECTIVE) return OBJECTIVE_CARD_TYPES[rf.OBJECTIVE_ID_VALUES[card[1]]] ?? { id: rf.OBJECTIVE_ID_VALUES[card[1]] };
    if (card?.[0] === rf.CARD_STRING) return card[1];
    return card?.[1] ?? null;
}
function compactCards(cards) {
    return (cards ?? []).map(compactCard);
}
function hiddenCards(cards) {
    return (cards ?? []).map(() => null);
}
function hiddenValues(values) {
    return (values ?? []).map(() => null);
}
function hasHiddenPlaceholder(values) {
    return (values ?? []).some((value) => value == null);
}
/** True when the common hidden payload is present, not just public null placeholders. */
export function commonHiddenLoaded(state) {
    return (
        !hasHiddenPlaceholder((state.kcSupply?.piles ?? []).flat()) &&
        !hasHiddenPlaceholder(state.cattleMarket?.drawStack) &&
        !hasHiddenPlaceholder(state.objectiveCards?.drawStack) &&
        !hasHiddenPlaceholder(state.startingObjectiveCards)
    );
}
/** True when this seat's hidden cards/automa deck are present, not public placeholders. */
export function playerHiddenLoaded(state, playerName) {
    const ps = state.playerStates?.[playerName];
    if (!ps) return false;
    const computer = state.players?.find((player) => player.name === playerName)?.type === "COMPUTER";
    return (
        !hasHiddenPlaceholder(ps.drawStack) &&
        !hasHiddenPlaceholder(ps.hand) &&
        !hasHiddenPlaceholder(ps.discardPile) &&
        (!computer || !!ps.automaState)
    );
}
function expandCards(cards) {
    return (cards ?? []).map(expandCard);
}

function compactHazard(hazard) {
    return hazard ? [indexAt(rf.HAZARD_TYPE_VALUES, hazard.type), indexAt(rf.HAND_VALUES, hazard.hand), hazard.points] : null;
}
function expandHazard(hazard) {
    return hazard && hazard !== -1
        ? {
            type: valueAt(rf.HAZARD_TYPE_VALUES, hazard[rf.HAZARD_TYPE]),
            hand: valueAt(rf.HAND_VALUES, hazard[rf.HAZARD_HAND]),
            points: hazard[rf.HAZARD_POINTS],
        }
        : null;
}

function compactTile(tile) {
    if (!tile) return null;
    if (tile.teepee) return [rf.TILE_TEEPEE, indexAt(rf.TEEPEE_VALUES, tile.teepee)];
    if (tile.hazard) {
        return [
            rf.TILE_HAZARD,
            indexAt(rf.HAZARD_TYPE_VALUES, tile.hazard.type),
            indexAt(rf.HAND_VALUES, tile.hazard.hand),
            tile.hazard.points,
        ];
    }
    if (tile.worker) return [rf.TILE_WORKER, indexAt(rf.WORKER_VALUES, tile.worker)];
    return null;
}
function expandTile(tile) {
    if (!tile) return null;
    if (tile[rf.TILE_KIND] === rf.TILE_TEEPEE) return { teepee: valueAt(rf.TEEPEE_VALUES, tile[rf.TILE_VALUE]) };
    if (tile[rf.TILE_KIND] === rf.TILE_HAZARD) {
        return {
            hazard: {
                type: valueAt(rf.HAZARD_TYPE_VALUES, tile[rf.TILE_VALUE]),
                hand: valueAt(rf.HAND_VALUES, tile[rf.TILE_HAND]),
                points: tile[rf.TILE_POINTS],
            },
        };
    }
    if (tile[rf.TILE_KIND] === rf.TILE_WORKER) return { worker: valueAt(rf.WORKER_VALUES, tile[rf.TILE_VALUE]) };
    return null;
}

function compactTrail(trail, playerIndex) {
    const locations = Object.entries(trail.locations ?? {}).filter(([, location]) => location.building || location.teepee || location.hazard);
    return [
        Object.entries(trail.playerLocations ?? {}).map(([name, location]) => [playerIndexOf(playerIndex, name), indexAt(rf.TRAIL_LOCATION_VALUES, location)]),
        locations.map(([name, location]) => trimTrailingDefaults([
            indexAt(rf.TRAIL_LOCATION_VALUES, name),
            location.building ? [indexAt(rf.BUILDING_VALUES, location.building.name), playerIndexOf(playerIndex, location.building.player)] : -1,
            location.teepee ? indexAt(rf.TEEPEE_VALUES, location.teepee) : -1,
            location.hazard ? compactHazard(location.hazard) : -1,
        ])),
    ];
}
function expandTrail(tuple, playerName) {
    return {
        playerLocations: Object.fromEntries(
            (tuple?.[rf.TRAIL_PLAYER_LOCATIONS] ?? [])
                .map(([player, location]) => [playerName(player), valueAt(rf.TRAIL_LOCATION_VALUES, location)])
                .filter(([name]) => name),
        ),
        locations: Object.fromEntries(
            (tuple?.[rf.TRAIL_LOCATIONS] ?? []).map(([location, building, teepee, hazard]) => [
                valueAt(rf.TRAIL_LOCATION_VALUES, location),
                {
                    building: Array.isArray(building)
                        ? {
                            name: valueAt(rf.BUILDING_VALUES, building[rf.BUILDING_NAME]),
                            player: building[rf.BUILDING_PLAYER] >= 0 ? playerName(building[rf.BUILDING_PLAYER]) : null,
                        }
                        : null,
                    teepee: teepee === null || teepee === undefined || teepee < 0 ? null : valueAt(rf.TEEPEE_VALUES, teepee),
                    hazard: expandHazard(hazard),
                },
            ]),
        ),
    };
}

function compactRailroadTrack(track, playerIndex) {
    return [
        Object.entries(track.players ?? {})
            .filter(([, space]) => space !== "0")
            .map(([name, space]) => [playerIndexOf(playerIndex, name), space]),
        Object.entries(track.cities ?? {})
            .filter(([, owners]) => owners.length > 0)
            .map(([city, owners]) => [indexAt(rf.CITY_VALUES, city), owners.map((name) => playerIndexOf(playerIndex, name))]),
        trimTrailing(
            (track.stations ?? []).map((station) =>
                station.upgradedBy?.length || station.stationMaster || station.worker
                    ? trimTrailingDefaults([
                        station.upgradedBy.map((name) => playerIndexOf(playerIndex, name)),
                        station.worker ? indexAt(rf.WORKER_VALUES, station.worker) : -1,
                        station.stationMaster ? indexAt(rf.STATION_MASTER_VALUES, station.stationMaster) : -1,
                    ])
                    : null,
            ),
        ),
        Object.entries(track.branchlets ?? {}).map(([town, owners]) => [indexAt(rf.TOWN_VALUES, town), owners.map((name) => playerIndexOf(playerIndex, name))]),
        Object.entries(track.mediumTownTiles ?? {}).map(([town, tile]) => [indexAt(rf.TOWN_VALUES, town), indexAt(rf.MEDIUM_TOWN_TILE_VALUES, tile)]),
        (track.bonusStationMasters ?? []).map((name) => indexAt(rf.STATION_MASTER_VALUES, name)),
    ];
}
function expandRailroadTrack(tuple, playerNames, edition, railsToTheNorth) {
    const allCities = Object.fromEntries(cityStrip(edition, !!railsToTheNorth).map((city) => [city, []]));
    const allPlayers = Object.fromEntries((playerNames ?? []).map((name) => [name, "0"]));
    return {
        players: {
            ...allPlayers,
            ...Object.fromEntries(
                (tuple?.[rf.RAILROAD_PLAYERS] ?? [])
                    .map(([player, space]) => [playerNames[player] ?? null, space])
                    .filter(([name]) => name),
            ),
        },
        cities: {
            ...allCities,
            ...Object.fromEntries(
                (tuple?.[rf.RAILROAD_CITIES] ?? []).map(([city, owners]) => [
                    valueAt(rf.CITY_VALUES, city),
                    (owners ?? []).map((player) => playerNames[player]).filter(Boolean),
                ]),
            ),
        },
        stations: STATIONS.map((_, index) => {
            const station = tuple?.[rf.RAILROAD_STATIONS]?.[index];
            const worker = station?.[rf.RAILROAD_STATION_WORKER];
            const master = station?.[rf.RAILROAD_STATION_MASTER];
            return {
                upgradedBy: (station?.[rf.RAILROAD_STATION_OWNERS] ?? []).map((player) => playerNames[player]).filter(Boolean),
                stationMaster: master === null || master === undefined || master < 0 ? null : valueAt(rf.STATION_MASTER_VALUES, master),
                worker: worker === null || worker === undefined || worker < 0 ? null : valueAt(rf.WORKER_VALUES, worker),
            };
        }),
        branchlets: Object.fromEntries(
            (tuple?.[rf.RAILROAD_BRANCHLETS] ?? []).map(([town, owners]) => [
                valueAt(rf.TOWN_VALUES, town),
                (owners ?? []).map((player) => playerNames[player]).filter(Boolean),
            ]),
        ),
        mediumTownTiles: Object.fromEntries(
            (tuple?.[rf.RAILROAD_MEDIUM_TOWNS] ?? []).map(([town, tile]) => [valueAt(rf.TOWN_VALUES, town), valueAt(rf.MEDIUM_TOWN_TILE_VALUES, tile)]),
        ),
        bonusStationMasters: (tuple?.[rf.RAILROAD_BONUS_STATION_MASTERS] ?? []).map((master) => valueAt(rf.STATION_MASTER_VALUES, master)),
    };
}

function compactJobMarket(market) {
    const rows = (market.rows ?? []).map((row) =>
        row.takenSlots?.length
            ? [row.workers.map((worker) => indexAt(rf.WORKER_VALUES, worker)), row.takenSlots]
            : [row.workers.map((worker) => indexAt(rf.WORKER_VALUES, worker))],
    );
    while (rows.length > 0 && rows[rows.length - 1][rf.JOB_ROW_WORKERS].length === 0 && !rows[rows.length - 1][rf.JOB_ROW_TAKEN]?.length) rows.pop();
    return [rows, market.currentRowIndex ?? 0];
}
function expandJobMarket(tuple) {
    const source = tuple?.[rf.JOB_MARKET_ROWS] ?? [];
    return {
        rows: JOB_MARKET_COST.map((_, index) => {
            const row = source[index];
            return {
                workers: (row?.[rf.JOB_ROW_WORKERS] ?? []).map((worker) => valueAt(rf.WORKER_VALUES, worker)),
                ...(row?.[rf.JOB_ROW_TAKEN]?.length ? { takenSlots: row[rf.JOB_ROW_TAKEN] } : {}),
            };
        }),
        currentRowIndex: tuple?.[rf.JOB_MARKET_ROW_INDEX] ?? 0,
    };
}

function compactCattleMarket(market, hidden = false) {
    return [hidden ? hiddenCards(market.drawStack) : compactCards(market.drawStack), compactCards(market.market), market.simmental ? 1 : 0];
}
function expandCattleMarket(tuple) {
    return {
        drawStack: expandCards(tuple?.[rf.CATTLE_MARKET_DRAW]),
        market: expandCards(tuple?.[rf.CATTLE_MARKET_AVAILABLE]),
        simmental: !!tuple?.[rf.CATTLE_MARKET_SIMMENTAL],
    };
}

function compactAutoma(state, hidden = false) {
    if (!state) return null;
    return [
        indexAt(rf.DIFFICULTY_VALUES, state.difficulty),
        indexAt(rf.WORKER_VALUES, state.specialization),
        hidden ? hiddenCards(state.drawStack) : valuesAt(rf.GARTH_CARD_VALUES, state.drawStack),
        hidden ? hiddenCards(state.discardPile) : valuesAt(rf.GARTH_CARD_VALUES, state.discardPile),
    ];
}
function expandAutoma(tuple) {
    if (!tuple || tuple === -1) return null;
    const [difficulty, specialization, drawStack, discardPile] = tuple;
    return {
        drawStack: namesAt(rf.GARTH_CARD_VALUES, drawStack),
        discardPile: namesAt(rf.GARTH_CARD_VALUES, discardPile),
        difficulty: valueAt(rf.DIFFICULTY_VALUES, difficulty),
        specialization: valueAt(rf.WORKER_VALUES, specialization),
    };
}

function compactPlayerState(state, hidden = false) {
    const out = [];
    out[rf.PS_DRAW] = hidden ? hiddenCards(state.drawStack) : compactCards(state.drawStack);
    out[rf.PS_HAND] = hidden ? hiddenCards(state.hand) : compactCards(state.hand);
    out[rf.PS_DISCARD] = hidden ? hiddenCards(state.discardPile) : compactCards(state.discardPile);
    out[rf.PS_WORKERS] = rf.WORKER_VALUES.map((worker) => state.workers?.[worker] ?? 0);
    out[rf.PS_BUILDINGS] = valuesAt(rf.BUILDING_VALUES, state.buildings);
    out[rf.PS_UNLOCKED] = rf.UNLOCKABLE_VALUES.map((unlock) => state.unlocked?.[unlock] ?? 0);
    out[rf.PS_OBJECTIVES] = valuesAt(rf.OBJECTIVE_ID_VALUES, state.objectives);
    out[rf.PS_STATION_MASTERS] = valuesAt(rf.STATION_MASTER_VALUES, state.stationMasters);
    out[rf.PS_TEEPEES] = valuesAt(rf.TEEPEE_VALUES, state.teepees);
    out[rf.PS_HAZARDS] = (state.hazards ?? []).map(compactHazard);
    out[rf.PS_BID] = state.bid ? [state.bid.position, state.bid.points] : 0;
    out[rf.PS_TEMP_CERTIFICATES] = state.tempCertificates ?? 0;
    out[rf.PS_BALANCE] = state.balance ?? 0;
    out[rf.PS_JOB_MARKET_TOKEN] = state.jobMarketToken ? 1 : 0;
    out[rf.PS_COWBOYS_USED] = state.numberOfCowboysUsedInTurn ?? 0;
    out[rf.PS_LOCATIONS_ACTIVATED] = valuesAt(rf.TRAIL_LOCATION_VALUES, state.locationsActivatedInTurn);
    out[rf.PS_TURNS] = state.turns ?? 0;
    out[rf.PS_STOPS] = Object.entries(state.stops ?? {}).map(([location, count]) => [indexAt(rf.TRAIL_LOCATION_VALUES, location), count]);
    out[rf.PS_LAST_ENGINE_MOVE] = state.lastEngineMove ?? 0;
    out[rf.PS_LAST_UPGRADED_STATION] = state.lastUpgradedStation ?? -1;
    out[rf.PS_PENDING_STATION_UPGRADE] = state.pendingStationUpgrade ?? -1;
    out[rf.PS_EXCHANGE_TOKENS] = state.exchangeTokens ?? 1;
    out[rf.PS_BRANCHLETS] = state.branchlets ?? 15;
    out[rf.PS_LAST_BRANCHLET] = state.lastPlacedBranchlet ? indexAt(rf.TOWN_VALUES, state.lastPlacedBranchlet) : -1;
    out[rf.PS_AUTOMA] = hidden ? -1 : compactAutoma(state.automaState) ?? -1;
    return trimTrailingDefaults(out);
}
function expandPlayerState(tuple, player) {
    const bid = tuple?.[rf.PS_BID];
    return {
        player,
        drawStack: expandCards(tuple?.[rf.PS_DRAW]),
        hand: expandCards(tuple?.[rf.PS_HAND]),
        discardPile: expandCards(tuple?.[rf.PS_DISCARD]),
        workers: Object.fromEntries(rf.WORKER_VALUES.map((worker, index) => [worker, tuple?.[rf.PS_WORKERS]?.[index] ?? 0])),
        buildings: (tuple?.[rf.PS_BUILDINGS] ?? []).map((building) => valueAt(rf.BUILDING_VALUES, building)),
        unlocked: Object.fromEntries(rf.UNLOCKABLE_VALUES.map((unlock, index) => [unlock, tuple?.[rf.PS_UNLOCKED]?.[index] ?? 0])),
        objectives: (tuple?.[rf.PS_OBJECTIVES] ?? []).map((objective) => valueAt(rf.OBJECTIVE_ID_VALUES, objective)),
        stationMasters: (tuple?.[rf.PS_STATION_MASTERS] ?? []).map((master) => valueAt(rf.STATION_MASTER_VALUES, master)),
        teepees: (tuple?.[rf.PS_TEEPEES] ?? []).map((teepee) => valueAt(rf.TEEPEE_VALUES, teepee)),
        hazards: (tuple?.[rf.PS_HAZARDS] ?? []).map(expandHazard),
        bid: bid ? { position: bid[0], points: bid[1] } : null,
        tempCertificates: tuple?.[rf.PS_TEMP_CERTIFICATES] ?? 0,
        balance: tuple?.[rf.PS_BALANCE] ?? 0,
        jobMarketToken: !!tuple?.[rf.PS_JOB_MARKET_TOKEN],
        numberOfCowboysUsedInTurn: tuple?.[rf.PS_COWBOYS_USED] ?? 0,
        locationsActivatedInTurn: (tuple?.[rf.PS_LOCATIONS_ACTIVATED] ?? []).map((location) => valueAt(rf.TRAIL_LOCATION_VALUES, location)),
        turns: tuple?.[rf.PS_TURNS] ?? 0,
        stops: Object.fromEntries((tuple?.[rf.PS_STOPS] ?? []).map(([location, count]) => [valueAt(rf.TRAIL_LOCATION_VALUES, location), count])),
        lastEngineMove: tuple?.[rf.PS_LAST_ENGINE_MOVE] ?? 0,
        lastUpgradedStation: tuple?.[rf.PS_LAST_UPGRADED_STATION] ?? -1,
        pendingStationUpgrade: tuple?.[rf.PS_PENDING_STATION_UPGRADE] === -1 || tuple?.[rf.PS_PENDING_STATION_UPGRADE] === undefined ? null : tuple[rf.PS_PENDING_STATION_UPGRADE],
        exchangeTokens: tuple?.[rf.PS_EXCHANGE_TOKENS] ?? 1,
        branchlets: tuple?.[rf.PS_BRANCHLETS] ?? 15,
        lastPlacedBranchlet:
            tuple?.[rf.PS_LAST_BRANCHLET] === -1 || tuple?.[rf.PS_LAST_BRANCHLET] === undefined
                ? null
                : valueAt(rf.TOWN_VALUES, tuple[rf.PS_LAST_BRANCHLET]),
        automaState: expandAutoma(tuple?.[rf.PS_AUTOMA]),
    };
}

function compactActionParam(key, value) {
    if (value === null || value === undefined) return value;
    switch (key) {
        case "steps":
        case "location":
        case "from":
            return Array.isArray(value) ? valuesAt(rf.TRAIL_LOCATION_VALUES, value) : indexAt(rf.TRAIL_LOCATION_VALUES, value);
        case "to":
            return typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value)) ? Number(value) : value;
        case "upTo":
            return value === true ? 1 : value === false ? 0 : value;
        case "city":
            return indexAt(rf.CITY_VALUES, value);
        case "worker":
            return indexAt(rf.WORKER_VALUES, value);
        case "cattleCards":
            return (value ?? []).map(compactCard);
        case "card":
        case "objectiveCard":
            return compactCard(value);
        case "cattleType":
            return indexAt(rf.CATTLE_TYPE_VALUES, value);
        case "unlock":
            return indexAt(rf.UNLOCKABLE_VALUES, value);
        case "town":
            return indexAt(rf.TOWN_VALUES, value);
        case "building":
            return indexAt(rf.BUILDING_VALUES, value);
        case "stationMaster":
            return indexAt(rf.STATION_MASTER_VALUES, value);
        default:
            return value;
    }
}
function expandActionParam(key, value) {
    if (value === null || value === undefined) return value;
    switch (key) {
        case "steps":
        case "location":
        case "from":
            return Array.isArray(value) ? (value ?? []).map((location) => valueAt(rf.TRAIL_LOCATION_VALUES, location)) : valueAt(rf.TRAIL_LOCATION_VALUES, value);
        case "to":
            return typeof value === "number" ? String(value) : value;
        case "upTo":
            return typeof value === "number" ? value !== 0 : value;
        case "city":
            return valueAt(rf.CITY_VALUES, value);
        case "worker":
            return valueAt(rf.WORKER_VALUES, value);
        case "cattleCards":
            return (value ?? []).map(expandCard);
        case "card":
        case "objectiveCard":
            return expandCard(value);
        case "cattleType":
            return valueAt(rf.CATTLE_TYPE_VALUES, value);
        case "unlock":
            return valueAt(rf.UNLOCKABLE_VALUES, value);
        case "town":
            return valueAt(rf.TOWN_VALUES, value);
        case "building":
            return valueAt(rf.BUILDING_VALUES, value);
        case "stationMaster":
            return valueAt(rf.STATION_MASTER_VALUES, value);
        default:
            return value;
    }
}

export function compactAction(action) {
    if (!action) return null;
    const code = rf.actionCode(action.type);
    if (code === undefined) return [-1, action];
    const keys = Object.keys(action).filter((key) => key !== "type" && action[key] !== undefined);
    if (keys.length === 0) return [code];
    if (keys.some((key) => !(key in rf.ACTION_PARAM_BIT))) return [code, -1, action];
    let mask = 0;
    const values = [];
    for (const key of rf.ACTION_PARAM_KEYS) {
        if (action[key] === undefined) continue;
        mask |= rf.ACTION_PARAM_BIT[key];
        values.push(compactActionParam(key, action[key]));
    }
    return [code, mask, ...values];
}
export function expandAction(tuple) {
    if (!Array.isArray(tuple)) return tuple;
    if (tuple[0] === -1) return tuple[1];
    const type = rf.actionTypeByCode(tuple[0]);
    if (!type) return null;
    if (tuple.length === 1) return { type };
    if (tuple[1] === -1) return { ...tuple[2], type };
    return expandActionFields(type, tuple[1], tuple, 2);
}
function expandActionFields(type, mask, values, start) {
    const action = { type };
    let index = start;
    for (const key of rf.ACTION_PARAM_KEYS) {
        if (!(mask & rf.ACTION_PARAM_BIT[key])) continue;
        action[key] = expandActionParam(key, values[index++]);
    }
    return action;
}
export function compactHistoryActionParams(action) {
    if (!action) return null;
    const tuple = compactAction(action);
    if (!tuple || tuple.length <= 1) return null;
    if (tuple[0] === -1) return tuple;
    return tuple.slice(1);
}
export function expandHistoryAction(code, payload) {
    const type = rf.actionTypeByCode(code);
    if (!type) return null;
    if (payload === null || payload === undefined) return { type };
    if (payload[0] === -1) return { ...payload[1], type };
    return expandActionFields(type, payload[0], payload, 1);
}

function compactPossibleAction(possible) {
    if (!possible) return null;
    if (possible.kind === "mandatory") {
        return [rf.STACK_MANDATORY, typeof possible.action === "string" ? rf.actionCode(possible.action) : compactAction(possible.action) ?? 0];
    }
    if (possible.kind === "any") return [rf.STACK_ANY, (possible.actions ?? []).map(compactPossibleAction)];
    if (possible.kind === "choice") return [rf.STACK_CHOICE, (possible.actions ?? []).map(compactPossibleAction)];
    if (possible.kind === "repeat") {
        return [rf.STACK_REPEAT, possible.atLeast ?? 0, possible.atMost ?? 0, compactPossibleAction(possible.repeatingAction), compactPossibleAction(possible.current) ?? 0, possible.started ? 1 : 0];
    }
    if (possible.kind === "whenThen") {
        return [
            rf.STACK_WHEN_THEN,
            possible.atLeast ?? 0,
            possible.atMost ?? 0,
            rf.actionCode(possible.when) ?? possible.when,
            rf.actionCode(possible.then) ?? possible.then,
            possible.thens ?? 0,
            compactPossibleAction(possible.current) ?? 0,
            possible.started ? 1 : 0,
        ];
    }
    return null;
}
function expandPossibleAction(tuple) {
    if (!tuple) return null;
    if (tuple[0] === rf.STACK_MANDATORY) {
        const action = tuple[1];
        return {
            kind: "mandatory",
            action: action === 0 ? null : typeof action === "number" ? rf.actionTypeByCode(action) : expandAction(action),
        };
    }
    if (tuple[0] === rf.STACK_ANY) return { kind: "any", actions: (tuple[1] ?? []).map(expandPossibleAction) };
    if (tuple[0] === rf.STACK_CHOICE) return { kind: "choice", actions: (tuple[1] ?? []).map(expandPossibleAction) };
    if (tuple[0] === rf.STACK_REPEAT) {
        return {
            kind: "repeat",
            atLeast: tuple[1] ?? 0,
            atMost: tuple[2] ?? 0,
            repeatingAction: expandPossibleAction(tuple[3]),
            current: tuple[4] ? expandPossibleAction(tuple[4]) : null,
            started: !!tuple[5],
        };
    }
    if (tuple[0] === rf.STACK_WHEN_THEN) {
        return {
            kind: "whenThen",
            atLeast: tuple[1] ?? 0,
            atMost: tuple[2] ?? 0,
            when: rf.actionTypeByCode(tuple[3]) ?? tuple[3],
            then: rf.actionTypeByCode(tuple[4]) ?? tuple[4],
            thens: tuple[5] ?? 0,
            current: tuple[6] ? expandPossibleAction(tuple[6]) : null,
            started: !!tuple[7],
        };
    }
    return null;
}

function compactActionStack(stack, forGameOver) {
    if (forGameOver || !stack) return [];
    return [
        (stack.actions ?? []).map(compactPossibleAction),
        (stack.immediateActions ?? []).map(compactPossibleAction),
    ];
}
function expandActionStack(stack) {
    // Never return undefined: deserializeGame uses that to call beginTurn().
    return {
        actions: (stack?.[0] ?? []).map(expandPossibleAction),
        immediateActions: (stack?.[1] ?? []).map(expandPossibleAction),
    };
}

function compactOptions(options) {
    let flags = 0;
    if (options.simmental) flags |= rf.OPTION_FLAG_SIMMENTAL;
    if (options.stationMasterPromos) flags |= rf.OPTION_FLAG_STATION_MASTER_PROMOS;
    if (options.building11) flags |= rf.OPTION_FLAG_BUILDING_11;
    if (options.building13) flags |= rf.OPTION_FLAG_BUILDING_13;
    if (options.railsToTheNorth) flags |= rf.OPTION_FLAG_RTTN;
    const out = [];
    out[rf.OPTION_MODE] = indexAt(rf.MODE_VALUES, options.mode);
    out[rf.OPTION_BUILDINGS] = indexAt(rf.BUILDINGS_VALUES, options.buildings);
    out[rf.OPTION_PLAYER_ORDER] = indexAt(rf.PLAYER_ORDER_VALUES, options.playerOrder);
    out[rf.OPTION_VARIANT] = indexAt(rf.VARIANT_VALUES, options.variant);
    out[rf.OPTION_FLAGS] = flags;
    out[rf.OPTION_DIFFICULTY] = options.difficulty === undefined ? null : indexAt(rf.DIFFICULTY_VALUES, options.difficulty);
    return trimTrailing(out);
}
function expandOptions(tuple, edition) {
    const flags = tuple?.[rf.OPTION_FLAGS] ?? 0;
    const difficulty = tuple?.[rf.OPTION_DIFFICULTY];
    const options = {
        edition,
        mode: valueAt(rf.MODE_VALUES, tuple?.[rf.OPTION_MODE]),
        buildings: valueAt(rf.BUILDINGS_VALUES, tuple?.[rf.OPTION_BUILDINGS]),
        playerOrder: valueAt(rf.PLAYER_ORDER_VALUES, tuple?.[rf.OPTION_PLAYER_ORDER]),
        variant: valueAt(rf.VARIANT_VALUES, tuple?.[rf.OPTION_VARIANT]),
        simmental: !!(flags & rf.OPTION_FLAG_SIMMENTAL),
        stationMasterPromos: !!(flags & rf.OPTION_FLAG_STATION_MASTER_PROMOS),
        building11: !!(flags & rf.OPTION_FLAG_BUILDING_11),
        building13: !!(flags & rf.OPTION_FLAG_BUILDING_13),
        railsToTheNorth: !!(flags & rf.OPTION_FLAG_RTTN),
    };
    if (difficulty !== null && difficulty !== undefined) options.difficulty = valueAt(rf.DIFFICULTY_VALUES, difficulty);
    return options;
}

export function compactGameState(game, rng, options = {}) {
    return compactSerializedState(serializeGame(game, rng), options);
}

/** Tiny setup recipe: seed + original input player order rebuilds the opening. */
export function compactSetupRecipe(state, seed, players) {
    const input = players ?? (state.players ?? []).map((player) => ({ ...player }));
    const order = input.map((player) => (state.players ?? []).findIndex((entry) => entry.name === player.name)).filter((index) => index >= 0);
    return [rf.SETUP_RECIPE, seed, order];
}
export function expandSetupRecipe(recipe, state) {
    const rng = new JavaRandom(Number(recipe?.[rf.SETUP_RECIPE_SEED]));
    const players = (recipe?.[rf.SETUP_RECIPE_PLAYERS] ?? [])
        .map((index) => state.players?.[index])
        .filter(Boolean)
        .map((player) => ({ ...player }));
    const game = Game.start(players, state.options, rng);
    return serializeGame(game, rng);
}

export function compactSerializedState(s, { forGameOver = false, keepRng = false, hidden = false } = {}) {
    const players = s.players ?? [];
    const playerIndex = new Map(players.map((player, index) => [player.name, index]));
    const state = [];
    state[rf.STATE_EDITION] = indexAt(rf.EDITION_VALUES, s.edition);
    state[rf.STATE_OPTIONS] = compactOptions(s.options ?? {});
    state[rf.STATE_STATUS] = indexAt(rf.STATUS_VALUES, s.status);
    state[rf.STATE_PLAYERS] = players.map((player) => {
        const out = [];
        out[rf.PLAYER_NAME] = player.name;
        out[rf.PLAYER_COLOUR] = indexAt(rf.COLOURS, player.color);
        out[rf.PLAYER_COMPUTER] = player.type === "COMPUTER" ? 1 : 0;
        return out;
    });
    state[rf.STATE_PLAYER_ORDER] = (s.playerOrder ?? []).map((name) => playerIndexOf(playerIndex, name));
    state[rf.STATE_CURRENT_PLAYER] = playerIndexOf(playerIndex, s.currentPlayer);
    state[rf.STATE_PLAYER_STATES] = Object.entries(s.playerStates ?? {}).map(([name, playerState]) => [
        playerIndexOf(playerIndex, name),
        compactPlayerState(playerState, hidden),
    ]);
    state[rf.STATE_TRAIL] = compactTrail(s.trail ?? {}, playerIndex);
    state[rf.STATE_RAILROAD] = compactRailroadTrack(s.railroadTrack ?? {}, playerIndex);
    state[rf.STATE_JOB_MARKET] = compactJobMarket(s.jobMarket ?? {});
    state[rf.STATE_CATTLE_MARKET] = compactCattleMarket(s.cattleMarket ?? {}, hidden);
    state[rf.STATE_KC_SUPPLY] = hidden
        ? (s.kcSupply?.piles ?? []).map((pile) => hiddenValues(pile))
        : (s.kcSupply?.piles ?? []).map((pile) => (pile ?? []).map(compactTile));
    state[rf.STATE_FORESIGHTS] = (s.foresights?.spaces ?? []).map((column) => (column ?? []).map((tile) => (tile ? compactTile(tile) : 0)));
    state[rf.STATE_OBJECTIVE_CARDS] = [
        hidden ? hiddenValues(s.objectiveCards?.drawStack) : valuesAt(rf.OBJECTIVE_ID_VALUES, s.objectiveCards?.drawStack),
        valuesAt(rf.OBJECTIVE_ID_VALUES, s.objectiveCards?.available),
    ];
    state[rf.STATE_STARTING_OBJECTIVES] = hidden ? hiddenValues(s.startingObjectiveCards) : valuesAt(rf.OBJECTIVE_ID_VALUES, s.startingObjectiveCards);
    state[rf.STATE_CAN_UNDO] = hidden ? 0 : s.canUndo ? 1 : 0;
    state[rf.STATE_DELIVERY_VIEW] = hidden ? 0 : s.deliveryDisplayOnly ? 1 : 0;
    state[rf.STATE_ACTION_STACK] = hidden ? [] : compactActionStack(s.actionStack, forGameOver);
    state[rf.STATE_RNG] = hidden || (forGameOver && !keepRng) ? null : s.rngState;
    return trimTrailing(state);
}

export function expandGameState(tuple) {    const expandedEdition = valueAt(rf.EDITION_VALUES, tuple?.[rf.STATE_EDITION]);
    const expandedPlayers = (tuple?.[rf.STATE_PLAYERS] ?? []).map((player) => {
        const out = {};
        out.name = player[rf.PLAYER_NAME];
        out.color = typeof player[rf.PLAYER_COLOUR] === "number" ? rf.COLOURS[player[rf.PLAYER_COLOUR]] : player[rf.PLAYER_COLOUR];
        out.type = player[rf.PLAYER_COMPUTER] ? "COMPUTER" : "HUMAN";
        return out;
    });
    const playerNames = expandedPlayers.map((player) => player.name);
    const playerName = (index) => (typeof index === "number" ? playerNames[index] ?? null : null);
    const expandedOptions = expandOptions(tuple?.[rf.STATE_OPTIONS], expandedEdition);
    const objectiveCards = tuple?.[rf.STATE_OBJECTIVE_CARDS] ?? [];
    const kcPiles = tuple?.[rf.STATE_KC_SUPPLY];
    const foresightSpaces = tuple?.[rf.STATE_FORESIGHTS];
    const startingObjectiveCards = tuple?.[rf.STATE_STARTING_OBJECTIVES];
    return {
        v: 1,
        edition: expandedEdition,
        options: expandedOptions,
        status: valueAt(rf.STATUS_VALUES, tuple?.[rf.STATE_STATUS]),
        players: expandedPlayers,
        playerOrder: (tuple?.[rf.STATE_PLAYER_ORDER] ?? []).map(playerName).filter(Boolean),
        currentPlayer: playerName(tuple?.[rf.STATE_CURRENT_PLAYER]),
        playerStates: Object.fromEntries(
            (tuple?.[rf.STATE_PLAYER_STATES] ?? [])
                .map(([index, state]) => [playerName(index), expandPlayerState(state, playerName(index))])
                .filter(([name]) => name),
        ),
        trail: expandTrail(tuple?.[rf.STATE_TRAIL], playerName),
        railroadTrack: expandRailroadTrack(tuple?.[rf.STATE_RAILROAD], playerNames, expandedEdition, expandedOptions.railsToTheNorth),
        jobMarket: expandJobMarket(tuple?.[rf.STATE_JOB_MARKET]),
        cattleMarket: expandCattleMarket(tuple?.[rf.STATE_CATTLE_MARKET]),
        kcSupply: { piles: Array.isArray(kcPiles) ? kcPiles.map((pile) => (pile ?? []).map(expandTile)) : [[], [], []] },
        foresights: {
            spaces: (Array.isArray(foresightSpaces) ? foresightSpaces : [[0, 0], [0, 0], [0, 0]]).map((column) =>
                (column ?? []).map((tile) => (tile ? expandTile(tile) : null)),
            ),
        },
        objectiveCards: {
            drawStack: (objectiveCards?.[0] ?? []).map((card) => valueAt(rf.OBJECTIVE_ID_VALUES, card)),
            available: (objectiveCards?.[1] ?? []).map((card) => valueAt(rf.OBJECTIVE_ID_VALUES, card)),
        },
        startingObjectiveCards: (Array.isArray(startingObjectiveCards) ? startingObjectiveCards : []).map((card) => valueAt(rf.OBJECTIVE_ID_VALUES, card)),
        canUndo: !!tuple?.[rf.STATE_CAN_UNDO],
        deliveryDisplayOnly: !!tuple?.[rf.STATE_DELIVERY_VIEW],
        actionStack: expandActionStack(tuple?.[rf.STATE_ACTION_STACK]),
        rngState: tuple?.[rf.STATE_RNG] ?? undefined,
    };
}

// ---------------------------------------------------------------------------
// Hidden payloads. The public state is the same compact shape with hidden
// arrays replaced by null placeholders (lengths keep the UI counts correct).
// The server stores these blobs opaquely; only the client merges them.
// ---------------------------------------------------------------------------
export function compactCommonHidden(s, { forGameOver = false } = {}) {
    return [
        rf.HIDDEN_VERSION,
        compactCards(s.cattleMarket?.drawStack),
        valuesAt(rf.OBJECTIVE_ID_VALUES, s.objectiveCards?.drawStack),
        (s.kcSupply?.piles ?? []).map((pile) => (pile ?? []).map(compactTile)),
        forGameOver ? null : (s.rngState ?? null),
        valuesAt(rf.OBJECTIVE_ID_VALUES, s.startingObjectiveCards),
    ];
}
export function expandCommonHidden(tuple) {
    return {
        drawStack: expandCards(tuple?.[rf.HIDDEN_COMMON_CATTLE]),
        objectiveDrawStack: (tuple?.[rf.HIDDEN_COMMON_OBJECTIVE] ?? []).map((id) => valueAt(rf.OBJECTIVE_ID_VALUES, id)),
        kcPiles: (tuple?.[rf.HIDDEN_COMMON_KC] ?? []).map((pile) => (pile ?? []).map(expandTile)),
        rngState: tuple?.[rf.HIDDEN_COMMON_RNG] ?? undefined,
        startingObjectiveCards: (tuple?.[rf.HIDDEN_COMMON_STARTING_OBJECTIVES] ?? []).map((id) => valueAt(rf.OBJECTIVE_ID_VALUES, id)),
    };
}
export function compactPlayerHidden(s, playerName, { turn = true, hiddenHistory = null } = {}) {
    const ps = s.playerStates?.[playerName];
    if (!ps) return null;
    const isCurrent = s.currentPlayer === playerName;
    const turnTuple = isCurrent && turn ? [compactActionStack(s.actionStack, false), s.canUndo ? 1 : 0, s.deliveryDisplayOnly ? 1 : 0] : null;
    return [
        rf.HIDDEN_VERSION,
        compactCards(ps.drawStack),
        compactCards(ps.hand),
        compactCards(ps.discardPile),
        compactAutoma(ps.automaState),
        turnTuple,
        hiddenHistory ?? [],
    ];
}
export function expandPlayerHidden(tuple) {
    const turn = tuple?.[rf.HIDDEN_PLAYER_TURN];
    return {
        drawStack: expandCards(tuple?.[rf.HIDDEN_PLAYER_DRAW]),
        hand: expandCards(tuple?.[rf.HIDDEN_PLAYER_HAND]),
        discardPile: expandCards(tuple?.[rf.HIDDEN_PLAYER_DISCARD]),
        automaState: expandAutoma(tuple?.[rf.HIDDEN_PLAYER_AUTOMA]),
        turn: turn
            ? {
                actionStack: expandActionStack(turn[0]),
                canUndo: !!turn[1],
                deliveryDisplayOnly: !!turn[2],
            }
            : null,
        hiddenHistory: tuple?.[rf.HIDDEN_PLAYER_HISTORY] ?? [],
    };
}
export function applyCommonHidden(state, tuple) {
    const hidden = expandCommonHidden(tuple);
    if (state.cattleMarket) state.cattleMarket.drawStack = hidden.drawStack;
    if (state.objectiveCards) state.objectiveCards.drawStack = hidden.objectiveDrawStack;
    if (state.kcSupply) state.kcSupply.piles = hidden.kcPiles;
    state.rngState = hidden.rngState;
    state.startingObjectiveCards = hidden.startingObjectiveCards;
}
/** Merge another seat's visible deck piles without its turn or hidden history. */
export function applyPlayerDeck(state, playerName, tuple) {
    const ps = state.playerStates?.[playerName];
    if (!ps) return;
    const hidden = expandPlayerHidden(tuple);
    if (hidden.drawStack.some(Boolean)) ps.drawStack = hidden.drawStack;
    if (hidden.hand.some(Boolean)) ps.hand = hidden.hand;
    if (hidden.discardPile.some(Boolean)) ps.discardPile = hidden.discardPile;
}
export function applyPlayerHidden(state, playerName, tuple) {
    const ps = state.playerStates?.[playerName];
    if (!ps) return;
    const hidden = expandPlayerHidden(tuple);
    ps.drawStack = hidden.drawStack;
    ps.hand = hidden.hand;
    ps.discardPile = hidden.discardPile;
    ps.automaState = hidden.automaState;
    if (hidden.turn) {
        state.actionStack = hidden.turn.actionStack;
        state.canUndo = hidden.turn.canUndo;
        state.deliveryDisplayOnly = hidden.turn.deliveryDisplayOnly;
        state.turnDataLoaded = true;
    }
    if (hidden.hiddenHistory?.length) {
        state.hiddenHistory = state.hiddenHistory ?? {};
        state.hiddenHistory[playerName] = hidden.hiddenHistory;
    }
}
