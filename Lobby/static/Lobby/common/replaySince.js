export function historyActorIndex(entry) {
	if (!Array.isArray(entry)) return -1
	const actor = entry[1]
	return typeof actor === "number" && Number.isInteger(actor) ? actor : -1
}

export function findLastOwnEntryIndex(history, pov) {
	if (!Array.isArray(history) || !Number.isInteger(pov) || pov < 0) return -1
	for (let index = history.length - 1; index >= 0; index--) {
		if (historyActorIndex(history[index]) === pov) return index
	}
	return -1
}

export function sinceLastTurn(history, pov, playerNames = []) {
	const lastOwnIndex = findLastOwnEntryIndex(history, pov)
	if (lastOwnIndex < 0 || lastOwnIndex >= history.length - 1) {
		return { show: false, count: 0, lastOwnIndex, actors: [] }
	}
	const entries = history.slice(lastOwnIndex + 1)
	const counts = new Map()
	let count = 0
	for (const entry of entries) {
		const actor = historyActorIndex(entry)
		if (actor >= 0) {
			counts.set(actor, (counts.get(actor) || 0) + 1)
			count += 1
		}
	}
	const actors = [...counts.entries()].map(([seat, actorCount]) => ({
		name: playerNames[seat] || `Player ${seat + 1}`,
		count: actorCount,
	}))
	return { show: count > 0, count, lastOwnIndex, actors }
}
