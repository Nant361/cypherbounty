"use client";
import { useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { PrivateKey } from "openpgp";
import { ArrowUpRight, RefreshCw } from "lucide-react";
import { parseAmount } from "@chain/src/input";
import { api, errorLabel, Notice } from "@/lib/api";
import { programApi, short, type Report, type Registry, type KeyRecord } from "@shared/program";
import type { Contents, Context, Message } from "@shared/correspondence";
import type { Content } from "@/lib/seal";
import { assertWallet } from "@/lib/use-wallet";
import { DisclosureEditor } from "./disclosure";
import { CopyAddress, Dialog, Retry } from "./common";
import type { Session } from "./wallet";

type Props = { session: Session; report: Report; secret: PrivateKey };
type Send = (action: string, body: unknown) => Promise<void>;

function ReadNote({ session,report,secret,item }: Props & {item: Message}) {
  const [note,setNote] = useState<Contents>();
  const [error,setError] = useState("");
  const [busy,setBusy] = useState(false);
  async function read() {
    setBusy(true); setError("");
    try {
      const { openMessage } = await import("@/lib/seal");
      setNote(await openMessage(report.id,session.project.address,item,secret));
    } catch (err) { setError(errorLabel(err)); }
    finally { setBusy(false); }
  }
  return <section className="stack-tight">
    <div className="between"><h3>{item.kind === "feedback" ? "Researcher feedback" : "Reward recommendation"}</h3>
      <button className="link" disabled={busy} onClick={() => note ? setNote(undefined) : read()}>
        {note ? "Hide note" : "Read note"}</button>
    </div>
    <small>From {short(item.sender)} · Assignment {item.version}</small>
    {note?.kind === "recommendation" && <p>{note.severity} severity · {note.amount} cUSDCMock suggested</p>}
    {note && <p className="excerpt multiline">{note.text}</p>}
    {error && <p role="alert">{error}</p>}
  </section>;
}

function Compose({ session,report,secret,kind,target,send }: Props & {
  kind: "recommendation" | "feedback"; target: KeyRecord; send: Send;
}) {
  const [editing,setEditing] = useState(false);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const { account,project } = session;
  const recommendation = kind === "recommendation";
  const recipient = recommendation ? project.owner : report.author;
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const text = String(form.get("note"));
    const amount = String(form.get("amount"));
    const severity = form.get("severity") as "Low" | "Medium" | "High" | "Critical";
    const body: Contents = recommendation ? {kind:"recommendation",text,amount,severity} : {kind:"feedback",text};
    setBusy(true); setError("");
    try {
      if (recommendation) {
        try { if (parseAmount(amount) > parseAmount(project.cap)) throw Error(); }
        catch { throw new Notice("Enter a positive recommendation up to " + project.cap + " cUSDCMock."); }
      }
      const { sealMessage } = await import("@/lib/seal");
      const ciphertext = await sealMessage(report.id,project.address,account,recipient,
        project.triagerEpoch ?? 1,body,secret,target);
      await send("note",{kind,ciphertext});
    } catch (err) { setError(errorLabel(err)); }
    finally { setBusy(false); }
  }
  if (!editing) return <button className="btn secondary" onClick={()=>setEditing(true)}>
    {recommendation ? "Recommend a reward" : "Write feedback"}</button>;
  return <form className="stack" onSubmit={submit} autoComplete="off">
    <fieldset className="stack" disabled={busy}>
      {recommendation && <div className="field-pair">
        <label>Reviewed severity<select name="severity" defaultValue="" required>
          <option disabled value="">Select severity</option>{["Low","Medium","High","Critical"].map(v=><option key={v}>{v}</option>)}
        </select></label>
        <label>Suggested cUSDCMock<input name="amount" inputMode="decimal" maxLength={21} required placeholder="0.00"/></label>
      </div>}
      <label>{recommendation ? "Rationale for sponsor" : "Feedback for researcher"}
        <textarea name="note" rows={3} required minLength={3} maxLength={2000}/>
        <small>Only you and the {recommendation ? "sponsor" : "researcher"} can read this note. You can send it once.
          {recommendation && " Leave out technical details. The sponsor decides the actual amount."}</small></label>
      <div className="row">
        <button className="btn" type="submit">{recommendation ? "Send recommendation" : "Send feedback"}</button>
        <button className="btn secondary" type="button" onClick={()=>setEditing(false)}>Cancel</button>
      </div>
      {error && <p role="alert">{error}</p>}
    </fieldset>
  </form>;
}

export function Handoff({session,report,secret,clear}: Props & {clear:Content}) {
  const { project,account } = session;
  const cache = useQueryClient();
  const [confirm,setConfirm] = useState(false);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  async function share() {
    setConfirm(false);
    setBusy(true); setError("");
    try {
      const { reviewer } = await api<Registry>(programApi(project,"keys"),account);
      if (!reviewer?.approval) throw new Notice("Wait for the sponsor to approve the new triager key.");
      const { sealReport } = await import("@/lib/seal");
      const ciphertext = await sealReport(report.id,report.awardId,account,clear,secret,reviewer,project);
      await assertWallet(session.wallet);
      await api(programApi(project,"reports/"+report.id+"/handoff"),account,{revision:report.revision,ciphertext});
      await cache.invalidateQueries({queryKey:["reports",project.address]});
    } catch (err) { setError(errorLabel(err)); }
    finally { setBusy(false); }
  }
  return <section className="stack-tight divided">
    <h3>The program changed triagers</h3>
    <p>Your report is still encrypted for the previous triager. You decide whether to share it again.</p>
    <CopyAddress value={project.triager} full/>
    {account === project.triager ? <p>You can’t review your own report. Ask the sponsor to assign a different triager.</p> :
      project.keyApproved ? <button className="btn secondary" disabled={busy} onClick={()=>setConfirm(true)}>
        Share with new triager</button> : <p>Waiting for the sponsor to approve the new key.</p>}
    {error && <p role="alert">{error}</p>}
    {confirm && <Dialog title="Share this report again?" close={()=>setConfirm(false)}>
      <p>Your browser will re-encrypt the report and all evidence for you and the following wallet.
        Copies held by the previous triager will still exist.</p>
      <CopyAddress value={project.triager} full/>
      <button className="btn" onClick={share}>Re-encrypt and share</button>
    </Dialog>}
  </section>;
}

export function ReviewDetails(props: Props & {inbox?: boolean; onReviewReward?: (id: string) => void}) {
  const {session,report,secret,inbox} = props;
  const {project,account} = session;
  const sponsor = account === project.owner;
  const cache = useQueryClient();
  const route = (action: string) => programApi(project,"reports/"+report.id+"/"+action);
  const [url,setUrl] = useState("");
  const [confirm,setConfirm] = useState(false);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const query = useQuery({
    queryKey: ["case",project.address,account,report.id,project.triagerEpoch],
    queryFn: () => api<Context>(route("context"),account),refetchInterval: 30_000,
  });
  if (query.error) return <Retry retry={query.refetch} text={errorLabel(query.error)}/>;
  const data = query.data;
  if (!data) return <p role="status">Loading review history…</p>;
  const current = data.events.at(-1);
  if (!current) return <p role="alert">This review has no recorded status.</p>;
  const send: Send = async (action,body) => {
    await assertWallet(session.wallet);
    await api(route(action),account,body);
    await Promise.all(["case","reports","disclosures"].map(k => cache.invalidateQueries({queryKey:[k,project.address]})));
  };
  async function resolve() {
    if (!current) return;
    setBusy(true); setConfirm(false); setError("");
    try { await send(sponsor ? "remediate" : "close",{revision:current.revision,url:url.trim() || undefined}); }
    catch (err) { setError(errorLabel(err)); }
    finally { setBusy(false); }
  }
  const sent = (kind: string) => data.notes.some(n => n.kind === kind && n.version === (project.triagerEpoch ?? 1));
  return <>
    <section className="stack-tight divided">
      <div className="between"><h3>Review history</h3>
        <button className="link" disabled={query.isFetching} onClick={()=>query.refetch()}><RefreshCw size={14}/>Sync review</button></div>
      <ol className="review-log">{data.events.map(event=><li key={event.revision}>
        <span>{event.kind === "handoff" ? "Shared with replacement triager" :
          event.state + (event.kind === "import" ? " (imported)" : "")}</span>
        <time dateTime={event.date}>{new Date(event.date).toLocaleString("en-GB",{dateStyle:"medium",timeStyle:"short"})}</time>
      </li>)}</ol>
      {data.proof && <div className="stack-tight">
        <a className="link" target="_blank" rel="noreferrer" href={data.proof.url}>
          View merged pull request <ArrowUpRight size={16}/></a>
        <small>Merge verified at commit <code>{short(data.proof.sha)}</code>. Check the fix separately.</small>
      </div>}
    </section>
    {data.notes.map(item=><ReadNote key={item.kind+"-"+item.version} {...props} item={item}/>)}
    {sponsor && props.onReviewReward &&
      <button className="btn secondary" onClick={() => props.onReviewReward?.(report.id)}>Review reward</button>}
    {inbox && current.state !== "Submitted" && report.authorKey && !sent("feedback") &&
      <Compose {...props} kind="feedback" target={report.authorKey} send={send}/>}
    {inbox && current.state === "Accepted" && !sent("recommendation") &&
      (data.partner ? <Compose {...props} kind="recommendation" target={data.partner} send={send}/> :
        <p>The sponsor needs to create a key in Reviews before you can recommend a reward.</p>)}
    {sponsor && current.state === "Accepted" && <section className="stack divided">
      <h3>Record a fix</h3>
      <label>Public GitHub pull request (optional)<input value={url} type="url" maxLength={256} autoComplete="off"
        placeholder="https://github.com/owner/repo/pull/1" onChange={e=>setUrl(e.target.value)}/>
        <small>Only the repository and PR number go to GitHub. The link is visible to the parties on this report.</small></label>
      <button className="btn secondary" disabled={busy} onClick={()=>setConfirm(true)}>Mark remediated</button>
    </section>}
    {!inbox && !sponsor && current.state === "Remediated" && <button className="btn secondary"
      disabled={busy} onClick={()=>setConfirm(true)}>Confirm fix and close</button>}
    {confirm && <Dialog title={sponsor ? "Mark this report remediated?" : "Close this report?"} close={()=>setConfirm(false)}>
      <p>{sponsor ? "The researcher can now verify your fix. A linked pull request must have been merged." :
        "Confirm that you reviewed the fix. The report will close permanently."} This does not change reward eligibility.</p>
      <button className="btn" disabled={busy} onClick={resolve}>{sponsor ? "Confirm remediation" : "Close report"}</button>
    </Dialog>}
    {busy && <p role="status">Updating the report…</p>}
    {error && <p role="alert">{error}</p>}
    {!inbox && ["Remediated","Closed"].includes(current.state) && <DisclosureEditor
      key={data.disclosure?.version ?? 0} context={data} session={session} report={report} secret={secret}
      send={body=>send("disclosure",body)}/>}
  </>;
}
