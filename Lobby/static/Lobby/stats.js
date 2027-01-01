var global = {}

document.addEventListener("DOMContentLoaded", function () {
	// Update all times to local

	// Enable Player Stats tabbing
	document.querySelector("#fairPlay").addEventListener("click", () => show_playerStatsTab("fairPlay"))

	const gameTabs = document.querySelectorAll("#ndGameTabs .tablinks")
	gameTabs.forEach((tab) => tab.addEventListener("click", () => show_playerStatsTab(tab.id)))

	document.querySelector("#allPlayers").addEventListener("click", () => show_playerStatsTab("allPlayers"))
	document.querySelector("#players2").addEventListener("click", () => show_playerStatsTab("players2"))
	document.querySelector("#players3").addEventListener("click", () => show_playerStatsTab("players3"))
	document.querySelector("#players4").addEventListener("click", () => show_playerStatsTab("players4"))
	document.querySelector("#players5").addEventListener("click", () => show_playerStatsTab("players5"))
	document.querySelector("#players6").addEventListener("click", () => show_playerStatsTab("players6"))

	document.querySelector("#allTime").addEventListener("click", () => show_playerStatsTab("allTime"))
	document.querySelector("#threeMonths").addEventListener("click", () => show_playerStatsTab("threeMonths"))
	document.querySelector("#month").addEventListener("click", () => show_playerStatsTab("month"))

	var clickableGameRows = document.querySelectorAll(".clickableGameRow")

	// Add click to view profiles
	var clickablePlayerRow = document.querySelectorAll(".clickablePlayerRow")
	for (let i = 0; i < clickablePlayerRow.length; i++) {
		clickablePlayerRow[i].onclick = function () {
			window.open("/profile/" + this.id.slice(9), "_self")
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
		customMapImages[i].onmouseenter = function () {
			this.style.opacity = "0.4"
			this.style.cursor = "pointer"
		}

		customMapImages[i].onmouseleave = function () {
			this.style.opacity = ""
		}
	}
	global.players = "allPlayers"
	global.timeScale = "allTime"
	global.game = gameTabs[0]?.id
	global.fairPlayList = false
	if (global.game) show_playerStatsTab("allTime")
})

function show_playerStatsTab(listType) {
	if (!global.game) return
	var divToDisplay = "winTotals"

	// Remove all blue tabs and visible divs
	var tablinks = document.getElementsByClassName("tablinks")
	for (let i = 0; i < tablinks.length; i++) {
		tablinks[i].className = tablinks[i].className.replace(" active", "")
	}
	var statsDivs = document.getElementsByClassName("statsDiv")
	for (let i = 0; i < statsDivs.length; i++) {
		statsDivs[i].style.display = "none"
	}

	if (listType === "fairPlay") {
		divToDisplay = "fairPlayDiv" + global.game

		global.fairPlayList = true
		document.getElementById(global.game).classList.add("active")
		document.getElementById(listType).classList.add("active")
		const fairEl = document.getElementById(divToDisplay)
		if (fairEl) fairEl.style.display = "block"
	} else {
		if (document.getElementById(listType)?.parentElement.id === "ndGameTabs") global.game = listType
		global.fairPlayList = false

		if (listType === "allPlayers") global.players = "allPlayers"
		if (listType === "players2") global.players = "players2"
		if (listType === "players3") global.players = "players3"
		if (listType === "players4") global.players = "players4"
		if (listType === "players5") global.players = "players5"
		if (listType === "players6") global.players = "players6"

		if (listType === "allTime") global.timeScale = "allTime"
		if (listType === "threeMonths") global.timeScale = "threeMonths"
		if (listType === "month") global.timeScale = "month"

		// Set up correct player display
		for (const id of ["players3", "players4"]) document.getElementById(id).style.display = "inline"
		if (global.game === "FCM") {
			document.getElementById("players2").style.display = "inline"
			document.getElementById("players5").style.display = "inline"
			document.getElementById("players6").style.display = "inline"
		} else if (global.game === "HLC") {
			if (global.players === "players2" || global.players === "players6") global.players = "allPlayers"
			document.getElementById("players2").style.display = "none"
			document.getElementById("players5").style.display = "inline"
			document.getElementById("players6").style.display = "none"
		} else if (global.game === "BUS") {
			if (global.players === "players2" || global.players === "players6") global.players = "allPlayers"
			document.getElementById("players2").style.display = "none"
			document.getElementById("players5").style.display = "inline"
			document.getElementById("players6").style.display = "none"
		} else if (global.game === "TGZ") {
			if (global.players === "players6") global.players = "allPlayers"
			document.getElementById("players2").style.display = "inline"
			document.getElementById("players6").style.display = "none"
		} else if (global.game === "CNS") {
			if (global.players === "players6") global.players = "allPlayers"
			document.getElementById("players2").style.display = "inline"
			document.getElementById("players5").style.display = "none"
			document.getElementById("players6").style.display = "none"
		} else if (global.game === "AQY") {
			if (global.players === "players6") global.players = "allPlayers"
			document.getElementById("players2").style.display = "inline"
			document.getElementById("players5").style.display = "none"
			document.getElementById("players6").style.display = "none"
		} else if (global.game === "IND") {
			if (global.players === "players6") global.players = "allPlayers"
			document.getElementById("players2").style.display = "inline"
			document.getElementById("players5").style.display = "inline"
			document.getElementById("players6").style.display = "none"
		} else if (global.game === "KFW") {
			document.getElementById("players2").style.display = "inline"
			document.getElementById("players5").style.display = "inline"
			document.getElementById("players6").style.display = "inline"
		} else if (global.game === "WEB" || global.game === "ROW" || global.game === "LBR") {
			if (global.players === "players5" || global.players === "players6") global.players = "allPlayers"
			document.getElementById("players2").style.display = "inline"
			document.getElementById("players5").style.display = "none"
			document.getElementById("players6").style.display = "none"
		} else if (global.game === "PPF") {
			if (global.players === "players6") global.players = "allPlayers"
			document.getElementById("players2").style.display = "inline"
			document.getElementById("players5").style.display = "inline"
			document.getElementById("players6").style.display = "none"
		} else if (global.game === "NTR") {
			if (global.players !== "players2") global.players = "allPlayers"
			document.getElementById("players2").style.display = "inline"
			for (const id of ["players3", "players4", "players5", "players6"]) document.getElementById(id).style.display = "none"
		} else if (global.game === "RNB") {
			document.getElementById("players2").style.display = "inline"
			document.getElementById("players5").style.display = "inline"
			document.getElementById("players6").style.display = "inline"
		} else if (global.game === "URR") {
			if (global.players === "players2") global.players = "allPlayers"
			document.getElementById("players2").style.display = "none"
			document.getElementById("players5").style.display = "inline"
			document.getElementById("players6").style.display = "inline"
		} else if (global.game === "DDL") {
			if (global.players === "players2" || global.players === "players6") global.players = "allPlayers"
			document.getElementById("players2").style.display = "none"
			document.getElementById("players5").style.display = "inline"
			document.getElementById("players6").style.display = "none"
		} else if (global.game === "HEX") {
			if (global.players !== "players2") global.players = "allPlayers"
			document.getElementById("players2").style.display = "inline"
			document.getElementById("players3").style.display = "none"
			document.getElementById("players4").style.display = "none"
			document.getElementById("players5").style.display = "none"
			document.getElementById("players6").style.display = "none"
		} else if (global.game === "BSL") {
			if (global.players === "players5" || global.players === "players6") global.players = "allPlayers"
			document.getElementById("players2").style.display = "inline"
			document.getElementById("players3").style.display = "inline"
			document.getElementById("players4").style.display = "inline"
			document.getElementById("players5").style.display = "none"
			document.getElementById("players6").style.display = "none"
		} else if (global.game === "EST") {
			if (global.players === "players6") global.players = "allPlayers"
			document.getElementById("players2").style.display = "inline"
			document.getElementById("players3").style.display = "inline"
			document.getElementById("players4").style.display = "inline"
			document.getElementById("players5").style.display = "inline"
			document.getElementById("players6").style.display = "none"
		}

		// Highlight the correct time and playercount
		document.getElementById(global.game).classList.add("active")
		if (global.fairPlayList) document.getElementById("fairPlay").classList.add("active")
		if (!global.fairPlayList) {
			document.getElementById(global.players).classList.add("active")
			document.getElementById(global.timeScale).classList.add("active")
		}

		// Show the correct Div
		/*var divToDisplay = winTotals - Total - Div
    winTotals - ThreeMonths - Div
    winTotals - Month - Div
    winTotals - Total - -2p - Div
    winTotals - ThreeMonths - -2p - Div*/
		if (global.timeScale === "allTime") divToDisplay += "Total"
		else if (global.timeScale === "threeMonths") divToDisplay += "ThreeMonths"
		else if (global.timeScale === "month") divToDisplay += "Month"

		if (global.players === "players2") divToDisplay += "2p"
		else if (global.players === "players3") divToDisplay += "3p"
		else if (global.players === "players4") divToDisplay += "4p"
		else if (global.players === "players5") divToDisplay += "5p"
		else if (global.players === "players6") divToDisplay += "6p"

		if (global.fairPlayList) divToDisplay = "fairPlayDiv" + global.game
		else divToDisplay += "Div" + global.game

		const el = document.getElementById(divToDisplay)
		if (el) el.style.display = "block"
	}

	//document.getElementById(listType).classList.add("active");

	/*if (listType == "allTime") document.getElementById("winTotalsTotalDiv").style.display = "block";
  if (listType == "threeMonths") document.getElementById("winTotalsThreeMonthsDiv").style.display = "block";
  if (listType == "month") document.getElementById("winTotalsMonthDiv").style.display = "block";*/
}
