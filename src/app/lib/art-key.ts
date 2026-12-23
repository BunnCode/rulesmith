/**
 * The file name (without its ending) of a card's picture: "Ash Guard" → "ash-guard". The board
 * may write a card as "P2 Ash Guard #2"; its picture is the same.
 */
export const artKey = (card: string): string => card
  .replace(/^P\d+ /, "").replace(/ #\d+$/, "")
  .normalize("NFKD").replace(/[\u0300-\u036f'’]/g, "")
  .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
