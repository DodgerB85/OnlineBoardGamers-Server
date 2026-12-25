<script setup>
import { useI18n } from "vue-i18n"
import * as view from "../js/ROWview"

const { t } = useI18n()
</script>

<template>
	<div id="footer">
		<div class="content">
			<img :src="view.getImage('ROWbox')" class="cover" :alt="t('app.title')" />
			<p>{{ t('app.footerAttribution') }}</p>
			<p>{{ t('app.footerLicense') }}</p>
			<p>{{ t('app.footerCoding') }}</p>
			<p>{{ t('app.footerIcons') }} <a href="https://game-icons.net" target="_blank" rel="noopener">game-icons.net</a></p>
		</div>
	</div>
</template>

<style scoped>
#footer {
	background-color: #333;
	color: #eee;
	margin: 0;
	min-height: 125px;
	height: fit-content;
	padding: 10px;
	position: relative;
	flex-shrink: 0;
}
#footer .content { width: 95%; margin: auto; text-align: left; position: relative; }
#footer img.cover { float: left; height: 100px; margin-right: 10px; }
#footer a { color: #d4eafd; }
</style>
