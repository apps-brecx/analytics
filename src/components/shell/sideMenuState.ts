/** Side-menu size, shared by the server (Shell reads the cookie) and the browser (SideMenu writes it). */
export const SB_COOKIE = "sa_sb";
export const SB_MIN = 184, SB_MAX = 360, SB_DEFAULT = 224, SB_MINI = 56;

/** Reads the saved side-menu state ("mini" or a width in px) from the cookie value. */
export function readSideMenu(v: string | undefined): { mini: boolean; width: number } {
  if (v === "mini") return { mini: true, width: SB_DEFAULT };
  const n = Number(v);
  return { mini: false, width: Number.isFinite(n) && n > 0 ? Math.min(SB_MAX, Math.max(SB_MIN, Math.round(n))) : SB_DEFAULT };
}

