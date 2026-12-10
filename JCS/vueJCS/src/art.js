import boardURL from "../../assets/board/game-board.webp?url";
import rulesURL from "../../John Company Rules.pdf?url";
import coverURL from "../../assets/aids/player-aid-front.webp?url";

// Family portraits, one colour per seat in printed order: vp/<colour>.webp is the matching marker.
export const seatColourNames = ["blue", "gray", "green", "pink", "purple", "yellow"];
const familyURLs = import.meta.glob("../../assets/pieces/family/*-01.webp", { eager: true, import: "default", query: "?url" });
export const familyPortrait = (seat) => familyURLs[`../../assets/pieces/family/${seatColourNames[seat]}-01.webp`];

export { boardURL, rulesURL, coverURL };
