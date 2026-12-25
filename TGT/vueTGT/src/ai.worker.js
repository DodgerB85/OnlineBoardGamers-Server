let policy

self.onmessage = async ({ data }) => {
	try {
		if (data.glue) {
			const { default: init, TgtPolicy } = await import(data.glue)
			await init({ module_or_path: data.module })
			policy = new TgtPolicy()
			if (data.weights) {
				try {
					policy.load_weights(new Uint8Array(data.weights))
				} catch (error) {
					// Keep the heuristic policy if the model file is incompatible.
					console.warn("TGT AI weights ignored", error)
				}
			}
			self.postMessage({ result: null })
			return
		}
		const result = policy.search_action(data.request, BigInt(data.splitSeed), data.sims)
		self.postMessage({ result })
	} catch (error) {
		self.postMessage({ error: String(error) })
	}
}
