var global = {}

document.addEventListener("DOMContentLoaded", function () {
	// Update all times to local

	const gameTabs = document.querySelectorAll("#playerStatsTabs .tablinks")
	gameTabs.forEach((tab) => tab.addEventListener("click", () => show_playerStatsTab(tab.id)))

	// Game list tabs: one list visible at a time, reusing the lobby tab strip.
	var gamesTabs = document.querySelectorAll("#playerInfoGamesTabs [role='tab']")
	var gamesPanels = document.querySelectorAll(".player-games-panel")
	gamesTabs.forEach((tab) => {
		tab.addEventListener("click", () => {
			gamesTabs.forEach((other) => {
				const active = other === tab
				other.classList.toggle("active", active)
				other.setAttribute("aria-selected", active)
			})
			gamesPanels.forEach((panel) => panel.classList.toggle("active", panel.id === tab.getAttribute("aria-controls")))
		})
	})

	var gameRows = document.querySelectorAll(".gameRow")

	// Add Delete to training games
	var trainingGameDeleteDivs = document.querySelectorAll(".deleteTrainingGame")
	for (let i = 0; i < trainingGameDeleteDivs.length; i++) {
		trainingGameDeleteDivs[i].onclick = function (event) {
			event.cancelBubble = true
			event.stopPropagation()
			let _gameID = 0

			var URLstring
			if (this.parentNode.parentNode.id.slice(0, 3) === "FCM") {
				_gameID = parseInt(this.parentNode.parentNode.id.slice(11))
				URLstring = "FCM"
			} else if (this.parentNode.parentNode.id.slice(0, 3) === "HLC") {
				_gameID = parseInt(this.parentNode.parentNode.id.slice(11))
				URLstring = "HLC"
			} else if (this.parentNode.parentNode.id.slice(0, 3) === "BUS") {
				_gameID = parseInt(this.parentNode.parentNode.id.slice(11))
				URLstring = "BUS"
			} else if (this.parentNode.parentNode.id.slice(0, 3) === "TGZ") {
				_gameID = parseInt(this.parentNode.parentNode.id.slice(11))
				URLstring = "TGZ"
			} else if (this.parentNode.parentNode.id.slice(0, 3) === "CNS") {
				_gameID = parseInt(this.parentNode.parentNode.id.slice(11))
				URLstring = "CNS"
			} else if (this.parentNode.parentNode.id.slice(0, 3) === "AQY") {
				_gameID = parseInt(this.parentNode.parentNode.id.slice(11))
				URLstring = "AQY"
			} else if (this.parentNode.parentNode.id.slice(0, 3) === "IND") {
				_gameID = parseInt(this.parentNode.parentNode.id.slice(11))
				URLstring = "IND"
			} else if (this.parentNode.parentNode.id.slice(0, 3) === "KFW") {
				_gameID = parseInt(this.parentNode.parentNode.id.slice(11))
				URLstring = "KFW"
			} else if (this.parentNode.parentNode.id.slice(0, 3) === "WEB") {
				_gameID = parseInt(this.parentNode.parentNode.id.slice(11))
				URLstring = "WEB"
			}else if (this.parentNode.parentNode.id.slice(0, 3) === "RNB") {
				_gameID = parseInt(this.parentNode.parentNode.id.slice(11))
				URLstring = "RNB"
			}else if (this.parentNode.parentNode.id.slice(0, 3) === "URR") {
				_gameID = parseInt(this.parentNode.parentNode.id.slice(11))
				URLstring = "URR"
			} else if (this.parentNode.parentNode.id.slice(0, 3) === "ROW") {
				_gameID = parseInt(this.parentNode.parentNode.id.slice(11))
				URLstring = "ROW"
			} else if (this.parentNode.parentNode.id.slice(0, 3) === "NTR") {
				_gameID = parseInt(this.parentNode.parentNode.id.slice(11))
				URLstring = "NTR"
			} else if (this.parentNode.parentNode.id.slice(0, 3) === "LBR") {
				_gameID = parseInt(this.parentNode.parentNode.id.slice(11))
				URLstring = "LBR"
			}

			let csrftoken = getCookie("csrftoken")
			var action = "deleteTrgGame"

			fetch("/deleteGame/" + URLstring + "/", {
				method: "DELETE",
				body: JSON.stringify({
					gameID: _gameID,
					action: action,
					return: "lobby",
				}),
				headers: { "X-CSRFToken": csrftoken },
			})
				.then((response) => response.json())
				.then((result) => {
					if (result.noGame) alert("Already Deleted")
					else {
						const gameRow = document.getElementById(result.gameType + "gamesRow" + String(result.gameID))
						fadeOutAndRemove(gameRow)
					}
				})
				.catch((error) => {
					console.log("Error:", error)
				})
		}
	}

	// Add click to cusom map
	var customMapImages = document.querySelectorAll(".startingMap")
	for (let i = 0; i < customMapImages.length; i++) {
		customMapImages[i].onclick = function (e) {
			e.stopPropagation() // stops the browser from redirecting.
			e.preventDefault()
			let form
			if (this.getAttribute("data-game") === "FCM") {
				form = document.getElementById("openInMapEditorForm")
			}
			if (this.getAttribute("data-game") === "TGZ") {
				document.getElementById("mapDataTGZ").value = this.getAttribute("data-map")
				form = document.getElementById("openInMapEditorFormTGZ")
			}
			if (this.getAttribute("data-game") === "AQY") {
				document.getElementById("mapDataAQY").value = this.getAttribute("data-map")
				form = document.getElementById("openInMapEditorFormAQY")
			}
			form.submit()
		}
	}

	global.game = gameTabs[0]?.id
	if (global.game) show_playerStatsTab(global.game)
})

function show_playerStatsTab(game) {
	// Remove all blue tabs and visible divs
	var tablinks = document.querySelectorAll("#playerStatsTabs .tablinks")
	for (let i = 0; i < tablinks.length; i++) {
		tablinks[i].className = tablinks[i].className.replace(" active", "")
	}
	var playerStatsDiv = document.getElementsByClassName("playerStatsDiv")
	for (let i = 0; i < playerStatsDiv.length; i++) {
		playerStatsDiv[i].style.display = "none"
	}

	const panel = document.getElementById("playerStatsDiv" + game)
	if (!panel) return

	if (["HLC", "BUS", "URR"].includes(game)) panel.querySelector(".players2").style.display = "none"
	if (["CNS", "AQY", "WEB", "ROW", "LBR"].includes(game)) panel.querySelector(".players5").style.display = "none"
	if (["HLC", "BUS", "TGZ", "CNS", "AQY", "IND", "WEB", "ROW", "LBR"].includes(game)) panel.querySelector(".players6").style.display = "none"

	if (game === "NTR") panel.querySelectorAll(".players3, .players4, .players5, .players6").forEach((row) => (row.style.display = "none"))

	document.getElementById(game).classList.add("active")
	panel.style.display = "block"
}
// get CSRF for javascript
function getCookie(name) {
	var cookieValue = null
	if (document.cookie && document.cookie !== "") {
		var cookies = document.cookie.split(";")
		for (let i = 0; i < cookies.length; i++) {
			var cookie = cookies[i].trim()
			// Does this cookie string begin with the name we want?
			if (cookie.substring(0, name.length + 1) === name + "=") {
				cookieValue = decodeURIComponent(cookie.substring(name.length + 1))
				break
			}
		}
	}
	return cookieValue
}

function fadeOutAndRemove(element) {
	const tableCells = element.getElementsByTagName("td")
	const currentHeight = element.offsetHeight + 0
	const duration = 500 // Adjust the duration for the desired fade-out and height reduction speed

	element.style.transition = `opacity ${duration}ms`
	element.style.opacity = "0"

	setTimeout(() => {
		element.style.minHeight = `${currentHeight}px`
		element.style.height = `${currentHeight}px`

		// Remove all the TDs within the TR
		while (tableCells.length > 0) {
			tableCells[0].remove()
		}

		setTimeout(() => {
			element.style.transition = `height 0.5s ease-out, min-height 0.5s step-end`
			element.style.height = "0"
			element.style.minHeight = `${currentHeight}px`

			element.addEventListener("transitionend", () => {
				element.remove()
			})
		}, 0)
	}, duration + 100) // Adjust the delay to ensure sufficient time between TR removals
}
