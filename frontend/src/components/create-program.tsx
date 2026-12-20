"use client";
import Link from "next/link";
import { useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowUpRight, CheckCircle2, FileText, LockKeyhole } from "lucide-react";
import type { Address, Hex } from "viem";
import { policyHash, policySchema } from "@shared/policy";
import { days, explorer, programPath, short, token, type Policy, type Project } from "@shared/program";
import { roleActions, rolePath } from "@/lib/roles";
import { errorLabel, Notice } from "@/lib/api";
import { rememberProgram } from "@/lib/program-memory";
import { useCatalog } from "@/lib/use-program";
import { deployProgram, estimateDeployment, finishDeployment, pendingKey, restoreDeployment,
  type PendingDeployment } from "@/lib/create-program";
import { Back, CopyAddress, Dialog } from "./common";
import { CopyPublic } from "./copy-public";
import { AuthGate, requireSessionRole, useIdentity } from "./wallet";
import { Amount } from "./rewards";
import { GasBalance } from "./gas-balance";

const emptyDraft = { title:"", description:"", scope:"", rules:"", cap:"", settlement:"2", triager:"" };
type Draft = typeof emptyDraft & { testWindow?: boolean; editedAt?: number };
type Field = keyof typeof emptyDraft;
type Review = { policy: Policy; cost: string; gas: bigint };
const subscribeHydration = () => () => {};

function draftKey(owner?: Address) {
  return "cb-policy:97:" + (owner ?? "guest");
}
function editDraft<T extends keyof Draft>(draft: Draft, field: T, value: Draft[T]): Draft {
  return { ...draft, [field]:value, editedAt:Date.now() };
}
function draftTime(draft: Draft) {
  return typeof draft.editedAt === "number" && Number.isFinite(new Date(draft.editedAt).getTime()) ?
    new Date(draft.editedAt).toLocaleString(undefined,{dateStyle:"medium",timeStyle:"short"}) : "Time unknown";
}
function draftLabel(draft: Draft) {
  return (draft.title.trim() || "Untitled") + " · " + draftTime(draft);
}
function savedDraft(owner?: Address): Draft | undefined {
  if (typeof window === "undefined") return;
  try {
    const stored = sessionStorage.getItem(draftKey(owner));
    if (stored) {
      const draft = JSON.parse(stored);
      if (Object.keys(emptyDraft).every(key => typeof draft[key] === "string")) {
        if (draft.settlement === "demo") return { ...draft, settlement: "2", testWindow: true };
        return { ...draft, testWindow: draft.testWindow === true };
      }
    }
  } catch { /* Draft storage is optional. */ }
}

function parseDraft(owner: Address, draft: Draft) {
  const days = Number(draft.settlement);
  return policySchema(owner).safeParse({
    version: 2, title: draft.title, description: draft.description, rules: draft.rules,
    cap: draft.cap, triager: draft.triager,
    scope: draft.scope.split(/\r?\n/).map(s => s.trim()).filter(Boolean),
    settlement: draft.testWindow ? 300 : Number.isInteger(days) ? days * 86400 : 0,
  });
}

function ReviewPolicy({ policy, owner }: { policy: Policy; owner: Address }) {
  return <section className="panel stack policy-review">
    <div><h2>{policy.title}</h2><p className="multiline">{policy.description}</p></div>
    <div><h3>In scope</h3><ul className="items project-scope">{policy.scope.map(item =>
      <li key={item}>{item}</li>)}</ul></div>
    <div><h3>Rules</h3><p className="multiline">{policy.rules}</p></div>
    <dl className="facts settings">
      <div><dt>Maximum reward</dt><dd>{policy.cap} cUSDCMock</dd></div>
      <div><dt>Settlement window</dt><dd>{days(policy.settlement)}</dd></div>
      <div><dt>Customer</dt><dd><code>{owner}</code></dd></div>
      <div><dt>Triager</dt><dd><code>{policy.triager}</code></dd></div>
      <div><dt>Reward token</dt><dd><CopyAddress value={token}/></dd></div>
      <div><dt>Policy hash</dt><dd><code>{policyHash(owner, policy)}</code></dd></div>
    </dl>
  </section>;
}

function Created({ project }: { project: Project }) {
  return <div className="page narrow stack">
    <Back href="/programs">All programs</Back>
    <h1>Program created</h1>
    <div className="panel stack">
      <div className="row"><CheckCircle2 size={19}/><h2>{project.title}</h2></div>
      <p>The escrow is registered on BSC Testnet.</p>
      <CopyAddress value={project.address} full/>
      <a className="link proof" target="_blank" rel="noreferrer" href={explorer + "/tx/" + project.deployHash}>
        View deployment on BscScan <ArrowUpRight size={16}/></a>
    </div>
    <div className="stack-tight">
      <h2>Invite your triager</h2>
      <p>Send the workspace link to <code>{short(project.triager)}</code> so they can register a report key.
        You can fund the escrow while you wait. Reports open once you approve the key and finalize a deposit.</p>
      <div className="row"><CopyPublic project={project}/></div>
    </div>
    <div className="end-actions">
      <Link href={programPath(project)} className="btn secondary">View program</Link>
      <Link href={rolePath(project,"customer")} className="btn">{roleActions.customer}</Link>
    </div>
  </div>;
}

export function CreateProgram() {
  const { account, wallet, signedIn, login } = useIdentity();
  const cache = useQueryClient();
  const registry = useCatalog();
  const [drafts,setDrafts] = useState(() => ({
    guest: savedDraft(), wallet: account ? savedDraft(account) : undefined,
  }));
  const [guest,setGuest] = useState(!!drafts.guest || !account);
  const draft: Draft = (guest ? drafts.guest : drafts.wallet) ?? emptyDraft;
  const [validate,setValidate] = useState(false);
  const [storageFailed,setStorageFailed] = useState(false);
  const parsed = account ? parseDraft(account,draft) : undefined;
  const errors: Partial<Record<Field,string>> = {};
  if (validate && parsed && !parsed.success) {
    for (const issue of parsed.error.issues) {
      const field = (issue.path[0] ?? "settlement") as Field;
      errors[field] ??= field === "settlement" ? "Enter a whole number from 1 to 365." : issue.message;
    }
  }
  const hydrated = useSyncExternalStore(subscribeHydration, () => true, () => false);
  const testWindow = hydrated && draft.testWindow === true;
  const [review,setReview] = useState<Review>();
  const [pending,setPending] = useState<PendingDeployment | undefined>(() => {
    try { return account ? restoreDeployment(account) : undefined; } catch { return; }
  });
  const [hash,setHash] = useState(pending?.hash ?? "");
  const [discard,setDiscard] = useState(false);
  const [discardDraft,setDiscardDraft] = useState(false);
  const [created,setCreated] = useState<Project>();
  const [busy,setBusy] = useState("");
  const [error,setError] = useState("");
  const lock = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  function top() {
    requestAnimationFrame(() => {
      heading.current?.focus({preventScroll:true});
      window.scrollTo({ top: 0 });
    });
  }
  function change<T extends keyof Draft>(field: T, value: Draft[T]) {
    const next = editDraft(draft,field,value);
    // Connecting a wallet remounts this page. Keep both drafts separate when they coexist.
    const keepGuest = !account || (guest && !!drafts.wallet);
    setDrafts(keepGuest ? { ...drafts, guest: next } : { wallet: next, guest: guest ? undefined : drafts.guest });
    setGuest(keepGuest);
    try {
      sessionStorage.setItem(draftKey(keepGuest ? undefined : account), JSON.stringify(next));
      if (guest && !keepGuest) sessionStorage.removeItem(draftKey());
      setStorageFailed(false);
    } catch { setStorageFailed(true); }
  }
  function removeDraft() {
    setDiscardDraft(false);
    try { sessionStorage.removeItem(draftKey(guest ? undefined : account)); }
    catch { setError("Couldn’t remove the draft. Check browser storage and try again."); return; }
    setDrafts(guest ? {guest:undefined,wallet:drafts.wallet} : {guest:drafts.guest,wallet:undefined});
    setGuest(!account || (!guest && !!drafts.guest));
    setError(""); setStorageFailed(false); setValidate(false);
    top();
  }
  function bind(field: Field) {
    return { name: field, value: draft[field],
      "aria-invalid": errors[field] ? true : undefined,
      "aria-describedby": errors[field] ? field + "-error" : undefined,
      onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => change(field, e.target.value) };
  }
  function feedback(field: Field) {
    return errors[field] && <small id={field + "-error"} role="alert">{errors[field]}</small>;
  }

  async function prepare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!account || !parsed || !signedIn || login !== "customer" || !wallet || lock.current || pending || review) return;
    setValidate(true);
    if (!parsed.success) {
      setError("");
      const form = event.currentTarget;
      requestAnimationFrame(() => form.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
      return;
    }
    lock.current = true;
    setBusy("Estimating deployment gas…"); setError("");
    try {
      const estimate = await estimateDeployment(account, parsed.data);
      setReview({ ...estimate, policy: parsed.data });
      top();
    } catch (err) { setError(errorLabel(err)); }
    finally { lock.current = false; setBusy(""); }
  }

  async function confirm() {
    const policy = pending?.policy ?? review?.policy;
    if (!account || !wallet || !signedIn || login !== "customer" || !policy || lock.current) return;
    lock.current = true;
    setError("");
    try {
      let tx = hash.trim().toLowerCase();
      if (!pending && review) {
        setBusy("Checking the program registry…");
        const check = await registry.refetch();
        if (check.isError || !check.data) return;
        await requireSessionRole(account, "customer");
        setBusy("Confirm deployment in your wallet…");
        tx = await deployProgram(account, wallet, policy, review.gas);
        setHash(tx); setPending({ policy, hash: tx as Hex }); setReview(undefined);
        top();
      }
      if (!/^0x[0-9a-f]{64}$/.test(tx)) throw new Notice("Use the full deployment transaction hash.");
      setBusy("Waiting for three confirmations and verifying the escrow…");
      const result = await finishDeployment(account, policy, tx as Hex, !!pending);
      rememberProgram(account,result.address,result.title);
      // Recovery can finish in a later session. Never erase an unrelated draft.
      for (const owner of guest ? [undefined,account] : [account,undefined]) {
        const saved = savedDraft(owner);
        const candidate = saved && parseDraft(account,saved);
        if (candidate?.success && policyHash(account,candidate.data) === policyHash(account,policy)) {
          try { sessionStorage.removeItem(draftKey(owner)); } catch {}
          break;
        }
      }
      void cache.invalidateQueries({ queryKey: ["catalog"] });
      setCreated(result);
      window.scrollTo({ top: 0 });
    } catch (err) {
      setError(errorLabel(err));
      try {
        const saved = restoreDeployment(account);
        if (saved && !pending) { setPending(saved); setReview(undefined); if (saved.hash) setHash(saved.hash); }
      } catch { setError("Enable local storage to save and recover deployment transactions."); }
    } finally { lock.current = false; setBusy(""); }
  }

  if (created) return <Created project={created}/>;
  const policy = pending?.policy ?? review?.policy;
  return <div className="create-page">
    <Back href="/programs">All programs</Back>
    <div className="stack">
      <div><h1 tabIndex={-1} ref={heading}>{pending ? "Register deployment" : review ? "Review program" : "Create program"}</h1>
        <p className="subtitle">{pending ? "Check the existing transaction to finish registration. This step costs no gas." :
          review ? "Check the public details and wallet addresses. You can’t edit these terms after deployment." :
          "Define the public rules and deploy a dedicated reward escrow on BSC Testnet."}</p></div>
      <div className="create-grid">
        {policy && account ? <ReviewPolicy policy={policy} owner={account}/> :
          <form id="program-form" autoComplete="off" onSubmit={prepare} noValidate>
            <fieldset className="stack" disabled={!!busy}>
              {hydrated && drafts.guest && drafts.wallet && <label>Choose a draft
                <select value={guest ? "guest" : "wallet"} onChange={event => {
                  setGuest(event.target.value === "guest"); setValidate(false); setError("");
                }}>
                  <option value="guest">Guest draft · {draftLabel(drafts.guest)}</option>
                  <option value="wallet">Wallet draft · {draftLabel(drafts.wallet)}</option>
                </select>
                <small>Last edited · {draftTime(draft)}. Both drafts are saved separately in this tab.</small>
              </label>}
              {storageFailed && <p role="alert">This browser couldn’t save your draft. Copy your details before leaving this page.</p>}
              <section className="stack">
                <h2>Program details</h2>
                <label>Program name<input {...bind("title")} minLength={3} maxLength={72}
                  required placeholder="e.g. Checkout sandbox"/>{feedback("title")}</label>
                <label>Description<textarea {...bind("description")} required rows={3} minLength={10} maxLength={480}
                  placeholder="What can researchers try in this program?"/>{feedback("description")}</label>
                <label>In scope<textarea {...bind("scope")} required rows={3} maxLength={1452}
                  placeholder={"Checkout form\nPayment status"}/>
                  {feedback("scope")}
                  <small>One item per line, up to 12. Researchers choose from these items when submitting.</small></label>
                <label>Rules<textarea {...bind("rules")} required rows={4} minLength={10} maxLength={3000}
                  placeholder="Describe permitted tests, exclusions and eligibility for a reward."/>{feedback("rules")}</label>
              </section>
              <section className="stack create-config">
                <h2>Escrow settings</h2>
                <label>Triager wallet<input {...bind("triager")} required spellCheck={false}
                  maxLength={42} placeholder="0x…"/>{feedback("triager")}
                  <small>Choose a separate wallet. A replacement must accept the role and receive a new key approval.</small></label>
                <Amount label="Maximum reward per report" name="cap" error={errors.cap} value={draft.cap} onChange={v => change("cap",v)}/>
                {!testWindow && <label>Settlement window (days)<input {...bind("settlement")} type="number" required min={1} max={365} step={1}/>
                  {feedback("settlement")}
                  <small>After intake closes, allow 1 to 365 days for final reviews before unreserved funds can be returned.</small></label>}
                <label className="check"><input type="checkbox" checked={testWindow}
                  onChange={e => change("testWindow",e.target.checked)}/>
                  Use a five-minute window for a test run</label>
                {testWindow && <p>After intake closes you’ll have just five minutes to reserve rewards.
                  Unreserved reports will lose eligibility.</p>}
              </section>
            </fieldset>
          </form>}
        <aside className="create-aside panel stack">
          <h2>{pending ? "Deployment receipt" : "Deployment"}</h2>
          {pending ? <>
            {pending.hash && <a className="link proof" href={explorer + "/tx/" + pending.hash} target="_blank" rel="noreferrer">
              <code>{short(pending.hash)}</code> <ArrowUpRight size={16}/></a>}
            <label>Transaction hash<input value={hash} disabled={!!busy} placeholder="0x…" spellCheck={false}
              onChange={event => setHash(event.target.value)} maxLength={66}/></label>
            <p>If the connection dropped, find the contract creation transaction in your wallet or on BscScan.</p>
          </> : <>
            <dl className="facts settings">
              <div><dt>Network</dt><dd>BSC Testnet</dd></div>
              <div><dt>Customer</dt><dd>{account ? <code>{short(account)}</code> : "Log in as Customer"}</dd></div>
              <div><dt>Token</dt><dd>cUSDCMock</dd></div>
              {review && <div><dt>Estimated gas fee</dt><dd>{review.cost} tBNB</dd></div>}
            </dl>
            {account && <GasBalance account={account} estimated={review?.cost}/>}
            <p className="hint"><FileText size={16}/>All program details are public. Use synthetic test data only.</p>
            <p className="hint"><LockKeyhole size={16}/>After deployment, approve the triager’s report key and fund the escrow to open submissions.</p>
            {registry.error && <div className="notice">
              <p role="alert">The program registry is unavailable. You can keep editing. Retry before deploying.</p>
              <button className="btn secondary" disabled={registry.isFetching} onClick={() => registry.refetch()}>
                {registry.isFetching ? "Checking…" : "Retry registry"}</button>
            </div>}
          </>}
          <AuthGate creating>{() => <>
            {!policy ? <button className="btn" type="submit" form="program-form" disabled={!!busy}>Review program</button> :
              <button className="btn" disabled={!!busy || (!pending && !!registry.error)} onClick={confirm}>
                {pending ? "Check deployment" : "Deploy program"}</button>}
            {review && <button className="btn secondary" disabled={!!busy} onClick={() => {
              setError(""); setReview(undefined); top();
            }}>Edit details</button>}
            {pending && <button className="link" disabled={!!busy} onClick={() => setDiscard(true)}>Discard saved deployment</button>}
          </>}</AuthGate>
          {busy && <p role="status">{busy}</p>}
          {error && <p role="alert">{error}</p>}
          {!policy && !busy && <div className="between">
            <Link className="link" href="/programs">Cancel</Link>
            {hydrated && draft !== emptyDraft && <button className="link" onClick={()=>setDiscardDraft(true)}>
              Discard selected draft</button>}
          </div>}
        </aside>
      </div>
    </div>
    {discardDraft && <Dialog title="Discard selected draft?" close={()=>setDiscardDraft(false)}>
      <strong>{guest ? "Guest draft" : "Wallet draft"} · {draftLabel(draft)}</strong>
      <p>This removes only the selected draft from this tab. You can’t undo this action.</p>
      <div className="row">
        <button className="btn secondary" data-initial-focus onClick={()=>setDiscardDraft(false)}>Keep draft</button>
        <button className="btn danger" onClick={removeDraft}>Discard draft</button>
      </div>
    </Dialog>}
    {discard && account && <Dialog title="Discard saved deployment?" close={() => setDiscard(false)}>
      <p>Check your wallet first. Clearing this browser record won’t cancel a transaction. Deploying again costs gas and creates another escrow.</p>
      <div className="row"><button className="btn secondary" onClick={() => setDiscard(false)}>Keep record</button>
        <button className="btn danger" onClick={() => {
          localStorage.removeItem(pendingKey(account));
          setHash(""); setPending(undefined); setDiscard(false); setError(""); top();
        }}>Discard record</button></div>
    </Dialog>}
  </div>;
}
