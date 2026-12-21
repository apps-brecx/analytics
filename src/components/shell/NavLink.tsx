"use client";
import Link from "next/link";
import type { ComponentProps } from "react";
import { useNavHref } from "@/lib/nav-memory";

/** A menu link that keeps the header filters and the page's own filters (see lib/nav-memory.ts). */
export function NavLink({ href, ...rest }: Omit<ComponentProps<typeof Link>, "href"> & { href: string }) {
  return <Link href={useNavHref(href)} {...rest} />;
}
