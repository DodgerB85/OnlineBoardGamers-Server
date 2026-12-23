let cachedOptions = null
let pendingOptions = null

export function cachedBugReportOptions() {
	return cachedOptions
}

export function loadBugReportOptions() {
	if (cachedOptions) return Promise.resolve(cachedOptions)
	if (!pendingOptions) {
		pendingOptions = fetch("/bugReports/options/")
			.then(async (response) => {
				if (!response.ok) throw new Error(`HTTP ${response.status}`)
				cachedOptions = await response.json()
				return cachedOptions
			})
			.finally(() => {
				pendingOptions = null
			})
	}
	return pendingOptions
}

// Preload while the game page is idle so opening the panel animates the full form at once.
if (typeof window !== "undefined" && window.initData?.name) {
	loadBugReportOptions().catch(() => {})
}
