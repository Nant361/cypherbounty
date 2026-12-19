"use client";
import { useState } from "react";
import { encodeFunctionData } from "viem";
import { useQuery } from "@tanstack/react-query";
import { LockKeyhole } from "lucide-react";
import Link from "next/link";
import { days, escrowAt, programPath, sandbox, token, tokenAbi } from "@shared/program";
import { useProject } from "@/lib/use-program";
import { ProgramSwitcher } from "./program-switcher";
import { TriagerApproval } from "./triager-approval";
import { chain } from "@shared/network";
import { withZama } from "@/lib/transactions";
import { AuthGate } from "./wallet";
import { CopyAddress, Dialog, Empty, Retry } from "./common";
import { Reveal, Transactions, useActions } from "./transactions";
import { Amount, RewardList, validAmount } from "./rewards";
import { ReportList, SponsorReviews } from "./reports";
import { PrepareTokens, Rotation } from "./escrow-tools";

function Funding() {
  const { program, run, busy, session } = useActions();
  const { owner, title, address } = session.project;
  const escrow = escrowAt(address);
  const [value,setValue] = useState("");
  const [wrapped,setWrapped] = useState("");
  const [max,setMax] = useState<string | null>(null);
  const [review,setReview] = useState(false);
  const operator = useQuery({
    queryKey: ["operator", address, session.account], refetchInterval: 15_000,
    queryFn: () => chain.readContract({ address: token, abi: tokenAbi, functionName: "isOperator",
      args: [owner, escrow.address] }),
  });
  function grant(active: boolean) {
    return run(active ? "Authorizing operator…" : "Revoking operator…", async () => ({
      to: token, data: encodeFunctionData({ abi: tokenAbi, functionName: "setOperator",
        args: [escrow.address, active ? Number((await chain.getBlock()).timestamp) + 1800 : 0] }),
    }), active ? undefined : "revoke");
  }
  const permitted = program.phase === "Draft" || program.phase === "Open";
  const finalizing = program.pending?.operation === "Deposit";
  return <>
    <Reveal label="Available balance" kind="available" />
    <Reveal label="Wallet balance" kind="balance" onValue={setMax}/>
    {operator.error ? <Retry retry={operator.refetch}/> : operator.isPending ? <p>Checking operator permission…</p> :
      <section className="panel stack">
        {permitted && !finalizing ? <>
          <h2>Add funds</h2>
          <p>You’ll need tBNB for gas. Each step requires a separate wallet confirmation.</p>
          <PrepareTokens onWrapped={setWrapped}/>
          {wrapped && <p className="hint" role="status">Wrapped {wrapped} cUSDCMock. You can reuse this amount in step 3.</p>}
        </> : finalizing ? <>
          <h2>Finish your deposit</h2>
          <p>The escrow received your request. Finalize the result once the proof is ready. You can revoke access now.</p>
          <a className="btn" href="#pending-operation">View pending deposit</a>
        </> : <h2>Deposits closed</h2>}
        <div className="step">
          {permitted && !finalizing && <span className="step-no">2</span>}
          <div className="grow"><h3>Operator permission</h3>
            <p>{operator.data ? "Access is active. Revoke it after the deposit." : permitted && !finalizing ?
              "Allow this escrow to transfer cUSDCMock from your wallet for 30 minutes." :
              "This escrow no longer has permission to transfer tokens from your wallet."}</p>
          </div>
          {operator.data ? <button type="button" className="btn secondary" disabled={busy} onClick={() => grant(false)}>Revoke</button> :
            permitted && !finalizing && <button type="button" className="btn secondary" disabled={busy || !!program.pending} onClick={() => grant(true)}>Authorize</button>}
        </div>
        {permitted && !finalizing && <>
          <div className="step"><span className="step-no">3</span><div className="grow">
            <h3>Deposit cUSDCMock</h3><p>Check the amount before your browser encrypts it with Zama.</p></div>
          </div>
          <Amount label="Amount" value={value} onChange={setValue} max={max}/>
          {wrapped && <button className="btn secondary" disabled={busy || value === wrapped}
            onClick={() => setValue(wrapped)}>Use wrapped amount</button>}
          {value && !validAmount(value) && <p role="alert">Enter a positive amount with up to six decimal places.</p>}
          <button className="btn" disabled={busy || !!program.pending || !operator.data || !validAmount(value)}
            onClick={() => setReview(true)}>Review deposit</button>
          <div className="step"><span className="step-no">4</span><div className="grow">
            <h3>Finalize the deposit</h3>
            <p>After the deposit request, confirm the proof in your wallet. You can return to this workspace to finish.</p>
          </div></div>
        </>}
      </section>}
    {permitted && <p className="hint"><LockKeyhole size={16}/>Use wrapped test tokens only. Direct transfers to the escrow do not fund the program.</p>}
    {permitted && review && <Dialog title="Review deposit" close={() => setReview(false)}>
      <p>Deposit {value} cUSDCMock into {title}. Check the escrow address before signing.</p>
      <CopyAddress value={escrow.address} full/>
      <button className="btn" disabled={busy || !operator.data || !!program.pending} onClick={async () => {
        setReview(false);
        const ok = await run("Encrypting deposit…", () => withZama(session, sdk => sdk.prepareFunding(value)));
        if (ok) {
          setValue("");
          setWrapped("");
          requestAnimationFrame(() => document.getElementById("pending-operation")?.focus());
        }
      }}>Deposit funds</button>
    </Dialog>}
  </>;
}

function Settings() {
  const { owner, triager, address, version } = useProject();
  const escrow = escrowAt(address);
  const { program, busy, run } = useActions();
  const [confirmation,setConfirmation] = useState<"closeIntake" | "refundAvailable" | null>(null);
  const close = confirmation === "closeIntake";
  const ready = program.phase === "Intake closed" && program.timestamp >= program.refundAfter;
  return <>
    <h2>Program settings</h2>
    <dl className="facts settings">
      <div><dt>Escrow</dt><dd><CopyAddress value={escrow.address}/></dd></div>
      <div><dt>Sponsor</dt><dd><CopyAddress value={owner}/></dd></div>
      <div><dt>Triager</dt><dd><CopyAddress value={triager}/></dd></div>
      <div><dt>Token</dt><dd><CopyAddress value={token}/></dd></div>
      <div><dt>Phase</dt><dd>{program.phase}</dd></div>
      <div><dt>Maximum reward</dt><dd>{program.cap} cUSDCMock</dd></div>
      <div><dt>Settlement window</dt><dd>{days(program.settlement)}</dd></div>
    </dl>
    {program.phase === "Open" ? <section className="panel stack"><h3>Close intake</h3>
      <p>New reports and deposits stop immediately. Existing reviews can continue for {days(program.settlement)}. This change is permanent.</p>
      <button className="btn secondary" disabled={busy || !!program.pending} onClick={() => setConfirmation("closeIntake")}>Review closure</button>
    </section> : program.phase === "Intake closed" ? <section className="panel stack"><h3>Return available funds</h3>
      <p>Refunds unlock on {new Date(program.refundAfter * 1000).toLocaleString("en-GB")}. Reserved rewards remain claimable.</p>
      <button className="btn secondary" disabled={!ready || busy || !!program.pending} onClick={() => setConfirmation("refundAvailable")}>Review refund</button>
    </section> : <p>{program.phase === "Draft" ? "Finalize a positive deposit to open the program." :
      "Reserved rewards remain claimable after the program settles."}</p>}
    {version === 2 ? <Rotation/> : <p>This original escrow has a fixed triager. New programs support two-step changes.</p>}
    {confirmation && <Dialog title={close ? "Close intake permanently?" : "Refund available funds?"}
      close={() => setConfirmation(null)}>
      <p>{close ? "This program cannot reopen after you confirm. Continue only after coordinating with the triager." :
        "The remaining unreserved amount will return to the sponsor wallet."}</p>
      <div className="row"><button className="btn secondary" onClick={() => setConfirmation(null)}>Cancel</button>
        <button className="btn danger" disabled={busy || !!program.pending} onClick={() => {
          setConfirmation(null);
          void run("Checking program state…", async () => ({ to: escrow.address,
            data: encodeFunctionData({ abi: escrow.abi, functionName: confirmation }) }));
        }}>{close ? "Close intake" : "Refund available"}</button></div>
    </Dialog>}
  </>;
}

function Sponsor() {
  const { session } = useActions();
  const tabs = ["Funding","Reviews","Rewards","Settings"];
  const storageKey = "cb-sponsor-tab:" + session.project.address + ":" + session.account;
  const [tab, setTab] = useState(() => {
    try {
      const current = sessionStorage.getItem(storageKey);
      if (current && tabs.includes(current)) return current;
    } catch { /* Workspace navigation also works without storage. */ }
    return "Funding";
  });
  const [rewardId, setRewardId] = useState<string>();
  function select(name: string, id?: string) {
    setRewardId(id);
    setTab(name);
    try { sessionStorage.setItem(storageKey, name); } catch {}
  }
  return <>
    <nav className="tabs" aria-label="Sponsor tools">
      {tabs.map(name => <button key={name} aria-pressed={name === tab}
        onClick={() => select(name)}>{name}</button>)}
    </nav>
    {session.project.address !== sandbox.address && ["Funding","Settings"].includes(tab) &&
      <TriagerApproval session={session} openReviews={tab === "Funding" ? () => select("Reviews") : undefined}/>}
    {tab === "Funding" ? <Funding/> : tab === "Reviews" ?
      <SponsorReviews session={session} onReviewReward={id => select("Rewards", id)}/> :
      tab === "Rewards" ? <RewardList session={session} sponsor selectedId={rewardId}/> : <Settings/>}
  </>;
}

export function Workspace() {
  const project = useProject();
  const { owner, triager, title } = project;
  return <div className="page narrow stack">
    <div className="between"><h1>Workspace</h1>
      <Link className="btn secondary" href="/programs/new">Create program</Link></div>
    <ProgramSwitcher page="workspace"/>
    <AuthGate>{session => session.account === project.nominee ? <Transactions session={session}>
      <Rotation nominee/></Transactions> : session.account === triager || session.account === owner ?
      <Transactions session={session}>
        <p>{title} · {session.account === owner ? "Sponsor" : "Triager"}</p>
        {session.account === owner ? <Sponsor/> : <ReportList session={session} inbox/>}
      </Transactions> :
      <Empty title="Researcher wallet" action={<Link className="btn" href={programPath(project,"reports")}>View my reports</Link>}>
        Only the sponsor and triager can manage this program. Choose a program you manage above or create one with this wallet.
      </Empty>}</AuthGate>
  </div>;
}
