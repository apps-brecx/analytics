// Which columns of a table show (components/ui/TableTools.tsx).

/** CSS that hides the named columns of table `id`. Cells spanning several columns (notes, opened rows) stay. */
export function hiddenCss(id: string, cols: string[], hidden: string[]): string {
  const at = hidden.map((h) => cols.indexOf(h) + 1).filter((n) => n > 0);
  return at.length ? `${at.map((n) => `#${id}>table>*>tr>:nth-child(${n}):not([colspan])`).join(",")}{display:none}` : "";
}

export const sameNames = (a: string[], b: string[]): boolean => a.length === b.length && a.every((x) => b.includes(x));
