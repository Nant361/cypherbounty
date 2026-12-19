import Link from "next/link";
import { Back } from "@/components/common";
import { Playground, AccessChecks } from "@/components/playground";
import styles from "../demo.module.css";

export const metadata = {
  title: "Privacy playground",
  description: "Try a reward, compare what each role sees and inspect the local V2 decryption tests.",
};

export default function Page() {
  return <div className={styles.guide}>
    <Back href="/demo">Guided demo</Back>
    <h1>Privacy playground</h1>
    <p className={styles.subtitle}>Try a different reward for the same report. Each trial starts with the same
      synthetic budget. This browser simulation uses no wallet, gas or live encryption.</p>
    <Playground/>
    <AccessChecks/>
    <div className={styles.more}>
      <Link href="/demo#receipts" className="link">Check testnet receipts</Link>
      <Link href="/programs" prefetch={false} className="btn secondary">Browse programs</Link>
    </div>
  </div>;
}
