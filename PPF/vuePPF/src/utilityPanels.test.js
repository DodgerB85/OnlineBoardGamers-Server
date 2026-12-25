import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { compileScript, parse } from "@vue/compiler-sfc";
import { effectScope, nextTick, reactive } from "vue";

const componentURL = new URL("./components/UtilityPanels.vue", import.meta.url);
const { descriptor } = parse(readFileSync(componentURL, "utf8"));
let script = compileScript(descriptor, { id: "utility-panels-test" }).content;
for (const [source, target] of [
	["vue", import.meta.resolve("vue")],
	["../../../../Lobby/static/Lobby/common/BugReportForm.vue", "data:text/javascript,export default {}"],
	["../labels.js", new URL("./labels.js", import.meta.url).href],
	["../art.js", "data:text/javascript,export const cardArt = () => \"\"; export const icons = {}; export const backURL = \"\";"],
	["../protocol.js", new URL("./protocol.js", import.meta.url).href],
	["@common/statusBannerLabels.js", new URL("../../../Lobby/static/Lobby/common/statusBannerLabels.js", import.meta.url).href],
]) script = script.replaceAll(JSON.stringify(source), JSON.stringify(target));
const { default: UtilityPanels } = await import("data:text/javascript;base64," + Buffer.from(script).toString("base64"));

test("utility panels focus their controls and return to the opener when closed", async () => {
	const originalDocument = globalThis.document;
	const menuButton = { focus() { globalThis.document.activeElement = menuButton; } };
	const closeButton = { focus() { globalThis.document.activeElement = closeButton; } };
	globalThis.document = { activeElement: menuButton };
	const props = reactive({ panel: "", notes: "private", events: [], locale: "en" });
	const scope = effectScope();
	try {
		const state = scope.run(() => UtilityPanels.setup(props, { expose() {}, emit() {} }));
		state.utility.value = { contains: (element) => element === closeButton, querySelector: () => closeButton };
		props.panel = "notes";
		await nextTick();
		await nextTick();
		assert.equal(globalThis.document.activeElement, closeButton);
		assert.equal(state.notesDraft.value, "private");

		props.panel = "history";
		await nextTick();
		await nextTick();
		props.panel = "";
		await nextTick();
		assert.equal(globalThis.document.activeElement, menuButton);
	} finally {
		scope.stop();
		if (originalDocument === undefined) delete globalThis.document;
		else globalThis.document = originalDocument;
	}
});
