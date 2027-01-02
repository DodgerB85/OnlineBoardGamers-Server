<script setup>
import { computed } from "vue";
import { seatColours } from "../labels.js";
import { t } from "../protocol.js";

const props = defineProps({
	init: Object, panel: String, participant: Boolean, finished: Boolean, busy: Boolean,
	actor: Number, order: Array, playerName: Function, phase: String, hasNotes: Boolean,
	connection: String, zoom: Number, seconds: Number, chatNotification: Boolean, replayUrl: String, replaying: Boolean,
	flexiSeconds: Number, kickoutRequired: Number,
});
const emit = defineEmits(["panel", "zoom", "seat"]);
const menuItems = computed(() => [
	["chat", t("Chat"), "chat", !!props.init.name && !props.replaying],
	["bug", t("Bug"), "stop", props.participant],
	["next", t("Next"), "nextGame", !!props.init.nextURL],
	["rules", t("Rules"), "rulebook", true],
	["notes", t("Notes"), "notebook", props.participant],
	["history", t("History"), "scroll", true],
	["replay", t("Replay"), "replay", !!props.replayUrl],
	["rewind", t("Rewind"), "rewind", props.participant && !props.finished],
].filter(([, , , visible]) => visible));
const icon = (name) => `${props.init.iconBase}icon-${name}.svg`;
const timer = computed(() => {
	const seconds = Math.max(0, props.seconds);
	return `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
});
const flexiTimer = computed(() => {
	const seconds = Math.max(0, Math.floor(Number(props.flexiSeconds) || 0));
	return `${String(Math.floor(seconds / 3600)).padStart(2, "0")}:${String(Math.floor((seconds % 3600) / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
});
</script>

<template>
	<header id="top">
		<nav id="menu" :aria-label="t('Game menu')">
			<a href="/" class="topMenuItem">
				<img :src="icon('house')" alt="" /><span>{{ t("Home") }}</span>
			</a>
			<template v-for="[key, label, art] in menuItems" :key="key">
				<span v-if="key === 'rules' || key === 'rewind'" class="menuDivider" aria-hidden="true"></span>
				<a v-if="key === 'rules'" :href="init.urls.help" target="_blank" rel="noopener" class="topMenuItem">
					<img :src="icon(art)" alt="" /><span>{{ label }}</span>
				</a>
				<a v-else-if="key === 'next' && !busy" :href="init.nextURL" class="topMenuItem" :title="t('Next game')">
					<img :src="icon(art)" alt="" /><span>{{ label }}</span>
				</a>
				<button v-else type="button" class="topMenuItem"
					:class="{ topMenuItemSelected: panel === key, hasNotes: key === 'notes' && hasNotes, hasChat: key === 'chat' && chatNotification }"
					:aria-expanded="key === 'next' ? undefined : panel === key"
					:disabled="(key === 'rewind' || key === 'next') && busy" @click="emit('panel', key)">
					<img :src="icon(art)" alt="" /><span>{{ label }}</span>
				</button>
			</template>
		</nav>

		<div id="topInfos">
			<div class="gameInfoSpan" :title="init.gameName">{{ init.gameName }} · {{ phase }}</div>
			<div v-if="init.startingOptionsHTML" class="optionBadges" v-html="init.startingOptionsHTML"></div>
			<div class="playerLineDiv">
				<span v-for="seat in order" :key="seat" class="turnOrderSpan"
					:class="{ currentSeat: seat === actor && !finished }" :title="playerName(seat)">
					<span class="seatMarker" :style="{ backgroundColor: seatColours[seat] }" aria-hidden="true"></span>
					{{ playerName(seat) }}
				</span>
			</div>
		</div>

		<div id="topRight">
			<div id="loggedInDiv" v-if="init.name">
				<span class="viewerName" :title="init.name">{{ init.name }}</span>
				<span id="WSstatus" :class="connection" role="img"
					:aria-label="t(connection === 'online' ? 'Connected' : connection === 'offline' ? 'Connection lost' : 'Connecting')"></span>
				<span v-if="kickoutRequired === 1 && flexiSeconds >= 0 && !finished" id="flexiKickoutTimerSpan"
					:class="{ kickoutTimerBlink: flexiSeconds < 60 }" :title="t('Remaining flex-time')">{{ flexiTimer }}</span>
				<span v-else-if="seconds >= 0 && seconds <= 1200 && !finished" :title="t('Time to next kickout')">{{ timer }}</span>
			</div>
			<div id="zoomDiv">
				<a v-if="init.name" :href="init.urls.preferences" target="_blank" rel="noopener">{{ t("Preferences") }}</a>
				<select v-if="init.canSwitchSeats" :value="init.selectedSeat ?? ''" :aria-label="t('View as seat')"
					:disabled="busy" @change="emit('seat', $event)">
					<option value="">{{ t("Own view") }}</option>
					<option v-for="(_, seat) in init.playerNames" :key="seat" :value="seat">{{ playerName(seat) }}</option>
				</select>
				<button type="button" @click="emit('zoom', 100, true)" :title="t('Fit board')">{{ t("Fit") }}</button>
				<button type="button" @click="emit('zoom', zoom + 25)" :disabled="zoom >= 200" :aria-label="t('Zoom in')">+</button>
				<button type="button" @click="emit('zoom', zoom - 25)" :disabled="zoom <= 50" :aria-label="t('Zoom out')">−</button>
			</div>
		</div>
	</header>
</template>

<style scoped>
#top { background: #333; color: white; width: 100%; height: 60px; position: relative; z-index: 3; display: flex; white-space: nowrap; }
#menu { display: flex; flex-shrink: 0; align-items: flex-start; }
.topMenuItem {
	display: flex; flex-direction: column; align-items: center; justify-content: center;
	min-width: 62px; height: 55px; border-radius: 5px; border: 0; background: transparent;
	color: white; font: bold 16px Arial, sans-serif; padding: 0 8px; text-decoration: none; cursor: pointer;
}
.topMenuItem:focus-visible { outline: 2px solid lightblue; outline-offset: -2px; }
.topMenuItem:disabled { opacity: .45; cursor: default; }
.topMenuItem img { width: 38px; height: 38px; }
.topMenuItem:hover, .topMenuItemSelected { color: lightblue; }
.topMenuItem:hover img, .topMenuItemSelected img { filter: brightness(0) saturate(100%) invert(83%) sepia(32%) saturate(454%) hue-rotate(160deg); }
.hasNotes img, .hasChat img { filter: brightness(0) saturate(100%) invert(83%) sepia(61%) saturate(1522%) hue-rotate(359deg); }
.menuDivider { flex: 0 0 5px; height: 50px; background: darkgray; margin: 0 10px; }
#topInfos { display: flex; flex-direction: column; justify-content: center; align-items: center; flex: 1 1 auto; min-width: 0; overflow: hidden; }
.gameInfoSpan, .playerLineDiv { max-width: 100%; overflow: hidden; text-overflow: ellipsis; }
.optionBadges { max-width: 100%; overflow: hidden; font-size: 11px; }
.optionBadges :deep(.startingOptionText + .startingOptionText) { margin-left: 6px; }
.playerLineDiv { display: flex; }
.turnOrderSpan { padding: 4px; max-width: 150px; overflow: hidden; text-overflow: ellipsis; }
.currentSeat { background: #555; }
#topRight { flex-shrink: 0; display: grid; align-content: center; margin: 0 8px; }
#loggedInDiv, #zoomDiv { display: flex; align-items: center; justify-content: flex-end; gap: 5px; }
.viewerName { max-width: 130px; overflow: hidden; text-overflow: ellipsis; }
#zoomDiv { margin-top: 3px; }
#zoomDiv a { color: white; }
#zoomDiv button { min-width: 27px; min-height: 25px; padding: 0 5px; font: inherit; }
#WSstatus { border: 2px solid white; border-radius: 100%; width: 15px; height: 15px; background: #f90; }
#WSstatus.online { background: green; }
#WSstatus.offline { background: darkred; }
.kickoutTimerBlink { animation: kickoutTimerBlink 1s step-end infinite; }
@keyframes kickoutTimerBlink { 0%, 100% { color: red; } 50% { color: inherit; } }
@media (max-width: 800px) {
	#top { height: auto; flex-wrap: wrap; padding-bottom: 5px; }
	#menu { flex: 1 1 100%; flex-wrap: wrap; justify-content: center; }
	.topMenuItem { min-width: 40px; height: 45px; padding: 0 5px; font-size: 11px; }
	.topMenuItem img { width: 28px; height: 28px; }
	.menuDivider { flex-basis: 2px; height: 40px; margin: 0 3px; }
	#topInfos { align-items: flex-start; padding-left: 8px; }
}
</style>
