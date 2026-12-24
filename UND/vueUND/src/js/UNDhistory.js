/** Compact history rows: [event, seatIndex, secondsSincePreviousEntry, params?]. */
export function secondsSincePrevious(history, gameCreationTimestamp, nowSeconds = Math.floor(Date.now() / 1000)) {
	let time = Math.round(nowSeconds - gameCreationTimestamp)
	for (const row of history) time -= row[2] ?? 0
	return Math.max(0, time)
}

export function appendHistory(history, event, seat, gameCreationTimestamp, params = null, nowSeconds = undefined) {
	const time = secondsSincePrevious(history, gameCreationTimestamp, nowSeconds)
	const row = params == null ? [event, seat ?? -1, time] : [event, seat ?? -1, time, params]
	history.push(row)
	return history.length - 1
}

export function isServerEvent(event) {
	return [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].includes(event) && ![2, 3, 4, 5, 6].includes(event)
}

export function buildServerHistoryRow(event, seat, gameCreationTimestamp, params = null, nowSeconds = undefined) {
	const row = [event, seat, secondsSincePrevious([], gameCreationTimestamp, nowSeconds)]
	if (params != null) row[3] = params
	return row
}
