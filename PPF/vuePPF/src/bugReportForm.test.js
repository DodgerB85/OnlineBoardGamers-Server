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
		state.labels.value = { imageError: "Bad image." };
		const png = () => new File(["x"], "a.png", { type: "image/png" });
		state.addImages([new File(["x"], "a.gif", { type: "image/gif" })]);
		assert.equal(state.error.value, "Bad image.");
		state.addImages([png(), png(), png()]);
		assert.equal(state.error.value, "");
		state.addImages([png()]);
		assert.equal(state.images.value.length, 3);
		assert.equal(state.error.value, "Bad image.");
		state.removeImage(0);
		assert.equal(state.images.value.length, 2);
	} finally {
		scope.stop();
	}
});

test("bug report submit explains why it is unavailable", async () => {
	const props = reactive({ gameCode: "FCM", gameId: 1, getGameData: () => "{}" });
	const scope = effectScope();
	try {
		const state = scope.run(() => BugReportForm.setup(props, { expose() {}, emit() {} }));
		state.labels.value = { descriptionRequired: "Enter a public description.", consentRequired: "Tick consent." };
		await state.submit();
		assert.equal(state.error.value, "Enter a public description.");
		state.description.value = "The turn button is stuck";
		await state.submit();
		assert.equal(state.error.value, "Tick consent.");
		assert.equal(state.isSending.value, false);
	} finally {
		scope.stop();
	}
});
