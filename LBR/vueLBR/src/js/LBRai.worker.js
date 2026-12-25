let policy;

self.onmessage = async ({ data }) => {
	try {
		if (data.module) {
			const { default: init, LbrPolicy } = await import(data.glue);
			await init({ module_or_path: data.module });
			policy = new LbrPolicy(data.weights);
			self.postMessage({ result: null });
			return;
		}

		const { request, seed, deal, alpha } = data;
		const result = policy.search_deal(request, seed, BigInt(deal.seed), deal.sims, alpha);
		self.postMessage({ result });
	} catch (error) {
		self.postMessage({ error: String(error) });
	}
};
