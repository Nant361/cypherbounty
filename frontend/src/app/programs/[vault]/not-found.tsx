import Link from "next/link";

export default function UnknownProgram() {
  return <div className="page narrow stack">
    <h1>Program not found</h1>
    <p>Check the escrow address or choose a registered program.</p>
    <div><Link className="btn" href="/programs">All programs</Link></div>
  </div>;
}
