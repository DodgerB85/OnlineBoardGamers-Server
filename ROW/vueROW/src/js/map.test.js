import { describe, expect, it } from "vitest";
import { ActionType, CattleType, Game, JavaRandom, Unlockable, defaultOptions } from "./ROWindex";
import { neutralBuildingAction, playerBuildingAction } from "./ROWdata";
import { activeBuildingActions, armedTrailMove, buildingActionRegions, buildingBonusActions, buildingInteraction, canAffordAction, canPlaceBuilding, cardActionsFor, cattlePrice, certificateGainBlocked, cheapestMovePerDestination, focusedActions, routeStepFees, singleAuxiliaryOnly, trailMoveTargets, trailRoute, unfocusedBuildingActions } from "./ROWmap";

function players(n) {
    const colors = ["RED", "BLUE", "YELLOW", "GREEN"];
    return Array.from({ length: n }, (_, i) => ({ name: `Player ${i + 1}`, color: colors[i], type: "HUMAN" }));
}
function setup() {
    const game = Game.start(players(2), defaultOptions(), new JavaRandom(0));
    const ps = game.currentPlayerState();
    ps.buildings = ["1a", "4a", "9a"];
    return { game, ps, empty: { kind: "BUILDING", building: null } };
}
describe("cattlePrice (market card price tags)", () => {
    const purple = { type: CattleType.TEXAS_LONGHORN, points: 5, value: 5 };

    it("shows a dash when no single option fits the remaining cowboys", () => {
        expect(cattlePrice(purple, 1, 99)).toEqual({ text: "—", affordable: false });
    });

    it("shows the cheapest cowboy-compatible price in red when unaffordable", () => {
        expect(cattlePrice(purple, 2, 11)).toEqual({ text: "$12", affordable: false });
        expect(cattlePrice(purple, 4, 5)).toEqual({ text: "$6", affordable: false });
    });

    it("shows the cheapest cowboy-compatible price when affordable", () => {
        expect(cattlePrice(purple, 2, 12)).toEqual({ text: "$12", affordable: true });
        expect(cattlePrice(purple, 4, 6)).toEqual({ text: "$6", affordable: true });
    });

    it("returns null for a card with no single purchase option", () => {
        expect(cattlePrice({ type: CattleType.JERSEY, points: 0, value: 1 }, 6, 99)).toBeNull();
    });
});

describe("canPlaceBuilding (view preview of Game.placeBuilding)", () => {
    it("allows a building whose craftsmen and dollars are available", () => {
        const { game, ps, empty } = setup();
        // "1a" needs 1 craftsman and 2$ per craftsman; start has 1 craftsman and 6$.
        expect(canPlaceBuilding(game, ps.player, empty, "1a", ActionType.PLACE_BUILDING)).toBe(true);
    });
    it("rejects a building needing more craftsmen than the player has", () => {
        const { game, ps, empty } = setup();
        expect(canPlaceBuilding(game, ps.player, empty, "9a", ActionType.PLACE_BUILDING)).toBe(false);
    });
    it("charges 2$ per craftsman, 1$ cheap, 0$ free", () => {
        const { game, ps, empty } = setup();
        ps.balance = 1;
        expect(canPlaceBuilding(game, ps.player, empty, "1a", ActionType.PLACE_BUILDING)).toBe(false);
        expect(canPlaceBuilding(game, ps.player, empty, "1a", ActionType.PLACE_CHEAP_BUILDING)).toBe(true);
        expect(canPlaceBuilding(game, ps.player, empty, "1a", ActionType.PLACE_BUILDING_FOR_FREE)).toBe(true);
    });
    it("only replaces an own building with one of strictly more craftsmen", () => {
        const { game, ps } = setup();
        const occupied = (player, name = "1a") => ({ kind: "BUILDING", building: { name, player } });
        expect(canPlaceBuilding(game, ps.player, occupied(ps.player), "4a", ActionType.PLACE_BUILDING)).toBe(true);
        expect(canPlaceBuilding(game, ps.player, occupied(ps.player), "1a", ActionType.PLACE_BUILDING)).toBe(false);
        expect(canPlaceBuilding(game, ps.player, occupied(null, "A"), "1a", ActionType.PLACE_BUILDING)).toBe(false);
        expect(canPlaceBuilding(game, ps.player, occupied("Someone Else"), "4a", ActionType.PLACE_BUILDING)).toBe(false);
    });
});

describe("canAffordAction (view preview of Game.execute's dollars and cards)", () => {
    it("rejects a dollar action the balance cannot pay", () => {
        const { game, ps } = setup();
        ps.balance = 1;
        expect(canAffordAction(game, ActionType.REMOVE_HAZARD_FOR_2_DOLLARS)).toBe(false);
        expect(canAffordAction(game, ActionType.REMOVE_HAZARD_FOR_5_DOLLARS)).toBe(false);
        expect(canAffordAction(game, ActionType.REMOVE_HAZARD)).toBe(false);
        ps.balance = 7;
        expect(canAffordAction(game, ActionType.REMOVE_HAZARD)).toBe(true);
    });
    it("rejects a discard the hand cannot satisfy", () => {
        const { game, ps } = setup();
        ps.hand = [];
        expect(canAffordAction(game, ActionType.DISCARD_1_GUERNSEY)).toBe(false);
        expect(canAffordAction(game, ActionType.DISCARD_1_CATTLE_CARD_TO_GAIN_1_CERTIFICATE)).toBe(false);
        ps.hand.push({ type: CattleType.GUERNSEY, points: 0, value: 2 });
        expect(canAffordAction(game, ActionType.DISCARD_1_GUERNSEY)).toBe(true);
        expect(canAffordAction(game, ActionType.DISCARD_1_JERSEY_TO_GAIN_2_DOLLARS)).toBe(false);
        expect(canAffordAction(game, ActionType.DISCARD_PAIR_TO_GAIN_3_DOLLARS)).toBe(false);
        ps.hand.push({ type: CattleType.GUERNSEY, points: 0, value: 2 });
        expect(canAffordAction(game, ActionType.DISCARD_PAIR_TO_GAIN_3_DOLLARS)).toBe(true);
    });
    it("rejects hiring when the job market cannot offer a worker the balance covers", () => {
        const { game, ps } = setup();
        ps.balance = 4;
        // Row 0 costs 6$, so nothing on the market is affordable until a row is refilled.
        expect(canAffordAction(game, ActionType.HIRE_WORKER)).toBe(false);
    });
});

describe("cardActionsFor (click a hand card for any live action)", () => {
    const jersey = { type: CattleType.JERSEY, points: 0, value: 1 };
    const guernsey = { type: CattleType.GUERNSEY, points: 0, value: 2 };
    const holstein = { type: CattleType.HOLSTEIN, points: 1, value: 3 };
    const objective = { id: "DRAW_SGG", tasks: ["STATION"], points: 3, penalty: 2, action: "DRAW_CARD", drawChoice: true };
    it("matches a typed cattle discard", () => {
        expect(cardActionsFor(jersey, [jersey], [ActionType.DISCARD_1_JERSEY_TO_GAIN_2_DOLLARS])).toEqual([ActionType.DISCARD_1_JERSEY_TO_GAIN_2_DOLLARS]);
        expect(cardActionsFor(holstein, [holstein], [ActionType.DISCARD_1_JERSEY_TO_GAIN_2_DOLLARS])).toEqual([]);
    });
    it("matches objective-card actions", () => {
        expect(cardActionsFor(objective, [objective], [ActionType.PLAY_OBJECTIVE_CARD])).toEqual([ActionType.PLAY_OBJECTIVE_CARD]);
        expect(cardActionsFor(holstein, [holstein], [ActionType.PLAY_OBJECTIVE_CARD])).toEqual([]);
    });
    it("only offers a pair action when two cards of the type are in hand", () => {
        expect(cardActionsFor(jersey, [jersey], [ActionType.DISCARD_PAIR_TO_GAIN_3_DOLLARS])).toEqual([]);
        expect(cardActionsFor(jersey, [jersey, { ...jersey }], [ActionType.DISCARD_PAIR_TO_GAIN_3_DOLLARS])).toEqual([ActionType.DISCARD_PAIR_TO_GAIN_3_DOLLARS]);
    });
    it("matches upgrade Simmental only for a Simmental card", () => {
        const simmental = { type: CattleType.SIMMENTAL, points: 3, value: 2 };
        expect(cardActionsFor(simmental, [simmental], [ActionType.UPGRADE_SIMMENTAL])).toEqual([ActionType.UPGRADE_SIMMENTAL]);
        expect(cardActionsFor(holstein, [holstein], [ActionType.UPGRADE_SIMMENTAL])).toEqual([]);
    });
    it("respects the restricted cattle types", () => {
        expect(cardActionsFor(jersey, [jersey], [ActionType.DISCARD_CATTLE_CARD_TO_GAIN_7_DOLLARS])).toEqual([]);
        expect(cardActionsFor(holstein, [holstein], [ActionType.DISCARD_CATTLE_CARD_TO_GAIN_7_DOLLARS])).toEqual([ActionType.DISCARD_CATTLE_CARD_TO_GAIN_7_DOLLARS]);
        expect(cardActionsFor(jersey, [jersey], [ActionType.DISCARD_CATTLE_CARD_TO_PLACE_BRANCHLET])).toEqual([]);
        expect(cardActionsFor(guernsey, [guernsey], [ActionType.DISCARD_CATTLE_CARD_TO_PLACE_BRANCHLET])).toEqual([ActionType.DISCARD_CATTLE_CARD_TO_PLACE_BRANCHLET]);
    });
    it("returns nothing when the live action does not apply", () => {
        expect(cardActionsFor(jersey, [jersey], [ActionType.MOVE])).toEqual([]);
    });
});

describe("singleAuxiliaryOnly (phase B stop restrictions)", () => {
    it("marks hazards, teepees and another player's private building", () => {
        expect(singleAuxiliaryOnly({ kind: "HAZARD", hazard: { type: "FLOOD" } }, "A")).toBe(true);
        expect(singleAuxiliaryOnly({ kind: "TEEPEE", teepee: "GREEN" }, "A")).toBe(true);
        expect(singleAuxiliaryOnly({ kind: "BUILDING", building: { name: "1a", player: "B" } }, "A")).toBe(true);
    });
    it("leaves neutral and own buildings alone", () => {
        expect(singleAuxiliaryOnly({ kind: "BUILDING", building: { name: "A", player: null } }, "A")).toBe(false);
        expect(singleAuxiliaryOnly({ kind: "BUILDING", building: { name: "1a", player: "A" } }, "A")).toBe(false);
        expect(singleAuxiliaryOnly({ kind: "KANSAS_CITY" }, "A")).toBe(false);
        expect(singleAuxiliaryOnly(null, "A")).toBe(false);
    });
});

describe("trailRoute", () => {
    function bareTrail() {
        const game = Game.start(players(2), defaultOptions(), new JavaRandom(0));
        for (const loc of game.getTrail().locations.values()) {
            loc.building = null;
            loc.hazard = null;
            loc.teepee = null;
        }
        return game.getTrail();
    }
    it("lists the whole walk, counting empty spots that cost no step", () => {
        expect(trailRoute(bareTrail(), "E", ["G"])).toEqual(["E", "E-1", "E-2", "F", "F-1", "G"]);
    });
    it("takes the direct edge when there is one", () => {
        expect(trailRoute(bareTrail(), "E", ["ROCKFALL-1"])).toEqual(["E", "ROCKFALL-1"]);
    });
    it("fills the gap between every pair of steps", () => {
        expect(trailRoute(bareTrail(), "E", ["ROCKFALL-1", "F"])).toEqual(["E", "ROCKFALL-1", "ROCKFALL-2", "ROCKFALL-3", "ROCKFALL-4", "ROCKFALL-RISK-1", "ROCKFALL-RISK-2", "F"]);
    });
    it("returns null where the steps do not join up", () => {
        expect(trailRoute(bareTrail(), "G", ["E"])).toBeNull();
    });
});

describe("routeStepFees", () => {
    function bareGame() {
        const game = Game.start(players(2), defaultOptions("SECOND"), new JavaRandom(0));
        for (const loc of game.getTrail().locations.values()) {
            loc.building = null;
            loc.hazard = null;
            loc.teepee = null;
        }
        return game;
    }

    it("carries the running total onto steps that add no fee", () => {
        const game = bareGame();
        game.getTrail().getLocation("FLOOD-1").hazard = { type: "FLOOD", hand: "GREEN", points: 1 };
        game.getTrail().getLocation("FLOOD-3").hazard = { type: "FLOOD", hand: "GREEN", points: 1 };
        game.currentPlayerState().balance = 5;
        expect(routeStepFees(game, ["FLOOD-1", "FLOOD-2", "FLOOD-3"])).toEqual([
            { fee: 2, cumulative: 2 },
            { fee: 0, cumulative: 2 },
            { fee: 2, cumulative: 4 },
        ]);
    });

    it("caps each fee at the balance left after the previous step", () => {
        const game = bareGame();
        game.getTrail().getLocation("FLOOD-1").hazard = { type: "FLOOD", hand: "GREEN", points: 1 };
        game.getTrail().getLocation("FLOOD-2").hazard = { type: "FLOOD", hand: "GREEN", points: 1 };
        game.currentPlayerState().balance = 1;
        expect(routeStepFees(game, ["FLOOD-1", "FLOOD-2"])).toEqual([
            { fee: 1, cumulative: 1 },
            { fee: 0, cumulative: 1 },
        ]);
    });
});

describe("cheapestMovePerDestination", () => {
    it("prefers a free route over one that pays a hand fee to another player", () => {
        const game = Game.start(players(2), defaultOptions("SECOND"), new JavaRandom(0));
        const trail = game.getTrail();
        trail.movePlayer(game.currentPlayer, "C");
        trail.getLocation("C-1-1").building = { name: "4a", player: game.state.players[1].name };
        const moves = trail.possibleMovesFrom(game.currentPlayer, 10, 5, 2);
        const best = cheapestMovePerDestination(moves).get("E");
        // C-1-1 is a two-step route but its hand fee goes to the other player; D is free.
        expect(best.steps).toEqual(["D", "E"]);
        expect(best.playerFees).toEqual({});
    });
});

describe("armedTrailMove / trailMoveTargets (building moves on the trail)", () => {
    function withBlankTrail() {
        const game = Game.start(players(2), defaultOptions(), new JavaRandom(0));
        for (const loc of game.getTrail().locations.values()) {
            loc.building = null;
            loc.hazard = null;
            loc.teepee = null;
        }
        return game;
    }
    it("reports each building move's range, and leaves plain MOVE to the step limit", () => {
        const game = withBlankTrail();
        expect(game.moveStepLimit(ActionType.MOVE_1_FORWARD)).toBe(1);
        expect(game.moveStepLimit(ActionType.MOVE_5_FORWARD)).toBe(5);
        expect(game.moveStepLimit(ActionType.MOVE_3_FORWARD_WITHOUT_FEES)).toBe(3);
        expect(game.moveStepLimit(ActionType.MOVE)).toBeNull();
    });
    it("only offers a live armed move, never the mandatory MOVE", () => {
        const game = withBlankTrail();
        const live = [ActionType.MOVE_1_FORWARD];
        expect(armedTrailMove(game, live, ActionType.MOVE_1_FORWARD)).toEqual({ type: ActionType.MOVE_1_FORWARD, limit: 1 });
        expect(armedTrailMove(game, live, ActionType.MOVE_2_FORWARD)).toBeNull();
        expect(armedTrailMove(game, live, ActionType.MOVE)).toBeNull();
        expect(armedTrailMove(game, live, ActionType.BUY_CATTLE)).toBeNull();
        expect(armedTrailMove(game, live, null)).toBeNull();
    });
it("reaches only one step ahead for MOVE_1_FORWARD", () => {
        const game = withBlankTrail();
        const trail = game.getTrail();
        // Occupied, so it costs a step: F -> F-1/F-2 -> G -> G-1/G-2 -> KANSAS_CITY.
        trail.getLocation("G").building = { name: "1a", player: null };
        trail.movePlayer(game.currentPlayer, "F");
        // F-1 and F-2 are separate empty routes to the same occupied spot.
        const steps = trailMoveTargets(game, ActionType.MOVE_1_FORWARD).map((m) => m.steps);
        expect(steps.length).toBeGreaterThan(0);
        expect(steps.every((s) => s.length === 1 && s[0] === "G")).toBe(true);
    });
    it("reaches further for MOVE_3_FORWARD", () => {
        const game = withBlankTrail();
        const trail = game.getTrail();
        trail.getLocation("G").building = { name: "1a", player: null };
        trail.movePlayer(game.currentPlayer, "F");
        const steps = trailMoveTargets(game, ActionType.MOVE_3_FORWARD).map((m) => m.steps);
        expect(steps).toContainEqual(["G"]);
        expect(steps).toContainEqual(["G", "KANSAS_CITY"]);
    });
});

describe("printed building action regions", () => {
    function regions(name, edition = "FIRST", options) {
        const game = Game.start(players(2), defaultOptions(edition), new JavaRandom(0));
        const local = /^[A-G]$/.test(name) ? neutralBuildingAction(name, 3) : playerBuildingAction(name, edition, 3);
        const layoutActions = [...local.getPossibleActions()];
        return buildingActionRegions(name, { x: 0, y: 0, w: 376, h: 376 }, { mode: "activate", layoutActions, options: options ?? layoutActions }, game);
    }
    it("blocks pure certificate gains only while the next certificate space is covered", () => {
        const { game, ps } = setup();
        ps.tempCertificates = ps.getTempCertificateLimit();
        expect(certificateGainBlocked(game, ActionType.GAIN_1_CERTIFICATE)).toBe(true);
        expect(certificateGainBlocked(game, ActionType.GAIN_2_CERTIFICATES)).toBe(true);
        expect(certificateGainBlocked(game, ActionType.DISCARD_1_JERSEY_TO_GAIN_1_CERTIFICATE)).toBe(true);
        // Actions that still pay dollars are not pure certificate gains.
        expect(certificateGainBlocked(game, ActionType.GAIN_1_CERTIFICATE_AND_1_DOLLAR_PER_BELL)).toBe(false);
        expect(certificateGainBlocked(game, ActionType.MOVE_ENGINE_FORWARD)).toBe(false);
        ps.unlocked[Unlockable.CERT_LIMIT_4] = 1;
        expect(certificateGainBlocked(game, ActionType.GAIN_1_CERTIFICATE)).toBe(false);
    });
    it("marks the neutral building C certificate panel blocked only when the track is full", () => {
        const game = Game.start(players(2), defaultOptions(), new JavaRandom(0));
        const ps = game.currentPlayerState();
        const local = neutralBuildingAction("C", 3);
        const layoutActions = [...local.getPossibleActions()];
        const regionsForC = () => buildingActionRegions("C", { x: 0, y: 0, w: 376, h: 376 }, { mode: "activate", layoutActions, options: layoutActions }, game);
        expect(regionsForC().find((region) => region.actions.includes(ActionType.GAIN_1_CERTIFICATE)).blocked).toBe(false);
        ps.tempCertificates = ps.getTempCertificateLimit();
        const blocked = regionsForC();
        expect(blocked.find((region) => region.actions.includes(ActionType.GAIN_1_CERTIFICATE)).blocked).toBe(true);
        expect(blocked.find((region) => region.actions.includes(ActionType.TAKE_OBJECTIVE_CARD)).blocked).toBe(false);
        expect(blocked.find((region) => region.actions.includes(ActionType.MOVE_ENGINE_FORWARD)).blocked).toBe(false);
    });
    it("follows unequal columns and shallow diagonals", () => {
        expect(regions("B")[0].points).toBe("32,176 155,176 155,344 32,344");
        expect(regions("D")[0].points).toBe("32,176 214,176 214,222 32,303");
        expect(regions("8a")[0].points).toBe("32,176 192,176 192,221 32,316");
    });
    it("keeps a section in place when another action is unavailable", () => {
        expect(regions("D", "FIRST", [ActionType.PAY_2_DOLLARS_TO_MOVE_ENGINE_2_FORWARD])[0].points)
            .toBe("32,303 214,222 214,344 32,344");
    });
    it("uses edition-specific private tile dividers and printed action order", () => {
        expect(regions("11a", "SECOND")).toHaveLength(2);
        expect(regions("5a")[0].points).toContain("205,176");
        expect(regions("5a", "SECOND")[0].points).toContain("183,176");
        expect(regions("2b", "SECOND")[0].actions).toEqual([ActionType.DISCARD_1_DUTCH_BELT_TO_MOVE_ENGINE_2_FORWARD]);
    });
    it("uses three printed panels for the 2e RTTN 13a", () => {
        const r = regions("13a", "SECOND");
        expect(r).toHaveLength(3);
        expect(r.map((x) => x.actions[0])).toEqual([ActionType.SINGLE_AUXILIARY_ACTION, ActionType.GAIN_1_CERTIFICATE, ActionType.PLACE_BRANCHLET]);
    });
    it("keeps a multi-action building unfocused until a region is picked", () => {
        const game = Game.start(players(2), defaultOptions(), new JavaRandom(0));
        const trail = game.getTrail();
        trail.getLocation("A").building = { name: "G", player: null };
        trail.movePlayer(game.currentPlayer, "A");
        const live = [...game.activateLocation(trail.getLocation("A")).getPossibleActions()];
        expect(live).toEqual(expect.arrayContaining([ActionType.MOVE_ENGINE_FORWARD, ActionType.SINGLE_OR_DOUBLE_AUXILIARY_ACTION]));
        expect(unfocusedBuildingActions(game, live, null).sort()).toEqual([...live].sort());
        expect(unfocusedBuildingActions(game, live, { location: "A", action: ActionType.MOVE_ENGINE_FORWARD })).toEqual([ActionType.SINGLE_OR_DOUBLE_AUXILIARY_ACTION]);
        expect(unfocusedBuildingActions(game, live, { location: "B", action: ActionType.MOVE_ENGINE_FORWARD })).toEqual(unfocusedBuildingActions(game, live, null));
    });
    it("keeps the cattle market actions focused so the market below the board stays usable", () => {
        const game = Game.start(players(2), defaultOptions(), new JavaRandom(0));
        const trail = game.getTrail();
        trail.getLocation("A").building = { name: "E", player: null };
        trail.movePlayer(game.currentPlayer, "A");
        const live = [...game.activateLocation(trail.getLocation("A")).getPossibleActions()];
        expect(live).toEqual(expect.arrayContaining([ActionType.BUY_CATTLE, ActionType.DRAW_2_CATTLE_CARDS]));
        const waiting = unfocusedBuildingActions(game, live, null);
        expect(waiting).not.toContain(ActionType.BUY_CATTLE);
        expect(waiting).not.toContain(ActionType.DRAW_2_CATTLE_CARDS);
        expect(focusedActions(game, live, null)).toEqual(expect.arrayContaining([ActionType.BUY_CATTLE, ActionType.DRAW_2_CATTLE_CARDS]));
    });
    it("gates a single-action building until its region is picked", () => {
        const game = Game.start(players(2), defaultOptions(), new JavaRandom(0));
        const trail = game.getTrail();
        trail.getLocation("A").building = { name: "7b", player: game.currentPlayer };
        trail.movePlayer(game.currentPlayer, "A");
        const move = ActionType.MOVE_ENGINE_FORWARD_UP_TO_NUMBER_OF_BUILDINGS_IN_WOODS;
        const live = [...game.activateLocation(trail.getLocation("A")).getPossibleActions()];
        expect(live).toContain(move);
        expect(unfocusedBuildingActions(game, live, null)).toContain(move);
        expect(unfocusedBuildingActions(game, live, { location: "A", action: move })).not.toContain(move);
    });
    it("focuses the edition's location bonus separately without changing printed building regions", () => {
        for (const edition of ["FIRST", "SECOND"]) {
            const game = Game.start(players(2), defaultOptions(edition), new JavaRandom(0));
            const location = game.getTrail().getLocation("FLOOD-RISK-1");
            location.building = { name: "G", player: null };
            game.getTrail().movePlayer(game.currentPlayer, location.name);
            const live = [...game.activateLocation(location).getPossibleActions()];
            const inter = buildingInteraction(location.name, game, live);
            const native = [...neutralBuildingAction("G", game.currentPlayerState().getNumberOfCowboys()).getPossibleActions()];
            const bonus = edition === "FIRST" ? ActionType.DISCARD_1_JERSEY_TO_GAIN_1_CERTIFICATE_AND_2_DOLLARS : ActionType.DISCARD_1_CATTLE_CARD_TO_GAIN_1_CERTIFICATE;
            expect(inter.layoutActions).toEqual(native);
            expect(inter.options).toContain(bonus);
            expect(buildingBonusActions(location.name, game, live)).toEqual([bonus]);
            const rect = { x: 0, y: 0, w: 376, h: 376 };
            expect(buildingActionRegions("G", rect, inter, game)).toEqual(buildingActionRegions("G", rect, { ...inter, options: native }, game));
            expect(activeBuildingActions(game, live).has(bonus)).toBe(true);
            expect(focusedActions(game, live, null)).not.toContain(bonus);
            const focused = focusedActions(game, live, { location: location.name, action: bonus });
            expect(focused).toContain(bonus);
            for (const action of native) expect(focused).not.toContain(action);
            expect(buildingBonusActions(location.name, game, live.filter((action) => action !== bonus))).toEqual([]);
            const onlyBonus = buildingInteraction(location.name, game, [bonus]);
            expect(onlyBonus.options).toEqual([bonus]);
            expect(buildingActionRegions("G", rect, onlyBonus, game)).toEqual([]);
        }
    });
    it("does not offer a location bonus while choosing an adjacent building to copy", () => {
        const { game } = setup();
        const trail = game.getTrail();
        const location = trail.getLocation("FLOOD-RISK-1");
        location.building = { name: "G", player: null };
        trail.movePlayer(game.currentPlayer, "FLOOD-4");
        const live = [ActionType.USE_ADJACENT_BUILDING, location.riskAction];
        expect(buildingInteraction(location.name, game, live).mode).toBe("adjacent");
        expect(buildingBonusActions(location.name, game, live)).toEqual([]);
    });
    it("gives every printed action a clickable region in both editions", () => {
        const privateNames = [];
        for (let n = 1; n <= 13; n++) for (const side of ["a", "b"]) privateNames.push(`${n}${side}`);
        const names = ["A", "B", "C", "D", "E", "F", "G", ...privateNames];
        for (const edition of ["FIRST", "SECOND"]) {
            const game = Game.start(players(2), defaultOptions(edition), new JavaRandom(0));
            for (const name of names) {
                const local = /^[A-G]$/.test(name) ? neutralBuildingAction(name, 3) : playerBuildingAction(name, edition, 3);
                const actions = [...local.getPossibleActions()];
                const inter = { mode: "activate", options: actions, layoutActions: actions };
                const regions = buildingActionRegions(name, { x: 0, y: 0, w: 376, h: 376 }, inter, game);
                const covered = new Set(regions.flatMap((r) => r.actions));
                for (const action of actions) expect(covered.has(action), `${edition} ${name} missing ${action}`).toBe(true);
            }
        }
    });
    it("provides valid polygons for all private tiles in both editions", () => {
        for (const edition of ["FIRST", "SECOND"]) {
            for (let number = 1; number <= 13; number++) {
                for (const side of ["a", "b"]) {
                    for (const region of regions(`${number}${side}`, edition)) {
                        expect(region.points).not.toMatch(/NaN|undefined/);
                        expect(region.actions.length).toBeGreaterThan(0);
                    }
                }
            }
        }
    });
});
