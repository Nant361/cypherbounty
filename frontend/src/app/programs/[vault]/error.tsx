"use client";
import Link from "next/link";

export default function ProgramError({ retry }: { retry: () => void }) {
  return <div className="page narrow stack">
    <h1>Program unavailable</h1>
    <p role="alert">We couldn’t load the program registry. Try again in a moment.</p>
    <div className="row"><button className="btn" onClick={retry}>Retry</button>
      <Link className="btn secondary" href="/programs">All programs</Link></div>
  </div>;
}
