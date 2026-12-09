"use client";
import { useFormStatus } from "react-dom";

export function SubmitButton({ label, pending }: { label: string; pending: string }) {
  const s = useFormStatus();
  return (
    <button type="submit" disabled={s.pending} className="btn btn-primary disabled:opacity-60">
      {s.pending ? pending : label}
    </button>
  );
}
