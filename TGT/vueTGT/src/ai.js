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

export function createAiPolicy({ glue, wasm, sims, weights, alpha }) {
	const bindingsUrl = new URL(glue, document.baseURI).href
	const wasmUrl = new URL(wasm, document.baseURI).href
	const weightsUrl = weights ? new URL(weights, document.baseURI).href : null
	const policyAlpha = Number.isFinite(Number(alpha)) ? Number(alpha) : 1.0
	let workers = []
	let coordinator = null
	let disposed = false
	let weightBytes = null

	function reset() {
		workers.forEach((worker) => worker.close())
		workers = []
		try {
			coordinator?.free()
		} catch {
			// Already freed.
		}
		coordinator = null
	}

	async function ensure() {
		if (coordinator) return
		const [bindings, module] = await Promise.all([
			import(/* @vite-ignore */ bindingsUrl),
			fetch(wasmUrl).then((response) => {
				if (!response.ok) throw new Error(`TGT policy asset HTTP ${response.status}`)
				return response.arrayBuffer()
			}).then((bytes) => WebAssembly.compile(bytes)),
		])
		if (weightsUrl && !weightBytes) {
			weightBytes = await fetch(weightsUrl)
				.then((response) => (response.ok ? response.arrayBuffer() : null))
				.catch(() => null)
		}
		await bindings.default({ module_or_path: module })
		if (disposed) throw new Error("TGT AI policy stopped")
		coordinator = new bindings.TgtPolicy()
		const count = Math.max(1, Math.min(4, Math.max(1, sims || 1), navigator.hardwareConcurrency || 1))
		for (let index = 0; index < count; index++) workers.push(createWorker())
		await Promise.all(workers.map((worker) => worker.send({ glue: bindingsUrl, module, weights: weightBytes || null })))
	}

	async function decide(state, seat) {
		try {
			await ensure()
			if (disposed) throw new Error("TGT AI policy stopped")
			const request = JSON.stringify({ state, seat, alpha: policyAlpha })
			const seed = crypto.getRandomValues(new BigUint64Array(1))[0]
			const plan = JSON.parse(coordinator.plan(request, seed, Math.max(1, sims || 1), workers.length))
			if (!plan.splits) throw new Error("TGT policy returned no search splits")
			const results = new Array(plan.splits.length)
			await Promise.all(workers.map(async (worker, slot) => {
				for (let index = slot; index < plan.splits.length; index += workers.length) {
					const split = plan.splits[index]
					results[index] = await worker.send({
						request,
						splitSeed: split.seed,
						sims: split.sims,
					})
				}
			}))
			if (disposed) throw new Error("TGT AI policy stopped")
			const action = JSON.parse(coordinator.combine(`[${results.join(",")}]`))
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
