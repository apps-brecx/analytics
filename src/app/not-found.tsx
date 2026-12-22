// An address that doesn't exist, or a record that is gone: the same box as every other message, with a way back.
import Link from "next/link";

export default function NotFound() {
  return (
    <main className="mx-auto max-w-md p-8">
      <section className="card p-4">
        <h1 className="section">This page isn&apos;t here</h1>
        <p className="muted my-3 text-sm">The address may be old, or what it showed was deleted.</p>
        <Link className="btn btn-primary" href="/">Go to Home</Link>
      </section>
    </main>
  );
}
