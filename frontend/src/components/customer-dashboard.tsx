"use client";
import { useState, useEffect } from "react";
import { encodeFunctionData } from "viem";
import { useQuery } from "@tanstack/react-query";
import { LockKeyhole } from "lucide-react";
import { days, escrowAt, reviewOpen, sandbox, short, token, tokenAbi } from "@shared/program";
import { useProject } from "@/lib/use-program";
import { useReports } from "@/lib/use-reports";
import { useAwardSummary } from "@/lib/award-summary";
import { RoleLayout } from "./role-layout";
import { TriagerApproval } from "./triager-approval";
import { intake } from "./intake";
import { chain } from "@shared/network";
import { withZama } from "@/lib/transactions";
import { CopyAddress, Dialog, Retry } from "./common";
import { CopyPublic } from "./copy-public";
import { Reveal, useActions } from "./transactions";
import { Amount, ReservationDrafts, RewardList, validAmount } from "./rewards";
import { SponsorReviews } from "./reports";
import { PrepareTokens, Rotation } from "./escrow-tools";

const tabs = ["Overview", "Funding", "Reviews", "Rewards", "Triager", "Settings"] as const;
type Tab = typeof tabs[number];

function Allocations({ openRewards }: { openRewards: (id?: string) => void }) {
  const { session, program } = useActions();
  const reports = useReports(session, "funding");
  const summary = useAwardSummary(session.project.address, session.account, reports.error ? undefined : reports.data);
  if (reports.error || summary.error) return <Retry text="Could not verify reward allocations."
    retry={reports.error ? reports.refetch : summary.refetch}/>;
  if (!reports.data || !summary.data) return <p role="status">Checking reward allocations…</p>;
  const states = Object.entries(summary.data);
  const outstanding = states.filter(([, state]) => ["Eligible", "Needs revision", "Reserving"].includes(state));
  const waiting = states.filter(([, state]) => state === "Awaiting authorization").length;
  return <section className="stack-tight">
    <div className="between">
      <h2>Outstanding allocations</h2>
      <button type="button" className="link" onClick={() => openRewards()}>View all rewards</button>
    </div>
    {outstanding.length ? <ul className="items" aria-label="Outstanding allocations">
      {outstanding.map(([id, state]) => <li key={id}>
        <button type="button" className="item" onClick={() => openRewards(id)}>
          <span className="grow"><strong>Report {id.slice(0,8)}</strong><small>{state}</small></span>
          {program.pending || state === "Reserving" ? "View reward" : state === "Needs revision" ? "Revise amount" : "Set amount"}
        </button>
      </li>)}
    </ul> : <p>No outstanding allocations. Check back when the triager authorizes a reward.</p>}
    {waiting > 0 && <small>{waiting} {waiting === 1 ? "report needs" : "reports need"} triager authorization.</small>}
  </section>;
}

function Overview({ select }: { select: (tab: Tab, id?: string) => void }) {
  const { program, session: { project } } = useActions();
  const status = intake(program, project);
  const draft = program.phase === "Draft";
  const closed = program.phase === "Intake closed";
  const reserving = reviewOpen(program);
  return <>
    <section className="stack-tight">
      <div className="between">
        <h2>{draft ? "Program setup" : "Program overview"}</h2>
        <span className={status ? "status" : "status positive"}>{status?.label ?? "Accepting reports"}</span>
      </div>
      <p>Maximum reward {program.cap} cUSDCMock · Settlement window {days(program.settlement)}</p>
      {program.pending ? <div className="row">
        <a className="link" href="#pending-operation">View pending {program.pending.operation.toLowerCase()}</a>
      </div> : draft ? <>
        <p>Finalize your first deposit to open the escrow. The triager also needs a report key before submissions can begin.</p>
        <div className="row"><button type="button" className="btn" onClick={() => select("Funding")}>Fund program</button></div>
      </> : closed && reserving ? <Countdown key={program.timestamp} seconds={program.refundAfter - program.timestamp}/> :
        closed ? <div className="between">
          <p>The reservation window has ended. You can return unreserved funds to your wallet.</p>
          <button type="button" className="btn" onClick={() => select("Settings")}>View refund</button>
        </div> : program.phase === "Settled" ? <div className="between">
          <p>Researchers can still claim reserved rewards.</p>
          <button type="button" className="link" onClick={() => select("Rewards")}>Review payments</button>
        </div> : status && <p>{program.keyRegistered ?
          "Check the triager’s fingerprint and approve the report key to start accepting submissions." :
          "Ask the triager to register a report key before researchers can submit."}</p>}
    </section>
    {reserving && <Allocations openRewards={id => select("Rewards", id)}/>}
    <section className="between divided">
      <div className="stack-tight">
        <h3>Triager</h3>
        <code>{short(project.triager)}</code>
        {project.nominee && <p>Awaiting acceptance from <code>{short(project.nominee)}</code></p>}
      </div>
      <button type="button" className="btn secondary" onClick={() => select("Triager")}>Manage triager</button>
    </section>
  </>;
}

function Assignment() {
  const project = useProject();
  return project.version === 2 ? <Rotation/> : <p>This original escrow has a fixed triager. New programs support two-step changes.</p>;
}

function Triager() {
  const { session } = useActions();
  const { project } = session;
  return <>
    <div className="stack-tight">
      <h2>Assigned triager</h2>
      <CopyAddress value={project.triager} full/>
    </div>
    {project.address === sandbox.address ? <div className="stack-tight">
      <p>Share the workspace link so the triager can register a report key and review submissions.</p>
      <div className="row"><CopyPublic project={project}/></div>
    </div> : <TriagerApproval session={session}/>}
    <Assignment/>
  </>;
}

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

function Countdown({ seconds }: { seconds: number }) {
  const [remaining,setRemaining] = useState(seconds);
  useEffect(()=>{
    const end = Date.now() + seconds * 1000;
    const timer = setInterval(()=>{
      const left = Math.max(0,Math.ceil((end-Date.now())/1000));
      setRemaining(left);
      if (!left) clearInterval(timer);
    },1000);
    return ()=>clearInterval(timer);
  },[seconds]);
  const digits = (n:number) => String(Math.floor(n)).padStart(2,"0");
  return <small>{remaining > 0 ?
    "Time left to reserve · " + digits(remaining/3600) + ":" + digits(remaining/60%60) + ":" + digits(remaining%60) :
    "Waiting for the chain to confirm the deadline."}</small>;
}

function Settings({openRewards}: {openRewards:()=>void}) {
  const { owner, triager, address, title } = useProject();
  const escrow = escrowAt(address);
  const { program, busy, run, session } = useActions();
  const [confirmation,setConfirmation] = useState<"closeIntake" | "refundAvailable" | null>(null);
  const close = confirmation === "closeIntake";
  const ready = program.phase === "Intake closed" && program.timestamp >= program.refundAfter;
  const reports = useReports(session,"funding",!!confirmation);
  const summary = useAwardSummary(address,session.account,confirmation && !reports.error ? reports.data : undefined);
  const unknown = !!reports.error || !!summary.error;
  const checking = !unknown && (reports.isFetching || summary.isPending || summary.isFetching);
  const pending = Object.values(summary.data ?? {}).filter(state =>
    ["Awaiting authorization","Eligible","Needs revision","Reserving"].includes(state)).length;
  return <>
    <h2>Program settings</h2>
    <dl className="facts settings">
      <div><dt>Escrow</dt><dd><CopyAddress value={escrow.address}/></dd></div>
      <div><dt>Customer</dt><dd><CopyAddress value={owner}/></dd></div>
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
      <p>Reservation deadline · {new Date(program.refundAfter * 1000).toLocaleString("en-GB",{timeZoneName:"short"})}.
        Reserved rewards remain claimable after the refund.</p>
      {ready ? <small>The refund is available now.</small> :
        <Countdown key={program.timestamp} seconds={program.refundAfter-program.timestamp}/>}
      <button className="btn secondary" disabled={!ready || busy || !!program.pending} onClick={() => setConfirmation("refundAvailable")}>Review refund</button>
    </section> : <p>{program.phase === "Draft" ? "Finalize a positive deposit to open the program." :
      "Reserved rewards remain claimable after the program settles."}</p>}
    <Assignment/>
    {confirmation && <Dialog title={close ? "Close intake permanently?" : "Refund available funds?"}
      close={() => setConfirmation(null)}>
      <strong>{title}</strong>
      <p>{close ? "This program cannot reopen. New reports and deposits stop immediately. You have " +
        days(program.settlement) + " to reserve rewards for existing reports." :
        "The remaining unreserved amount will return to the customer wallet."}</p>
      {unknown ? <p role="alert">Unreserved report count unknown. Check Rewards before continuing.</p> :
        checking ? <p role="status">Checking accepted reports and reservations…</p> :
          <p role="status">{pending} accepted {pending === 1 ? "report" : "reports"} without a confirmed reservation.
            {!close && " New reservations are closed."}</p>}
      <p>Reserved rewards remain claimable after settlement.</p>
      <button className="link" onClick={openRewards}>Review rewards</button>
      <div className="row"><button className="btn secondary" onClick={() => setConfirmation(null)}>Cancel</button>
        <button className="btn danger" disabled={busy || checking || !!program.pending ||
          (close ? program.phase !== "Open" : !ready)} onClick={() => {
          setConfirmation(null);
          void run("Checking program state…", async () => ({ to: escrow.address,
            data: encodeFunctionData({ abi: escrow.abi, functionName: confirmation }) }));
        }}>{close ? "Close intake" : "Refund available"}</button></div>
    </Dialog>}
  </>;
}

export function CustomerDashboard({ legacy }: { legacy: boolean }) {
  const { session } = useActions();
  const storageKey = (legacy ? "cb-sponsor-tab:" : "cb-sponsor-home:") + session.project.address + ":" + session.account;
  const [tab, setTab] = useState<Tab>(() => {
    try {
      const current = sessionStorage.getItem(storageKey);
      const stored = tabs.find(name => name === current);
      if (stored) return stored;
    } catch { /* Workspace navigation also works without storage. */ }
    return legacy ? "Funding" : "Overview";
  });
  const [rewardId, setRewardId] = useState<string>();
  const [amounts,setAmounts] = useState<Record<string,string>>({});
  function update(id:string,amount:string) {
    setAmounts(previous=>({...previous,[id]:amount}));
  }
  function select(name: Tab, id?: string) {
    if (name === "Rewards") setRewardId(id);
    setTab(name);
    try { sessionStorage.setItem(storageKey, name); } catch {}
  }
  return <RoleLayout label="Customer tools" items={tabs.map(name => ({
    label: name, active: name === tab, onClick: () => select(name, rewardId),
  }))}>
    {session.project.address !== sandbox.address && ["Funding","Settings"].includes(tab) &&
      <TriagerApproval session={session} openReviews={tab === "Funding" ? () => select("Reviews") : undefined}/>}
    {tab === "Overview" ? <Overview select={select}/> : tab === "Triager" ? <Triager/> :
      tab === "Funding" ? <Funding/> : tab === "Reviews" ?
      <SponsorReviews session={session} onLock={()=>{ setAmounts({}); setRewardId(undefined); }}
        onReviewReward={(id,amount)=>{
          if (amount && amounts[id] && amounts[id] !== amount && !window.confirm("Replace your amount with the suggested reward?")) return;
          if (amount) update(id,amount);
          select("Rewards", id);
        }}/> :
      tab === "Rewards" ? <ReservationDrafts.Provider value={{amounts,update}}>
        <RewardList session={session} sponsor selectedId={rewardId} onShowAll={()=>setRewardId(undefined)}/>
      </ReservationDrafts.Provider> : <Settings openRewards={() => select("Rewards")}/>}
  </RoleLayout>;
}
