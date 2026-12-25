import { computed, onBeforeUnmount, shallowRef } from "vue"

/**
 * Card/tile zoom, shared by CardView and the player-board building supply:
 * `zoom` grows the hovered element to `scale` times its size, centred on it and
 * kept inside the window. A tap or click pins it for touch (where no mouseleave
 * follows); moving the mouse off the element always closes it.
 *
 * The state is shared by every caller: the enlarged copy is one layer over the
 * page, so `zoom` only reports the enlargement this caller opened (an owner
 * token) and a card that merely mounts next to a pinned zoom renders nothing.
 */
const shared = shallowRef(null) // { owner, subject, left, top, width, height, pinned }

export function useZoomPreview(scale = 2, delay = 200) {
	const owner = Symbol("zoom")
	const zoom = computed(() => (shared.value?.owner === owner ? shared.value : null))
	let timer = null

	const isMine = () => shared.value?.owner === owner

	function zoomIn(element, subject, pinned) {
		const rect = element.getBoundingClientRect()
		const width = rect.width * scale, height = rect.height * scale
		shared.value = {
			owner,
			subject,
			pinned,
			width,
			height,
			left: Math.max(8, Math.min(window.innerWidth - width - 8, rect.left + rect.width / 2 - width / 2)),
			top: Math.max(8, Math.min(window.innerHeight - height - 8, rect.top + rect.height / 2 - height / 2)),
		}
	}

	/** Hovering shows the zoom after `delay`; a pinned zoom stays where it is. */
	function enterZoom(event, subject) {
		if (shared.value?.pinned) return
		clearTimeout(timer)
		const element = event.currentTarget
		timer = setTimeout(() => zoomIn(element, subject, false), delay)
	}
	/** Leaving always closes this caller's zoom, pinned or not, so it can never stick. */
	function leaveZoom() {
		clearTimeout(timer)
		if (isMine()) closeZoom()
	}
	/** A tap or click pins the zoom; pinning the same subject again closes it. */
	function pinZoom(event, subject) {
		clearTimeout(timer)
		if (isMine() && zoom.value.pinned && zoom.value.subject === subject) closeZoom()
		else zoomIn(event.currentTarget, subject, true)
	}
	function closeZoom() {
		clearTimeout(timer)
		if (isMine()) shared.value = null
	}
	onBeforeUnmount(closeZoom)
	return { zoom, enterZoom, leaveZoom, pinZoom, closeZoom }
}
