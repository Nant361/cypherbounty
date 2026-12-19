import { days, reviewOpen, type Award, type Program, type Project } from "@shared/program";
import styles from "./payment-progress.module.css";

export function RewardTerms({ project }: { project: Project }) {
  return <div className="stack-tight">
    <strong>What you’re signing</strong>
    <p className="subtle">For 30 days, the triager can authorize this wallet for this report.
      Authorization makes your wallet and reward reference public. Your signature grants no token approval.</p>
    <p className="subtle">Acceptance does not guarantee payment. The sponsor chooses the amount up to {project.cap} cUSDCMock
      and has {days(project.settlement)} after intake closes to reserve it. Reserved funds remain claimable after settlement.</p>
  </div>;
}

const steps = ["Authorize", "Reserve", "Confirm reserve", "Claim", "Confirm claim"];
const nextStep = {
  "Awaiting authorization": 0, Eligible: 1, Reserving: 2, "Needs revision": 1,
  Reserved: 3, Paying: 4, Paid: 5, Reconcile: 3,
} satisfies Record<Award["state"], number>;
type Role = "sponsor" | "triager" | "researcher";

function guidance(state: Award["state"], role: Role, v2: boolean) {
  switch (state) {
    case "Awaiting authorization": return role === "triager"
      ? "Authorize the recipient wallet. The sponsor chooses whether to reserve funds."
      : "The triager must authorize the recipient wallet before the sponsor can reserve funds.";
    case "Eligible": return role === "sponsor"
      ? "Choose an amount to reserve for this wallet. The contract checks your private budget."
      : "The sponsor decides whether to reserve a reward. Eligibility does not guarantee payment.";
    case "Needs revision": return role === "sponsor"
      ? "No funds were reserved. Check the available balance and revise the amount for this reward."
      : "No funds were reserved. The sponsor can revise the amount for this reward.";
    case "Reserving": return "The sponsor can finalize the reservation once Zama returns the proof.";
    case "Reserved": return role === "researcher"
      ? "Your reward is set aside. You can claim it even after the program settles."
      : "Funds are set aside. The researcher can claim them even after the program settles.";
    case "Paying": return "The researcher can finalize the claim once Zama returns the proof. Avoid submitting another claim.";
    case "Reconcile": return v2
      ? "Partial payment confirmed. The researcher can claim only the unpaid remainder."
      : "Partial payment. Contact the program sponsor before taking further action.";
    case "Paid": return "The escrow confirmed the full transfer to the researcher’s wallet.";
  }
}

export function PaymentProgress({ award, program, project, role, expired }: {
  award: Award; program: Program; project: Project; role: Role; expired?: boolean;
}) {
  const step = nextStep[award.state];
  const ended = step < 2 && !reviewOpen(program);
  const missingConsent = step === 0 && expired;
  const blocked = award.state === "Reconcile" && project.version !== 2;
  const pending = program.pending?.award === award.id && (step === 2 || step === 4);
  return <div className="stack-tight">
    <ol className={styles.steps} aria-label="Payment progress">
      {steps.map((label, index) => <li key={label} data-done={index < step}
        aria-current={index === step && !ended && !blocked ? "step" : undefined}>
        <span aria-hidden="true">{index < step ? "✓" : index + 1}</span>
        {label}{index < step && <span className={styles.srOnly}> complete</span>}
      </li>)}
    </ol>
    <p role={blocked ? "alert" : "status"}>{ended
      ? "The reservation window has ended. No funds were reserved for this report."
      : missingConsent ? "The researcher must renew consent in My reports before authorization."
      : guidance(award.state, role, project.version === 2)}</p>
    {!ended && step < 2 && program.phase === "Intake closed" && <small>
      The sponsor must reserve funds before {new Date(program.refundAfter * 1000).toLocaleString("en-GB", { timeZoneName: "short" })}.
    </small>}
    {pending && <a className={styles.jump + " link"} href="#pending-operation">View pending operation</a>}
  </div>;
}
