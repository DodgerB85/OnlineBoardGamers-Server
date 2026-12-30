import bridge from "../../engine/data/bridge_cards.json" with { type: "json" };
import { policyName } from "./labels.js";
import { t } from "./protocol.js";

const LAWS = bridge.filter((c) => ["law", "dilemma"].includes(c.kind)); // engine law index order
const sentence = (text, start) => text.split("\n").find((line) => line.startsWith(start))?.slice(start.length).trim();

// What the vote on the table leads to: { passed, failed }, from the printed card and the rules every vote follows.
export function lawEffects(vote) {
	if (vote.law == null) return {
		passed: t("Deregulation: players may start firms, half of the Company Debt (rounded down) is cleared, Standing moves to the S space and the Prime Minister gains a law."),
		failed: t("The Prime Minister stays in power and Company shares become worth more at the end (or cost more if the Company fails)."),
	};
	const card = LAWS[vote.law], dilemma = card.kind === "dilemma";
	const policy = vote.policy == null ? "" : " " + t("The policy takes effect: %s.").replace("%s", policyName(vote.policy));
	const text = card.text.replace(/^(Law|Dilemma) before Parliament\. ?/, "");
	const passed = sentence(text, "If passed: ") ?? text.replaceAll("\n", " ");
	const failed = dilemma ? sentence(text, "If failed: ") ?? "" : t("The law is discarded.");
	return {
		passed: t(passed) + policy,
		failed: (failed + " " + (vote.policy == null ? t("The Opposition Leader becomes Prime Minister.")
			: t("The Opposition Leader becomes Prime Minister and moves the policy one space."))).trim(),
	};
}
