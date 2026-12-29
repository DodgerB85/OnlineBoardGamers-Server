export const LIVE_POLL_INTERVAL_MS = 15000
export const LIVE_RETRY_MAX_DELAY_MS = 30000

export function retryDelay(attempt) {
	const n = Math.max(0, Math.min(Number(attempt) || 0, 4))
	return Math.min(LIVE_RETRY_MAX_DELAY_MS, 2000 * 2 ** n)
}

function tabHidden() {
	return typeof document !== "undefined" && document.hidden
}

// A false result defers the refresh until a save, rewind or replay has finished.
export function createResyncQueue(refresh) {
	let running = false
	let queued = false
	let timer = null
	let failures = 0
	return async function resync() {
		queued = true
		if (running) return
		if (timer !== null) clearTimeout(timer)
		timer = null
		running = true
		let retryMs = 1000
		try {
			do {
				queued = false
				if (await refresh() === false) {
					queued = true
					break
				}
				failures = 0
			} while (queued)
		} catch (error) {
			console.error("Live refresh failed:", error)
			queued = true
			retryMs = retryDelay(failures++)
		} finally {
			running = false
			if (queued) timer = setTimeout(resync, retryMs)
		}
	}
}

export function createFallbackPoller(poll, { intervalMs = LIVE_POLL_INTERVAL_MS } = {}) {
	let timer = null
	let running = false
	function run() {
		if (tabHidden() || running) return
		running = true
		Promise.resolve()
			.then(poll)
			.catch(() => {})
			.finally(() => {
				running = false
			})
	}
	return {
		start() {
			if (timer === null) timer = setInterval(run, intervalMs)
		},
		stop() {
			if (timer !== null) clearInterval(timer)
			timer = null
		},
		kick: run,
	}
}

export function bindResyncOnFocus(resync) {
	if (typeof document === "undefined" || typeof window === "undefined") return () => {}
	const onVisible = () => {
		if (!document.hidden && document.visibilityState !== "hidden") resync()
	}
	const onOnline = () => resync()
	document.addEventListener("visibilitychange", onVisible)
	window.addEventListener("focus", onVisible)
	window.addEventListener("online", onOnline)
	return () => {
		document.removeEventListener("visibilitychange", onVisible)
		window.removeEventListener("focus", onVisible)
		window.removeEventListener("online", onOnline)
	}
}
