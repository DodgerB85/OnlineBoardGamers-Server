import workerSource from "./ai.worker.js?raw"

const WORKER_TIMEOUT_MS = 30000

function createWorker() {
	const url = URL.createObjectURL(new Blob([workerSource], { type: "text/javascript" }))
	let worker
	try {
		worker = new Worker(url, { type: "module" })
	} catch (error) {
		URL.revokeObjectURL(url)
		throw error
	}
	let pending = null

	function finish(error, result) {
		if (!pending) return
		const { timer, resolve, reject } = pending
		pending = null
		clearTimeout(timer)
		if (error) reject(new Error(error))
		else resolve(result)
	}

	worker.onmessage = ({ data }) => finish(data.error, data.result)
	worker.onerror = (event) => finish(event.message || "TGT AI worker failed")

	return {
		send(data) {
			return new Promise((resolve, reject) => {
				const timer = setTimeout(() => finish("TGT AI worker timed out"), WORKER_TIMEOUT_MS)
				pending = { timer, resolve, reject }
				worker.postMessage(data)
			})
		},
		close() {
			finish("TGT AI worker stopped")
			worker.terminate()
			URL.revokeObjectURL(url)
		},
	}
}

export function createAiPolicy({ glue, wasm, sims, weights, alpha, timeMs }) {
	const bindingsUrl = new URL(glue, document.baseURI).href
	const wasmUrl = new URL(wasm, document.baseURI).href
	const weightsUrl = weights ? new URL(weights, document.baseURI).href : null
	const policyAlpha = Number.isFinite(Number(alpha)) ? Number(alpha) : 1.0
	const totalSims = Math.max(1, Number(sims) || 1)
	const timeBudgetMs = Number.isFinite(Number(timeMs)) && Number(timeMs) > 0 ? Number(timeMs) : null
	let worker = null
	let disposed = false
	let weightBytes

	function reset() {
		worker?.close()
		worker = null
	}

	async function ensure() {
		if (worker) return
		const module = await fetch(wasmUrl).then((response) => {
			if (!response.ok) throw new Error(`TGT policy asset HTTP ${response.status}`)
			return response.arrayBuffer()
		}).then((bytes) => WebAssembly.compile(bytes))
		if (weightsUrl && weightBytes === undefined) {
			weightBytes = await fetch(weightsUrl)
				.then((response) => (response.ok ? response.arrayBuffer() : null))
				.catch(() => null)
		}
		if (disposed) throw new Error("TGT AI policy stopped")
		worker = createWorker()
		await worker.send({ glue: bindingsUrl, module, weights: weightBytes || null })
	}

	async function decide(state, seat) {
		try {
			await ensure()
			if (disposed) throw new Error("TGT AI policy stopped")
			const request = JSON.stringify({
				state,
				seat,
				alpha: policyAlpha,
				...(timeBudgetMs == null ? {} : { timeBudgetMs }),
			})
			const splitSeed = crypto.getRandomValues(new BigUint64Array(1))[0].toString()
			const result = await worker.send({ request, splitSeed, sims: totalSims })
			if (disposed) throw new Error("TGT AI policy stopped")
			const action = JSON.parse(result)
			if (!action || typeof action.type !== "string") throw new Error("TGT policy returned no action")
			return action
		} catch (error) {
			reset()
			throw error
		}
	}

	return {
		decide,
		close() {
			disposed = true
			reset()
		},
	}
}
