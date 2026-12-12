import test from "node:test";
import assert from "node:assert/strict";

import { createPinia, setActivePinia } from "pinia";

import { gzipSync } from "node:zlib";

import { absoluteChatTimes, decompressChat, nextChatDelta } from "./LBR_IO.js";
import { usePersonalStore } from "../stores/LBRpersonal.js";

test("chat stores seconds since the previous message and loads absolute times", () => {
	setActivePinia(createPinia());
	usePersonalStore().gameCreationTimestamp = 1_796_000_000_000; // ms, as Django renders it
	// Newest first: 30 s after creation, then 5 s later.
	const rows = absoluteChatTimes([["b", 5, "second"], ["a", 30, "first"]]);
	assert.deepEqual(rows.map((r) => r[1]), [1_796_000_035, 1_796_000_030]);
	assert.equal(nextChatDelta(rows, 1_796_000_095_000), 60);
	assert.equal(nextChatDelta([], 1_796_000_010_000), 10, "the first message counts from game creation");
	assert.equal(absoluteChatTimes([["old", 1_700_000_000_000, "legacy ms"]])[0][1], 1_700_000_000, "old absolute ms still load");
	// The server's gzip+base64 payload decodes (pako 3 returns bytes, not a string).
	const stored = gzipSync(JSON.stringify([["user1", 60, "hi"]])).toString("base64");
	assert.deepEqual(decompressChat(stored), [["user1", 1_796_000_060, "hi"]]);
});
