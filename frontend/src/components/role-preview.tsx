"use client";

import Link from "next/link";
import { ArrowUpRight, LockKeyhole, Check } from "lucide-react";
import { useState } from "react";
import relay from "@chain/deployments/bsc-release.json";
import { explorer, short } from "@shared/program";
import styles from "@/app/overview.module.css";

const roles = {
  Public: "Anyone can check the wallet addresses, timing and payment status. Minting and wrapping test tokens also reveal those amounts.",
  Sponsor: "The sponsor checks the remaining budget, reads the triager’s recommendation and sets the reward. The technical report stays private.",
  Triager: "The assigned triager reads the report and suggests a reward. That suggestion is separate from the amount the sponsor reserves.",
  Researcher: "The author reads their report and can reveal their reward once reserved. Only they can read the total of payouts they choose to record.",
};
type Role = keyof typeof roles;
const readers = Object.keys(roles) as Role[];

function Field({ label, value }: { label: string; value: string | false }) {
  return <div><dt>{label}</dt><dd>{value ?
    <span className={styles.visible}><Check size={15} aria-hidden/>{value}</span> :
    <span className={styles.masked}><LockKeyhole size={14} aria-hidden/>Private</span>}</dd></div>;
}

export function RolePreview() {
  const [role, setRole] = useState<Role>("Public");
  const sponsor = role === "Sponsor", researcher = role === "Researcher", triager = role === "Triager";
  return <section id="privacy" className={styles.privacy} aria-labelledby="privacy-title">
    <div className={styles.compare}>
      <h2 id="privacy-title">Who can see what?</h2>
      <p>Switch roles to compare access to the same payout.</p>
      <div className={styles.roles} role="group" aria-label="View payout as">
        {readers.map(person => <button key={person} aria-pressed={role === person} onClick={() => setRole(person)}>
          {person}
        </button>)}
      </div>
      <p aria-live="polite" className={styles.reason}>{roles[role]}</p>
      <div><Link href="/demo/playground#access" className="link">Inspect decryption tests</Link></div>
      <Link href="/demo#receipts" className="link">Check testnet receipts <ArrowUpRight size={16} aria-hidden/></Link>
    </div>
    <div className={styles.receipt}>
      <div className={styles.head}>
        <h3>Relay V2</h3>
        <a className="link" href={explorer+"/tx/"+relay.transactions.finalizeClaim}
          aria-label={short(relay.transactions.finalizeClaim) + " · Open Relay payout on BscScan"} target="_blank" rel="noopener noreferrer">
          <code>{short(relay.transactions.finalizeClaim)}</code><ArrowUpRight size={15} aria-hidden/>
        </a>
      </div>
      <p>Sample view after payout, before refund. Uses disclosed test values.</p>
      <dl aria-label={role + " access"}>
        <div><dt>Claim status</dt><dd className={styles.paid}>Paid</dd></div>
        <Field label="Bug report" value={(researcher || triager) && "Readable"}/>
        <Field label="Recommendation" value={(sponsor || triager) && "Readable"}/>
        <Field label="Available budget" value={sponsor && "4 cUSDCMock"}/>
        <Field label="Reward" value={(sponsor || researcher) && "1 cUSDCMock"}/>
        <Field label="Opt-in earnings" value={researcher && "1 cUSDCMock"}/>
      </dl>
    </div>
  </section>;
}
