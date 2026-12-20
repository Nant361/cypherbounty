"use client";

import { useState } from "react";
import { LockKeyhole } from "lucide-react";
import trace from "@chain/demo-v2.json";
import privacy from "@chain/privacy-v2.json";
import { parseAmount } from "@chain/src/input";
import { checkRequest } from "@/lib/preview";
import { statuses } from "@shared/program";
import styles from "./playground.module.css";

const { cases, permissions } = privacy;
const roles = { outsider:"Public", owner:"Customer", triager:"Triager", researcher:"Researcher" };
type Role = keyof typeof roles;
const readers = Object.keys(roles) as Role[];
const fields = {
  budget:"Available budget", reward:"Reserved reward", paid:"Payout", earnings:"Opt-in earnings",
  report:"Report and evidence", recommendation:"Suggested reward",
};
type Field = keyof typeof fields;

function simulate(input: string) {
  try { return checkRequest(input); } catch { return null; }
}

export function Playground() {
  const [input,setInput] = useState(String(trace.requested));
  const [role,setRole] = useState<Role>("outsider");
  const trial = simulate(input);
  const fixture = cases.find(entry=>entry.amount === trial?.amount);
  const result = fixture ?? trial;
  const approved = result?.status === 4;
  const aboveCap = result && parseAmount(result.amount) > parseAmount(String(trace.cap));
  const privateValues = {
    budget: result && result.remaining + " cUSDCMock",
    reward: approved ? result?.amount + " cUSDCMock" : "None reserved",
    report: "Readable",
    recommendation: "10 cUSDCMock",
  };
  return <section className={styles.trial} aria-label="Reward simulation">
    <div className={styles.inputs}>
      <h2>Test a reservation</h2>
      <p>The customer has {trace.before} cUSDCMock left. The public limit is {trace.cap} per reward.</p>
      <label htmlFor="request">Requested reward in cUSDCMock</label>
      <input id="request" inputMode="decimal" value={input} autoComplete="off" maxLength={24}
        onChange={event=>setInput(event.target.value)} aria-invalid={!result} aria-describedby="trial-note"/>
      <div role="group" aria-label="Contract examples" className={styles.examples}>
        {cases.map(item=><button key={item.amount} type="button" aria-pressed={fixture === item}
          onClick={()=>setInput(item.amount)}>{item.amount}</button>)}
      </div>
      <div aria-live="polite" aria-atomic="true" id="trial-note" className={styles.result}>
        {result ? <>
          <strong className={approved ? styles.allowed : styles.declined}>{approved ? "Approved" : "Declined"}</strong>
          <p>{approved ? "The reward fits both limits." : aboveCap ? "This exceeds the public limit." :
            "This fits the public limit but exceeds the private balance."} {result.remaining} cUSDCMock remains available.</p>
          <small>{fixture ? "Recorded V2 contract test" : "Browser calculation using the V2 rules"}</small>
        </> : <p>Enter a positive amount with up to six decimal places, such as 0.25.</p>}
      </div>
    </div>
    <div className={styles.view}>
      <h2>Who can see the result?</h2>
      <div role="group" aria-label="View reservation as" className={styles.tabs}>
        {readers.map(id=><button type="button" key={id} onClick={()=>setRole(id)}
          aria-pressed={role===id}>{roles[id]}</button>)}
      </div>
      <dl aria-label={roles[role]+" view"} aria-live="polite">
        <div><dt>Public status</dt><dd>{result ? statuses[result.status] : "Awaiting input"}</dd></div>
        {(Object.keys(privateValues) as (keyof typeof privateValues)[]).map(field=>
          <div key={field}><dt>{fields[field]}</dt><dd>
            {!result ? "–" : permissions[field].includes(role) ? privateValues[field] :
              <span><LockKeyhole size={14} aria-hidden/>Private</span>}
          </dd></div>)}
      </dl>
      <p>{role === "outsider" ? "The public sees the outcome, wallet addresses and timing. The reason for a decline stays private." :
        role === "owner" ? "The customer sets the amount and is the only one who can read the remaining budget." :
        role === "triager" ? "The triager suggests 10 in this example. They cannot read the customer’s final amount." :
        "The researcher can read the reward after the escrow reserves it."}</p>
    </div>
  </section>;
}

export function AccessChecks() {
  return <section className={styles.audit} id="access" tabIndex={-1} aria-labelledby="access-title">
    <h2 id="access-title">Decryption tests</h2>
    <p>These local tests cover a 10 cUSDCMock payout and the researcher’s decision to record it.
      Public represents an unrelated wallet. Changing the trial above leaves this record intact.</p>
    <table>
      <thead><tr><th scope="col">Private data</th>{readers.map(id=><th scope="col" key={id}>{roles[id]}</th>)}</tr></thead>
      <tbody>{(Object.keys(fields) as Field[]).map(field=>
        <tr key={field}><th scope="row">{fields[field]}<small>{field==="report" || field==="recommendation" ?
          "OpenPGP" : "FHEVM simulator"}</small></th>
          {readers.map(id=>{
            const allowed = permissions[field].includes(id);
            return <td key={id} className={allowed ? styles.allowed : undefined}>
              <span aria-hidden="true">{roles[id]}</span>{allowed ? "Allowed" : "Denied"}
            </td>;
          })}
        </tr>)}</tbody>
    </table>
    <p>Run <code>npm run test:privacy</code> from the repository to reproduce all four reservations and the access checks.
      The contract tests expect a specific permission error. Message tests check the recipient keys and try decryption.
      A service timeout cannot count as a denial.</p>
  </section>;
}
