import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { Walkthrough } from "@/components/walkthrough";
import { TestnetReceipts } from "@/components/testnet-receipts";
import styles from "./demo.module.css";

export const metadata = {
  title: "Guided demo",
  description: "Follow an encrypted reward from a declined reservation to a paid claim. Check public receipts on BSC Testnet.",
};

export default function Demo() {
  return <div className={styles.guide}>
    <Link href="/" className="back"><ArrowLeft size={17} aria-hidden/>Overview</Link>
    <h1>Guided demo</h1>
    <div className={"between " + styles.subtitle}>
      <p>Replay a local V2 contract test with synthetic values. No wallet or gas required.</p>
      <Link href="/demo/playground" className="btn secondary">Try the privacy playground</Link>
    </div>
    <Walkthrough/>
    <TestnetReceipts/>
    <div className={styles.more}>
      <Link href="/#privacy" className="link">Compare role access</Link>
      <Link href="/programs" prefetch={false} className="btn secondary">Browse programs</Link>
    </div>
  </div>;
}
