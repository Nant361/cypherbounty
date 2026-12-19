"use client";

import { useState } from "react";
import { ArrowUpRight, Check } from "lucide-react";
import { api } from "@/lib/api";
import { examples, receipts, type ReceiptResult } from "@shared/demo";
import { explorer, short } from "@shared/program";
import styles from "@/app/demo/demo.module.css";

function Result({ row }: { row?: ReceiptResult }) {
  if (!row) return null;
  if (row.state === "mismatch") return <small className={styles.declined}>Receipt mismatch</small>;
  if (row.state !== "verified" || !row.block) return <small>Unavailable</small>;
  return <small className={styles.good}><Check size={15} aria-hidden/>Block {row.block}</small>;
}

export function TestnetReceipts() {
  const [results, setResults] = useState<ReceiptResult[]>([]);
  const [status, setStatus] = useState<"idle" | "checking" | "done" | "error">("idle");
  async function verify() {
    setStatus("checking");
    setResults([]);
    try {
      const records = await api<ReceiptResult[]>("demo/receipts");
      if (!Array.isArray(records) || records.length !== receipts.length || records.some((entry,i) =>
        entry.hash !== receipts[i].hash || !["verified","mismatch","unavailable"].includes(entry.state) ||
        (entry.state === "verified" && !/^[1-9][0-9]*$/.test(entry.block ?? "")))) {
        throw new Error("Unexpected receipt list");
      }
      setResults(records);
      setStatus("done");
    } catch { setStatus("error"); }
  }

  const count = results.filter(row => row.state === "verified" && row.block).length;
  const mismatch = results.some(row => row.state === "mismatch");
  const complete = count === receipts.length, busy = status === "checking";
  return <section id="receipts" className={styles.evidence} tabIndex={-1} aria-labelledby="receipts-title">
    <div className={styles.heading}>
      <div>
        <h2 id="receipts-title">Testnet receipts</h2>
        <p>Check the final outcomes on BSC Testnet or open each transaction on BscScan.
          The escrow publishes the result and keeps the amount encrypted.</p>
      </div>
      <button className="btn secondary" disabled={busy} onClick={verify}>
        {busy ? "Checking…" : status === "idle" ? "Verify receipts" : complete ? "Verify again" : "Retry verification"}
      </button>
    </div>
    <p role="status" className={styles.status}>
      {status === "idle" ? "Recorded examples. Live verification is optional." :
        busy ? "Checking escrow events and block hashes on chain 97…" :
        status === "error" ? "Could not verify the receipts. You can retry or open the transactions directly." :
        <>{count} of {receipts.length} receipts verified.{!complete && (mismatch ?
          " An event did not match. Check its transaction on BscScan." : " Some receipts are unavailable. Try again later.")}</>}
    </p>
    {examples.map(group => <div className={styles.group} key={group.address}>
      <div>
        <h3>{group.title}</h3>
        <a className="link" href={explorer+"/address/"+group.address} target="_blank" rel="noopener noreferrer"
          aria-label={short(group.address) + " · Open " + group.title + " escrow on BscScan"}>
          <code>{short(group.address)}</code><ArrowUpRight size={15} aria-hidden/></a>
      </div>
      <ul aria-label={group.title + " BscScan transactions"}>
        {group.receipts.map(receipt => <li key={receipt.hash}>
          <a href={explorer+"/tx/"+receipt.hash} target="_blank" rel="noopener noreferrer">
            <span>{receipt.label}</span>
            <Result row={results.find(row => row.hash === receipt.hash)}/>
            <span><code>{short(receipt.hash)}</code><ArrowUpRight size={15} aria-hidden/></span>
          </a>
        </li>)}
      </ul>
    </div>)}
  </section>;
}
