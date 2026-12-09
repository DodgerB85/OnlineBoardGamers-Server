import test from "node:test";
import assert from "node:assert/strict";

import { createPinia, setActivePinia } from "pinia";

import { gzipSync } from "node:zlib";

import { AI_POLL_INTERVAL_MS, POLL_INTERVAL_MS, absoluteChatTimes, decompressChat, nextChatDelta, pollIntervalMs } from "./LBR_IO.js";
import { usePersonalStore } from "../stores/LBRpersonal.js";

test("polling is faster only while an AI seat is to act", () => {
	assert.equal(pollIntervalMs({ activeSeat: 1, pending: null }, [1]), AI_POLL_INTERVAL_MS);
	assert.equal(pollIntervalMs({ activeSeat: 0, pending: null }, [1]), POLL_INTERVAL_MS, "a human seat keeps the slow poll");
	assert.equal(pollIntervalMs({ activeSeat: 1, pending: { seat: 0 } }, [1]), POLL_INTERVAL_MS, "the pending decision wins");
	assert.equal(pollIntervalMs({ activeSeat: 1, gameOver: true }, [1]), POLL_INTERVAL_MS, "a finished game never speeds up");
	assert.equal(pollIntervalMs(null, [1]), POLL_INTERVAL_MS, "no position yet");
});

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
