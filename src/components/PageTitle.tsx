import { Suspense } from "react";
import { TitleStar } from "./shell/Stars";
import { CopyLink } from "./url/UrlText";

/** A page's title with the star that keeps the page in the menu and the button that copies a link to it. Every page inside the frame uses this. */
export function PageTitle({ children, className = "", star = true }: { children: React.ReactNode; className?: string; star?: boolean }) {
  return <h1 className={`page ${className}`}>{children}{star && <><Suspense><TitleStar /></Suspense><CopyLink /></>}</h1>;
}
