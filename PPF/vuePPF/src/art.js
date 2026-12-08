import boardURL from "../../tempAssets/Pax Pamir Print Files/Pax_Pamir(5.1.2015)_Mounted_Board_Back.webp?url";
import rulesURL from "../../Pax_Pamir_Rules_5.1.2015.pdf?url";
import backURL from "../../tempAssets/Pax Pamir Print Files/Card Backs (Grayscale)/cardback_pax_pamir_logo.webp?url";

const frontURLs = import.meta.glob([
	"../../tempAssets/**/Pax_Pamir*Cardfront_ [1-9].webp",
	"../../tempAssets/**/Pax_Pamir*Cardfront_ [1-8][0-9].webp",
	"../../tempAssets/**/Pax_Pamir*Cardfront_ 9[0-39].webp",
	"../../tempAssets/**/Pax_Pamir*Cardfront_ 10[0-2].webp",
], {
	eager: true,
	import: "default",
	query: "?url",
});
const cardURLs = new Map(Object.entries(frontURLs).map(([path, url]) => [
	Number(path.match(/ (\d+)\.webp$/)[1]),
	url,
]));

export { boardURL, rulesURL, backURL };
export const cardArt = (card) => cardURLs.get(card.number);
