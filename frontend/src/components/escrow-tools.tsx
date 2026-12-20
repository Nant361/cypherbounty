"use client";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { encodeFunctionData, getAddress, isAddress, zeroAddress, type Address, type Hex } from "viem";
import { parseAmount } from "@chain/src/input";
import { chain } from "@shared/network";
import { display, escrowAt, short, token } from "@shared/program";
import { wrappingCall, wrappingState } from "@/lib/wrapping";
import { CopyAddress, Dialog, Retry } from "./common";
import { CopyPublic } from "./copy-public";
import { useActions } from "./transactions";

export function PrepareTokens({ onWrapped }: { onWrapped: (amount: string) => void }) {
  const [open,setOpen] = useState(false);
  const [value,setValue] = useState("");
  const { session, busy, run, program } = useActions();
  const { account,project } = session;
  const query = useQuery({
    queryKey: ["wrapping",project.address,account], enabled: open,
    queryFn: () => wrappingState(account),refetchInterval: 30_000,
  });
  let amount = 0n;
  try { amount = parseAmount(value); } catch { /* The field may be incomplete. */ }
  const valid = amount > 0n && amount <= 10_000_000n;
  const prepare = (action: "mint" | "approve" | "wrap", request = amount) =>
    run("Checking test tokens…", async () => wrappingCall(action,account,request));
  const { balance = 0n, allowance = 0n } = query.data ?? {};
  const missing = amount > balance ? amount - balance : 0n;
  const clear = allowance > 0n && allowance !== amount;
  const ready = valid && missing === 0n && amount === allowance;
  async function wrap() {
    if (!ready || !await prepare("wrap")) return;
    onWrapped(display(amount));
    setValue("");
    setOpen(false);
  }
  return <section className="stack-tight">
    <div className="step"><span className="step-no">1</span><div className="grow">
      <h3>Get cUSDCMock</h3>
      <p>Already have wrapped tokens? Go to step 2. Otherwise, mint, approve and wrap test tokens here.</p>
    </div></div>
    <button className="link setup-toggle" aria-expanded={open} disabled={busy || !!program.pending}
      onClick={() => setOpen(!open)}>
      {open ? "Hide test token setup" : "Prepare test tokens"}</button>
    {open && <div className="stack">
      <p>Mint, approval and wrap amounts are public on BSC Testnet. You receive one cUSDCMock per USDCMock.</p>
      {query.error ? <Retry retry={query.refetch} text="Could not verify the mock token or its wrapper."/> :
        !query.data ? <p role="status">Checking USDCMock…</p> :
        <fieldset className="stack" disabled={busy || !!program.pending || query.isFetching}>
          <dl className="facts settings">
            <div><dt>USDCMock balance</dt><dd>{display(query.data.balance)}</dd></div>
            <div><dt>Wrapper allowance</dt><dd>{display(query.data.allowance)}</dd></div>
          </dl>
          <label>Test amount (USDCMock)<input inputMode="decimal" autoComplete="off" value={value}
            maxLength={10} placeholder="0.00" onChange={e => setValue(e.target.value)}/>
            <small>Up to 10 tokens per transaction. Each step needs wallet confirmation.</small></label>
          {!!value && !valid && <p role="alert">Enter an amount above zero and up to 10 with at most six decimals.</p>}
          {clear && allowance <= 10_000_000n && <button type="button" className="link setup-toggle"
            onClick={() => setValue(display(allowance))}>Use approved amount</button>}
          {valid && <p role="status">{missing > 0n ? "Mint the remaining " + display(missing) + " USDCMock." :
            clear ? "Clear the previous allowance before approving a different amount." :
            ready ? "Balance and approval confirmed. You can wrap now." :
            "Your balance covers this amount. Approve the wrapper to use " + display(amount) + " USDCMock."}</p>}
          {clear && (!valid || missing === 0n) ?
            <button className="btn secondary" onClick={() => prepare("approve",0n)}>Clear allowance</button> :
            missing > 0n || !valid ?
              <button className="btn" disabled={!valid} onClick={() => prepare("mint",missing)}>Mint test tokens</button> :
              ready ? <button className="btn" onClick={wrap}>Wrap tokens</button> :
                <button className="btn" onClick={() => prepare("approve")}>Approve wrap</button>}
        </fieldset>}
    </div>}
  </section>;
}

export function Rotation({ nominee }: { nominee?: boolean }) {
  const { session, program, busy, run } = useActions();
  const { project } = session;
  const [candidate,setCandidate] = useState("");
  const [confirm,setConfirm] = useState<Address>();
  const escrow = escrowAt(project.address);
  const disabled = busy || !!program.pending;
  const address = isAddress(candidate.trim()) ? getAddress(candidate.trim()) : undefined;
  const valid = address && ![zeroAddress,project.owner,project.triager,project.address,token].includes(address);
  if (nominee) return <section className="panel stack">
    <h2>Triager invitation</h2>
    <p>The customer nominated this wallet. Accepting ends the current triager’s inbox access. Register your key for approval after you accept.</p>
    <CopyAddress value={session.account} full/>
    <button className="btn" disabled={disabled} onClick={() => run("Checking invitation…",async () => ({
      to: project.address, data: encodeFunctionData({abi:escrow.abi,functionName:"acceptTriage"}),
    }))}>Accept triager role</button>
  </section>;
  return <section className="panel stack">
    <div><h3>Change triager</h3>
      <p>Version {project.triagerEpoch} of the assignment is active. The current triager keeps access until the next wallet accepts.</p></div>
    {project.nominee ? <>
      <div className="stack-tight"><strong>Awaiting acceptance</strong><CopyAddress value={project.nominee} full/></div>
      <p>Ask this wallet to open the program workspace to accept the role.</p>
      <div className="row"><CopyPublic project={project}/></div>
      <button className="btn secondary" disabled={disabled} onClick={() => setConfirm(zeroAddress)}>Cancel nomination</button>
    </> : <>
      <label>New triager wallet<input value={candidate} autoComplete="off" spellCheck={false} maxLength={42}
        placeholder="0x…" onChange={e=>setCandidate(e.target.value)}/></label>
      {!!candidate && !valid && <p role="alert">Choose a wallet address that differs from the customer, current triager, token and escrow addresses.</p>}
      <button className="btn secondary" disabled={disabled || !valid} onClick={() => setConfirm(address)}>Review nomination</button>
    </>}
    {confirm && <Dialog title={confirm === zeroAddress ? "Cancel nomination?" : "Nominate this wallet?"}
      close={() => setConfirm(undefined)}>
      {confirm !== zeroAddress ? <>
        <CopyAddress value={confirm} full/>
        <p>After acceptance, approve the new report key. Researchers decide whether to share old reports again.
          Previously downloaded copies cannot be revoked.</p>
      </> : <p>The current triager keeps the role. The invitation will expire immediately.</p>}
      <button className="btn" disabled={disabled} onClick={async () => {
        setConfirm(undefined);
        if (await run("Checking assignment…",async () => ({to:project.address,data:encodeFunctionData({
          abi:escrow.abi,functionName:"nominateTriager",args:[confirm],
        })}))) setCandidate("");
      }}>{confirm === zeroAddress ? "Confirm cancellation" : "Nominate triager"}</button>
    </Dialog>}
  </section>;
}

export function Reputation({ id }: { id: Hex }) {
  const { session,program,run,busy } = useActions();
  const [show,setShow] = useState(false);
  const escrow = escrowAt(session.project.address);
  const recorded = useQuery({
    queryKey: ["reputation",escrow.address,id],
    queryFn: () => chain.readContract({...escrow,functionName:"reputationRecorded",args:[id]}),
  });
  if (recorded.error) return <Retry retry={recorded.refetch} text="Could not check the reputation record."/>;
  if (recorded.data === undefined) return <p>Checking reputation…</p>;
  if (recorded.data) return <p>Included in your private earnings for this program.</p>;
  return <>
    <button className="btn secondary" disabled={busy || !!program.pending} onClick={()=>setShow(true)}>Add to private reputation</button>
    {show && <Dialog title="Count this payout?" close={()=>setShow(false)}>
      <p>Reward <code>{short(id)}</code> will count once toward your encrypted earnings for this program.
        Your wallet and participation are public. Only your wallet can reveal the total.</p>
      <p>This choice is permanent. It has no effect on your payment.</p>
      <button className="btn" disabled={busy || !!program.pending} onClick={()=>{
        setShow(false);
        void run("Checking the paid reward…",async()=>({to:escrow.address,
          data:encodeFunctionData({abi:escrow.abi,functionName:"recordReputation",args:[id]})}));
      }}>Include payout</button>
    </Dialog>}
  </>;
}
