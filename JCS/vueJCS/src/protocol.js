export const t = (message) => globalThis.gettext?.(message) ?? message;

export function makeMove(gameID, latestUpdate, rulesVersion, actions, actionID) {
	return { action: "move", gameID, latestUpdate, rulesVersion, actionID, actions };
}

export function replayURL(base, step, seat) {
	const url = base.replace(/0\/$/, (step + 1) + "/");
	return seat == null ? url : url + "?seat=" + seat;
}

export function chatTimes(rows, created) {
	let current = created > 1e12 ? created / 1000 : created;
	const messages = rows.filter(Array.isArray).map(([name, time, text]) => [name, Number(time) || 0, text]);
	for (let i = messages.length - 1; i >= 0; i--) {
		const stamp = messages[i][1];
		current = stamp > 1e9 ? (stamp > 1e12 ? stamp / 1000 : stamp) : current + stamp;
		messages[i][1] = current;
	}
	return messages;
}

export function readChat(data, created) {
	if (!data) return [];
	const bytes = Uint8Array.from(atob(data), (character) => character.charCodeAt(0));
	return chatTimes(JSON.parse(new TextDecoder().decode(window.pako.ungzip(bytes))), created);
}

export async function sendJSON(url, body, method = "POST") {
	const response = await fetch(url, {
		method,
		headers: {
			"Content-Type": "application/json",
			"X-CSRFToken": document.querySelector("[name=csrfmiddlewaretoken]")?.value ?? "",
		},
		body: JSON.stringify(body),
	});
	// An error page (HTML) or a lost connection to the app is not JSON.
	const data = await response.json().catch(() => null);
	if (response.status >= 500 || (response.ok && !data)) throw new Error(t("The server could not complete the request."));
	if (!data) throw new Error(t("The server rejected the request."));
	if (!response.ok && !data.error && !data.errorMessage) {
		throw new Error(t("The server rejected the request."));
	}
	return data;
}
