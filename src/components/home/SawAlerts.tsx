"use client";
import { useEffect } from "react";
import { sawAlerts } from "@/app/actions/menu";

/** On Home: the alerts showing here are no longer new, so the menu's red number starts again from now. */
export function SawAlerts() {
  useEffect(() => { sawAlerts().catch(() => { /* signed out meanwhile: the number just stays */ }); }, []);
  return null;
}
