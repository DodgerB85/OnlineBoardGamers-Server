<script setup>
const cover = "/static/LBR/images/lbr_icon.png";
</script>

<template>
	<div id="footer">
		<div class="content">
			<img :src="cover" class="cover" :alt="$t('footer.alt')" />
			<p>
				<i18n-t keypath="footer.basedOn" tag="span" scope="global">
					<template #title><i>Tigris &amp; Euphrates</i></template>
					<template #designer>Reiner Knizia</template>
				</i18n-t>
			</p>
			<p>{{ $t("footer.implementation") }}</p>
			<p>
				<i18n-t keypath="footer.icons" tag="span" scope="global">
					<template #link><a href="http://game-icons.net" target="_blank" rel="noopener">game-icons.net</a></template>
				</i18n-t>
			</p>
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
	min-width: 1310px;
	position: relative;
	flex-shrink: 0;
}
#footer .content {
	width: 95%;
	margin: auto;
	text-align: left;
	position: relative;
}
#footer img.cover {
	float: left;
	height: 100px;
	margin-right: 10px;
}
#footer a {
	color: #d4eafd;
}
</style>
