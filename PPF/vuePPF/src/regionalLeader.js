import { empires } from "./labels.js";
import { t } from "./protocol.js";

// Follow the local-unit ranking in the engine's most_units. Keep empty regions neutral.
const compare = (a, b) => b.units - a.units || b.stars - a.stars || b.rupees - a.rupees;
function ranking(location, players) {
	return players.map((player, seat) => ({
		seat,
		units: location.tribes[seat] + (location.armies[empires.indexOf(player.loyalty)] ?? 0),
		stars: player.militaryStars,
		rupees: player.rupees,
	})).sort(compare);
}

export function regionalLeader(location, players) {
	const [first, second] = ranking(location, players);
	return first?.units > 0 && location.tribes[first.seat] > 0 && (!second || compare(first, second) < 0) ? first.seat : null;
}

// Why the leader rules although another player has as many units there; "" without a tie.
export function tieReason(location, players) {
	const [first, second] = ranking(location, players);
	if (regionalLeader(location, players) == null || first.units !== second?.units) return "";
	return first.stars > second.stars ? t("tie, more military stars") : t("tie, more rupees");
}
