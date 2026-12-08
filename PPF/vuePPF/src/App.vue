<script setup>
// Scaffold only: the page receives the server's view for this viewer in
// window.initData.gameData (see PPF/views.py). Send options back unchanged
// through PPF:processPPFturn.
const initData = window.initData ?? {};
const view = initData.gameData ? JSON.parse(initData.gameData) : null;
</script>

<template>
	<pre>{{ JSON.stringify(view, null, 2) }}</pre>
</template>
