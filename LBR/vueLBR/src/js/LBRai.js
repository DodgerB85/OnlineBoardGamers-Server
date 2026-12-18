import { applyAiAction, defaultAiAction } from "./LBRaiActions.js";
import workerSource from "./LBRai.worker.js?raw";

const WORKER_TIMEOUT_MS = 30_000;

function createWorker() {
	// Vite can serve the page bundle from a different origin during development.
	const url = URL.createObjectURL(new Blob([workerSource], { type: "text/javascript" }));
	let worker;
	try {
		worker = new Worker(url, { type: "module" });
	} catch (error) {
		URL.revokeObjectURL(url);
		throw error;
	}
	let pending = null;

	function finish(error, result) {
		if (!pending) return;
		const { timer, resolve, reject } = pending;
		pending = null;
		clearTimeout(timer);
		if (error) reject(new Error(error));
		else resolve(result);
	}

	worker.onmessage = ({ data }) => finish(data.error, data.result);
	worker.onerror = (event) => finish(event.message || "LBR AI worker failed");

	return {
		send(data) {
			return new Promise((resolve, reject) => {
				const timer = setTimeout(() => finish("LBR AI worker timed out"), WORKER_TIMEOUT_MS);
				pending = { timer, resolve, reject };
				worker.postMessage(data);
			});
		},
		close() {
			finish("LBR AI worker stopped");
			worker.terminate();
			URL.revokeObjectURL(url);
		},
	};
}

async function fetchFile(url) {
	const response = await fetch(url);
	if (!response.ok) throw new Error(`LBR policy asset HTTP ${response.status}`);
	return response.arrayBuffer();
}

export function createAiPolicy({ glue, wasm, models, sims, alpha, weaker = false, forget = false }) {
	const bindingsUrl = new URL(glue, document.baseURI).href;
	let workers = [];
	let coordinator = null;
	let currentModel = null;
	let disposed = false;

	function reset() {
		workers.forEach((worker) => worker.close());
		workers = [];
		coordinator?.free();
		coordinator = null;
		currentModel = null;
	}

	async function decide(state, seat) {
		const model = Object.prototype.hasOwnProperty.call(models, state.map) ? models[state.map] : models.default;
		try {
			if (model !== currentModel) {
				reset();
				const [bindings, module, weights] = await Promise.all([
					import(/* @vite-ignore */ bindingsUrl),
					fetchFile(wasm).then(WebAssembly.compile),
					fetchFile(model).then((bytes) => new Uint8Array(bytes)),
				]);
				await bindings.default({ module_or_path: module });
				if (disposed) throw new Error("LBR AI policy stopped");
				coordinator = new bindings.LbrPolicy(weights);
				const workerCount = Math.min(4, Math.max(1, sims), navigator.hardwareConcurrency || 1);
				for (let index = 0; index < workerCount; index++) workers.push(createWorker());
				await Promise.all(workers.map((worker) => worker.send({ glue: bindingsUrl, module, weights })));
				currentModel = model;
			}

			const request = JSON.stringify({ state, seat, weaker, forget });
			const seed = crypto.getRandomValues(new BigUint64Array(1))[0];
			const plan = JSON.parse(coordinator.plan(request, seed, sims, alpha));
			let action = plan.action;
			if (plan.deals) {
				const results = new Array(plan.deals.length);
				await Promise.all(workers.map(async (worker, slot) => {
					for (let index = slot; index < plan.deals.length; index += workers.length) {
						results[index] = await worker.send({ request, seed, deal: plan.deals[index], alpha });
					}
				}));
				action = JSON.parse(coordinator.combine(request, seed, `[${results.join(",")}]`, plan.perDealSims));
			}

			const validation = applyAiAction(state, seat, action);
			if (!validation.error) return action;
			console.warn("LBR policy proposed a move that LBRrules rejected", action, validation.error);
			return defaultAiAction(state);
		} catch (error) {
			reset();
			throw error;
		}
	}

	return {
		decide,
		close() {
			disposed = true;
			reset();
		},
	};
}
