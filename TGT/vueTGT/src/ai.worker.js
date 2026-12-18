let policy

self.onmessage = async ({ data }) => {
	try {
		if (data.glue) {
			const { default: init, TgtPolicy } = await import(data.glue)
			await init({ module_or_path: data.module })
			policy = new TgtPolicy()
			self.postMessage({ result: null })
			return
		}
		const result = policy.search_split(data.request, BigInt(data.splitSeed), data.sims)
		self.postMessage({ result })
	} catch (error) {
		self.postMessage({ error: String(error) })
	}
}
