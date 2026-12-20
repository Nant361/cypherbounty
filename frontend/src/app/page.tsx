import Image from "next/image";
import Link from "next/link";
import { RolePreview } from "@/components/role-preview";
import styles from "./overview.module.css";

export default function Home() {
  return <div className={styles.overview}>
    <section className={styles.hero} aria-labelledby="pitch">
      <div className={styles.intro}>
        <h1 id="pitch">Bug bounties with <span>private payouts.</span></h1>
        <p>Researchers send encrypted reports to the project’s triager.
          Customers set rewards that Zama checks against a private budget.
          Anyone can verify a payout on BSC Testnet without seeing the amount.</p>
        <div className={styles.actions}>
          <Link href="/programs" prefetch={false} className="btn">Explore bounties</Link>
          <Link href="/programs/new" prefetch={false} className="link">Create program</Link>
        </div>
      </div>
      <div className={styles.art}>
        <Image src="/escrow.png" alt="" fill sizes="(max-width: 760px) 135vw, (max-width: 1100px) 1200px, 1550px"
          loading="eager" fetchPriority="high" quality={90}/>
      </div>
    </section>
    <RolePreview/>
  </div>;
}
