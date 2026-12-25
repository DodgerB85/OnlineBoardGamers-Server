export function armyAttackKey(location, empire, context) {
	return location === context?.location && empire === context.defender ? "attack:army" : null;
}
