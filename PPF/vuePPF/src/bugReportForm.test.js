import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { compileScript, parse } from "@vue/compiler-sfc";
import { effectScope, reactive } from "vue";

const componentURL = new URL("../../../Lobby/static/Lobby/common/BugReportForm.vue", import.meta.url);
const { descriptor } = parse(readFileSync(componentURL, "utf8"));
let script = compileScript(descriptor, { id: "bug-report-form-test" }).content;
for (const [source, target] of [
	["vue", import.meta.resolve("vue")],
	["./bugReportOptions.js", new URL("../../../Lobby/static/Lobby/common/bugReportOptions.js", import.meta.url).href],
]) script = script.replaceAll(JSON.stringify(source), JSON.stringify(target));
const { default: BugReportForm } = await import("data:text/javascript;base64," + Buffer.from(script).toString("base64"));

test("bug report form limits screenshots by count, type and size", () => {
	const scope = effectScope();
	try {
		const state = scope.run(() => BugReportForm.setup(reactive({ gameCode: "FCM", gameId: 1, getGameData: () => "{}" }), { expose() {}, emit() {} }));
		state.labels.value = { imageTooMany: "Too many.", imageBadType: "Bad type.", imageTooLarge: "Too large." };
		const png = () => new File(["x"], "a.png", { type: "image/png" });
		state.addImages([new File(["x"], "a.gif", { type: "image/gif" })]);
		assert.equal(state.error.value, "Bad type.");
		state.addImages([png(), png(), png()]);
		assert.equal(state.error.value, "");
		state.addImages([png()]);
		assert.equal(state.images.value.length, 3);
		assert.equal(state.error.value, "Too many.");
		state.removeImage(0);
		assert.equal(state.images.value.length, 2);
		const huge = png();
		Object.defineProperty(huge, "size", { value: 5 * 1024 * 1024 + 1 });
		state.addImages([huge]);
		assert.equal(state.images.value.length, 2);
		assert.equal(state.error.value, "Too large.");
	} finally {
		scope.stop();
	}
});

test("bug report only requires a description and posts to Discord by default", async () => {
	const props = reactive({ gameCode: "FCM", gameId: 1, getGameData: () => "{}" });
	const scope = effectScope();
	const originalDocument = globalThis.document;
	const originalFetch = globalThis.fetch;
	try {
		const state = scope.run(() => BugReportForm.setup(props, { expose() {}, emit() {} }));
		state.labels.value = { descriptionRequired: "Enter a public description.", error: "Failed." };
		assert.equal(state.postToDiscord.value, true);
		await state.submit();
		assert.equal(state.error.value, "Enter a public description.");
		state.description.value = "The turn button is stuck";
		state.postToDiscord.value = false;
		let sentBody;
		globalThis.document = { cookie: "" };
		globalThis.fetch = async (url, options) => {
			sentBody = options.body;
			return { ok: true, json: async () => ({ bugEntrySuccess: true, reportReference: "x", imagesSkipped: false }) };
		};
		await state.submit();
		assert.equal(state.receipt.value, "x");
		const fields = Object.fromEntries([...sentBody.entries()]);
		assert.equal(fields.postToDiscord, "false");
		assert.equal("publicConsent" in fields, false);
		assert.equal("mentionReporter" in fields, false);
	} finally {
		globalThis.document = originalDocument;
		globalThis.fetch = originalFetch;
		scope.stop();
	}
});
