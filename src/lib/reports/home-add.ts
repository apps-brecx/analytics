// Putting a report chart or a saved card at the bottom of the person's own Home. It starts from the layout they see
// now (their own, else the team default, else the standard one), so nothing they had moves or disappears.
import { prisma } from "../db";
import { CARDS } from "../metrics";
import { DEFAULT_STRIP, LAYOUT_KEY, cleanLayout, defaultLayout, newId, personalLayoutKey, withNewBlocks, type Block } from "../home-layout";

type NewBlock = { type: "report"; w: number; reportId: string; blockId: string } | { type: "card"; w: number; cardId: string };

export const homeWidth = (w: number) => (w >= 8 ? 12 : w <= 4 ? 4 : 6);

/** Adds the block unless it is already there. Returns "already" or "added"; throws when Home is full. */
export async function putOnHome(viewer: string, add: NewBlock, same: (b: Block) => boolean): Promise<"already" | "added"> {
  const known = new Set(CARDS.map((c) => c.key));
  const rows = await prisma.setting.findMany({ where: { key: { in: [personalLayoutKey(viewer), LAYOUT_KEY, "board_cards"] } } });
  const get = (k: string) => rows.find((x) => x.key === k)?.value;
  const board = ((get("board_cards") ?? []) as string[]).filter((k) => known.has(k));
  const now = cleanLayout(get(personalLayoutKey(viewer)), known) ?? cleanLayout(get(LAYOUT_KEY), known) ?? defaultLayout(board.length ? board : DEFAULT_STRIP);
  const layout = withNewBlocks(now);
  if (layout.blocks.some(same)) return "already";
  if (layout.blocks.length >= 80) throw new Error("Home is full (80 blocks). Remove something with Customize first.");
  layout.blocks.push({ id: newId(add.type), ...add } as Block);
  const key = personalLayoutKey(viewer);
  await prisma.setting.upsert({ where: { key }, create: { key, value: layout }, update: { value: layout } });
  return "added";
}
