<template>
	<div id="footer">
		<div class="content">
			<p>
				{{ $t("footer.credit") }}
				Simmons Games.
			</p>
			<p>{{ $t("footer.engine") }}</p>
			<p>
				{{ $t("footer.implementation") }}
				<br />
				{{ $t("footer.icons") }} <a href="http://game-icons.net">game-icons.net</a>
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
	position: relative;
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
