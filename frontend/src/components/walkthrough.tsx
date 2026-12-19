"use client";

import { useRef, useState } from "react";
import { ArrowLeft, ArrowRight, RotateCcw } from "lucide-react";
import trace from "@chain/demo-v2.json";
import { statuses } from "@shared/program";
import styles from "@/app/demo/demo.module.css";

const token = (amount: number) => amount + " cUSDCMock";
const steps = [
  {
    label: "Funding", title: "A sponsor funds the escrow",
    description: "A previous report has already been paid. The public reward limit stays the same, even as the private balance falls.",
    facts: [["Deposit", token(trace.deposit)], ["First payout", token(trace.firstPaid)], ["Available to reserve", token(trace.before)]],
    note: "The sponsor can decrypt the remaining budget. The next researcher can see the public limit.",
    action: "Review the next report",
  },
  {
    label: "Review", title: "The triager approves a second report",
    description: "In the app, the researcher shares an encrypted report with the assigned triager. The sponsor gets a separate recommendation.",
    facts: [["Report contents", "Offchain"], ["Onchain authorization", "Eligible"], ["Reward limit", token(trace.cap)]],
    note: "An accepted report still needs a reservation. The sponsor now requests " + token(trace.requested) + ".",
    action: "Check " + token(trace.requested),
  },
  {
    label: "Budget check", title: "The request exceeds the budget",
    description: "The request fits under the public limit of " + token(trace.cap) + ". Zama compares it with the encrypted balance and the contract reserves zero.",
    facts: [["Requested", token(trace.requested)], ["Still available", token(trace.afterDecline)], ["Reservation", statuses[trace.declinedStatus]]],
    note: "The public sees only the decline. The test retries with 1 token to show the same award can still be paid. The sponsor sets the revised amount.",
    action: "Reserve " + token(trace.reserved),
  },
  {
    label: "Revision", title: "The smaller reward is reserved",
    description: "The revised amount passes both checks. The contract sets it aside and grants the researcher permission to read their reward.",
    facts: [["Revised amount", token(trace.reserved)], ["Available to reserve", token(trace.remaining)], ["Reservation", statuses[trace.reservedStatus]]],
    note: "The researcher can claim this reward even if the sponsor later withdraws unreserved funds.",
    action: "Claim " + token(trace.reserved),
  },
  {
    label: "Payout", title: "The researcher receives the reward",
    description: "The contract checks how much the token actually transferred. The signed result confirms payment without publishing the amount.",
    facts: [["Received by researcher", token(trace.paid)], ["Available to sponsor", token(trace.remaining)], ["Public claim status", statuses[trace.paidStatus]]],
    note: "This completes the local replay. The receipts below show separate transactions from Relay V2 and Sandbox V1 on BSC Testnet.",
    action: "View testnet receipts",
  },
];

export function Walkthrough() {
  const [index, setIndex] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const step = steps[index];
  function jump(next: number) {
    setIndex(next);
    requestAnimationFrame(() => heading.current?.focus());
  }
  return <section className={styles.replay} aria-label="Local V2 simulation">
    <div className={styles.steps}>
      <h2>V2 simulation</h2>
      <ol>
        {steps.map((item,i) => <li key={item.label}>
          <button type="button" aria-current={i === index ? "step" : undefined}
            onClick={() => jump(i)}><span>{i+1}</span> <span>{item.label}</span></button>
        </li>)}
      </ol>
      <a href="#receipts" className="link">Skip to receipts</a>
    </div>
    <div className={styles.stage}>
      <h2 tabIndex={-1} ref={heading}><small>Step {index + 1} of {steps.length} · Local replay</small>{step.title}</h2>
      <p>{step.description}</p>
      <dl>
        {step.facts.map(([name,value]) => <div key={name}>
          <dt>{name}</dt><dd className={value === "Needs revision" ? styles.declined :
            value === "Paid" || value === "Reserved" ? styles.good : undefined}>{value}</dd>
        </div>)}
      </dl>
      <p className={styles.note}>{step.note}</p>
      <div className={styles.controls}>
        {index > 0 && <button className="link" onClick={() => jump(index-1)}><ArrowLeft size={16} aria-hidden/>Back</button>}
        {index === steps.length - 1 ?
          <><button className="link" onClick={() => jump(0)}><RotateCcw size={15} aria-hidden/>Restart</button>
            <a href="#receipts" className="btn">{step.action}</a></> :
          <button className="btn" onClick={() => jump(index+1)}>{step.action}<ArrowRight size={16} aria-hidden/></button>}
      </div>
    </div>
  </section>;
}
