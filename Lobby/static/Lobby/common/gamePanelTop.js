/**
 * Keep fixed chat/history panels attached to the visible bottom of #top.
 * Exposes --game-panel-top (px): header height at scroll 0, then ramps to 0
 * as the header scrolls off, so pinned panels never leave a gap at the top.
 */
(function () {
	const root = document.documentElement
	let frame = 0
	let last = ""
	let header = null
	const resizeObserver = typeof ResizeObserver === "function" ? new ResizeObserver(schedule) : null
	function update() {
		frame = 0
		const current = document.getElementById("top")
		if (current !== header) {
			if (header && resizeObserver) resizeObserver.unobserve(header)
			header = current
			if (header && resizeObserver) resizeObserver.observe(header)
		}
		if (header) {
			const rect = header.getBoundingClientRect()
			const offset = Math.max(0, Math.min(rect.height, rect.bottom))
			const value = `${Math.round(offset * 100) / 100}px`
			if (value !== last) {
				last = value
				root.style.setProperty("--game-panel-top", value)
			}
		} else if (last) {
			last = ""
			root.style.removeProperty("--game-panel-top")
		}
	}
	function schedule() {
		if (!frame) frame = requestAnimationFrame(update)
	}
	window.addEventListener("scroll", schedule, { passive: true, capture: true })
	window.addEventListener("resize", schedule, { passive: true })
	document.addEventListener("DOMContentLoaded", schedule)
	window.addEventListener("load", schedule)
	if (typeof MutationObserver === "function") {
		// Vue can mount #top after this head script runs.
		new MutationObserver(function () {
			if (document.getElementById("top") !== header) schedule()
		}).observe(document.documentElement, { childList: true, subtree: true })
	}
	schedule()
})()
