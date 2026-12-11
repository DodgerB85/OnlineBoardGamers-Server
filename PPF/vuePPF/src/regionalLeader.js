import { empires } from "./labels.js";

// Follow the local-unit ranking in the engine's most_units. Keep empty regions neutral.
export function regionalLeader(location, players) {
	const compare = (a, b) => b.units - a.units || b.stars - a.stars || b.rupees - a.rupees;
	const ranked = players.map((player, seat) => ({
		seat,
		units: location.tribes[seat] + (location.armies[empires.indexOf(player.loyalty)] ?? 0),
		stars: player.militaryStars,
		rupees: player.rupees,
	})).sort(compare);
	const [first, second] = ranked;
	return first?.units > 0 && location.tribes[first.seat] > 0 && (!second || compare(first, second) < 0) ? first.seat : null;
}
