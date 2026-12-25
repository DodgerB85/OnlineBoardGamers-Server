// Runs the trained net's search for an AI seat off the page thread.
// The Wasm engine and the weights load once, on the first request.
let ai;

self.onmessage = async ({ data }) => {
	try {
		if (!ai) {
			const engine = await import(/* @vite-ignore */ data.glue);
			await engine.default({ module_or_path: data.wasm });
			const weights = new Uint8Array(await (await fetch(data.weights)).arrayBuffer());
			ai = new engine.Ai(weights);
		}
		const move = ai.choose(data.config, JSON.stringify(data.log), data.seat, data.sims, BigInt(data.seed), data.aggressive);
		self.postMessage({ move: JSON.parse(move) });
	} catch (failure) {
		self.postMessage({ error: String(failure) });
	}
};
