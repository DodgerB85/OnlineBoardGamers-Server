<script setup>
import { computed } from "vue"
import * as view from "../js/DDLview.js"

const boxImage = computed(() => view.getImage("box"))
</script>

<template>
	<div id="footer">
		<div class="content">
			<img v-if="boxImage" class="cover" :src="boxImage" :alt="$t('footer.boxAlt')" />
			<i18n-t keypath="footer.credit" tag="p" scope="global">
				<template #publisher>
					<a target="_blank" rel="noopener" href="https://www.splottershop.com/" :title="$t('footer.publisherTitle')">Splotter Spellen</a>
				</template>
			</i18n-t>
			<i18n-t keypath="footer.permissions" tag="p" scope="global">
				<template #icons>
					<a target="_blank" rel="noopener" href="http://game-icons.net" :title="$t('footer.iconsTitle')">game-icons.net</a>
				</template>
			</i18n-t>
		</div>
	</div>
</template>

<style scoped>
#footer {
	background-color: #333;
	color: #eee;
	margin: 0;
	min-height: 100px;
	height: fit-content;
	padding: 10px;
	position: relative;
}
#footer .content { width: 95%; margin: auto; text-align: left; position: relative; }
#footer img.cover { float: left; height: 90px; width: auto; margin-right: 10px; }
#footer a { color: #d4eafd; }
#footer p { margin: 6px 0; }
</style>
