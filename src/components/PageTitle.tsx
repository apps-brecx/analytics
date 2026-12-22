import { Suspense } from "react";
import { TitleStar } from "./shell/Stars";

/** A page's title with the star that keeps the page in the menu. Every page inside the frame uses this. */
export function PageTitle({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <h1 className={`page ${className}`}>{children}<Suspense><TitleStar /></Suspense></h1>;
}
