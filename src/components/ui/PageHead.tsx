/**
 * The top of every page: the name, a short grey line beside it, and the page's own buttons and switches on the right,
 * all on one line and at the same height on every page. On phones the right side drops under the name.
 * `back` is the back button (and a small picture) before the name; `tags` are status words after it (a paid order,
 * a repeat customer); `actions` are buttons, switches or a search box.
 */
export function PageHead({ title, sub, tags, actions, back }: { title: React.ReactNode; sub?: React.ReactNode; tags?: React.ReactNode; actions?: React.ReactNode; back?: React.ReactNode }) {
  return (
    <header className="page-head">
      <div className="page-title">{back}<h1 className="page">{title}</h1>{tags}{sub && <span className="page-sub">{sub}</span>}</div>
      {actions && <div className="page-actions">{actions}</div>}
    </header>
  );
}
