// Kept free of server imports so the browser can use it too.

/** A short, stable, human-friendly name for an anonymous visitor id. */
const ADJ = ["Amber", "Brisk", "Calm", "Clever", "Cosy", "Dapper", "Eager", "Gentle", "Golden", "Happy", "Jolly", "Keen", "Lively", "Lucky", "Mellow", "Merry", "Nimble", "Plucky", "Quiet", "Rosy", "Sunny", "Swift", "Tidy", "Witty"];
const NOUN = ["Badger", "Bison", "Crane", "Dolphin", "Falcon", "Finch", "Fox", "Gecko", "Heron", "Ibis", "Koala", "Lark", "Lynx", "Magpie", "Marten", "Otter", "Owl", "Panda", "Puffin", "Robin", "Seal", "Swan", "Tern", "Wren"];
export function visitorName(id: string): string {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return `${ADJ[h % ADJ.length]} ${NOUN[(h >>> 8) % NOUN.length]} ${id.slice(-3).toUpperCase()}`;
}
