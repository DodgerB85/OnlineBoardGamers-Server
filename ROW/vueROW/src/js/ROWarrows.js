/**
 * Trail direction arrows, hand-placed on the printed path. Each one sits on a white
 * dash of the trail the way the printed dashes do. Coordinates are board units;
 * angle is in SVG degrees (0 = right, 90 = down). `from`/`to` name the trail edge
 * the arrow belongs to, and `edition` marks the edges whose spots only exist on /
 * moved for one edition.
 */
const ARROWS = [
	{ from: "G-1", to: "KANSAS_CITY", x: 149.6, y: 197.6, angle: -94 },
	{ from: "G", to: "G-1", x: 234.0, y: 264.8, angle: -162 },
	{ from: "G", to: "G-2", x: 246.4, y: 226.9, angle: -104 },
	{ from: "F-1", to: "G", x: 295.6, y: 230.4, angle: 98 },
	{ from: "F-2", to: "G", x: 328.8, y: 273.6, angle: 168 },
	{ from: "F", to: "F-1", x: 363.3, y: 182.7, angle: 177 },
	{ from: "ROCKFALL-RISK-2", to: "F", x: 449.6, y: 181.1, angle: 145 },
	{ from: "ROCKFALL-RISK-1", to: "ROCKFALL-RISK-2", x: 536.4, y: 173.6, angle: -171 },
	{ from: "ROCKFALL-4", to: "ROCKFALL-RISK-1", x: 623.4, y: 164.5, angle: 173 },
	{ from: "E-2", to: "F", x: 448.4, y: 239.7, angle: -149 },
	{ from: "E-1", to: "E-2", x: 544.5, y: 247.5, angle: -176 },
	{ from: "E", to: "E-1", x: 628.7, y: 314.0, angle: -145 },
	{ from: "INDIAN-TRADE-RISK-2", to: "E", x: 675.9, y: 421.3, angle: -70 },
	{ from: "C-1-2", to: "E", x: 613.4, y: 342.2, angle: 9 },
	{ from: "C-1-1", to: "C-1-2", x: 519.7, y: 342.9, angle: -12 },
	{ from: "D", to: "E", x: 611.2, y: 397.6, angle: -25, edition: "FIRST" },
	{ from: "D-1", to: "E", x: 611.2, y: 397.6, angle: -25, edition: "SECOND" },
	{ from: "C-2", to: "D", x: 520.2, y: 409.0, angle: 1, edition: "FIRST" },
	{ from: "D", to: "D-1", x: 520.2, y: 409.0, angle: 1, edition: "SECOND" },
	{ from: "C-2", to: "TEEPEE-1", x: 427.8, y: 493.9, angle: 151, edition: "FIRST" },
	{ from: "D", to: "TEEPEE-1", x: 427.8, y: 493.9, angle: 151, edition: "SECOND" },
	{ from: "C", to: "C-1-1", x: 436.4, y: 349.9, angle: 0 },
	{ from: "C", to: "C-2", x: 423.8, y: 411.9, angle: 41, edition: "FIRST" },
	{ from: "C", to: "D", x: 423.8, y: 411.9, angle: 41, edition: "SECOND" },
	{ from: "DROUGHT-RISK-1", to: "C", x: 309.9, y: 356.1, angle: -1 },
	{ from: "B", to: "DROUGHT-1", x: 207.4, y: 689.3, angle: -151 },
	{ from: "B", to: "B-1", x: 250.5, y: 655.1, angle: -81 },
	{ from: "FLOOD-RISK-2", to: "B", x: 302.9, y: 704.5, angle: -171 },
	{ from: "FLOOD-4", to: "FLOOD-RISK-1", x: 478.2, y: 705.5, angle: 177 },
	{ from: "A-3", to: "B", x: 315.8, y: 650.5, angle: 154 },
	{ from: "A-2", to: "A-3", x: 435.3, y: 616.0, angle: -167 },
	{ from: "A-1", to: "A-2", x: 525.5, y: 635.0, angle: -152 },
	{ from: "A", to: "A-1", x: 614.5, y: 649.8, angle: -178 },
	{ from: "A", to: "FLOOD-1", x: 664.0, y: 700.6, angle: 96 },
]

/** Arrows for the spread being played. */
export function trailArrows(edition) {
	return ARROWS.filter((arrow) => !arrow.edition || arrow.edition === edition)
}
