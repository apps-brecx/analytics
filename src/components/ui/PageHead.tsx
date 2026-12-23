import { PageTitle } from "@/components/PageTitle";

/**
 * The top of every page: the name, a short grey line beside it, and the page's own buttons and switches on the right,
 * all on one line and at the same height on every page. On phones the right side drops under the name.
 * The star that keeps the page in the menu sits after the name; `star={false}` leaves it out (shared links, a name being edited).
 * On phones the name is in the top bar (PhoneTitle), so it is drawn here only for one record (`back`) or when `keep` is set.
 * `back` is the back button (and a small picture) before the name; `tags` are status words after it (a paid order,
 * a repeat customer); `actions` are buttons, switches or a search box.
 */
export function PageHead({ title, sub, tags, actions, back, star = true, keep = Boolean(back) }: { title: React.ReactNode; sub?: React.ReactNode; tags?: React.ReactNode; actions?: React.ReactNode; back?: React.ReactNode; star?: boolean; keep?: boolean }) {
  return (
    <header className={`page-head ${keep ? "" : "in-bar"} ${sub || tags || actions ? "" : "only-name"}`}>
      <div className="page-title">{back}<PageTitle star={star}>{title}</PageTitle>{tags}{sub && <span className="page-sub">{sub}</span>}</div>
      {actions && <div className="page-actions">{actions}</div>}
    </header>
  );
}
