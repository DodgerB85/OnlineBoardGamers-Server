;(function () {
	var lastMyTurn = null
	var baseTitle = null
	var baseFavicon = null
	var faviconApplied = false
	var faviconTurn = false

	function playSound(audioType) {
		if (audioType !== 1 && audioType !== 2) return
		var src = audioType === 2 ? "/static/Lobby/common/sounds/bell.mp3" : "/static/Lobby/common/sounds/beep.mp3"
		var audio = new Audio(src)
		audio.play().catch(function () {})
	}

	function showNotification(gameName, icon) {
		if (typeof Notification === "undefined" || Notification.permission !== "granted") return
		if (!document.hidden) return
		var title = typeof gettext === "function" ? gettext("It is your turn") : "It is your turn"
		var options = { body: gameName || "", tag: "OBGgame" }
		if (icon) options.icon = icon
		var notification = new Notification(title, options)
		notification.onclick = function () {
			window.focus()
			notification.close()
		}
	}

	function applyFavicon(on) {
		faviconTurn = on
		var link = document.querySelector("link[rel~='icon']")
		if (!link) return
		if (baseFavicon === null) baseFavicon = link.href
		if (!on) {
			if (faviconApplied) link.href = baseFavicon
			faviconApplied = false
			return
		}
		if (faviconApplied) return
		var url = baseFavicon
		if (!url) return
		var image = new Image()
		image.onload = function () {
			if (!faviconTurn) return
			try {
				var canvas = document.createElement("canvas")
				canvas.width = 32
				canvas.height = 32
				var ctx = canvas.getContext("2d")
				ctx.drawImage(image, 0, 0, 32, 32)
				ctx.beginPath()
				ctx.arc(23, 9, 7, 0, Math.PI * 2)
				ctx.fillStyle = "#d92b2b"
				ctx.fill()
				ctx.lineWidth = 2
				ctx.strokeStyle = "#ffffff"
				ctx.stroke()
				link.href = canvas.toDataURL("image/png")
				faviconApplied = true
			} catch (e) {
				/* title marker still works */
			}
		}
		image.src = url
	}

	window.OBGLegacyTurnSignals = {
		update: function (isMyTurn, options) {
			var opts = options || {}
			var now = Boolean(isMyTurn)
			var was = lastMyTurn
			lastMyTurn = now
			if (baseTitle === null) baseTitle = document.title
			document.title = now ? "(1) " + baseTitle : baseTitle
			applyFavicon(now)
			if (was !== false || !now) return false
			playSound(Number(opts.audioType) || 0)
			showNotification(opts.gameName, opts.icon)
			return true
		},
	}
})()
