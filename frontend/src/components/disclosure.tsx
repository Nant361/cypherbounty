"use client";
import { useState } from "react";
import type { PrivateKey } from "openpgp";
import { disclosureDigest, disclosureText, publicationStatement, type Contents, type Context } from "@shared/correspondence";
import { randomWord } from "@/lib/consent";
import { Notice, errorLabel } from "@/lib/api";
import { assertWallet } from "@/lib/use-wallet";
import { useReviewDraft } from "@/lib/use-review-draft";
import { short, type Report } from "@shared/program";
import { Dialog } from "./common";
import type { Session } from "./wallet";

type Draft = Extract<Contents,{kind:"disclosure"}>;

export function DisclosureEditor({ context, session, report, secret, send }: {
  context: Context; session: Session; report: Report; secret: PrivateKey;
  send: (payload: unknown) => Promise<void>;
}) {
  const { partner,disclosure: current } = context;
  const { project,account,wallet } = session;
  const [opened,setOpened] = useState<{version:number; body:Draft}>();
  const draft = opened && current && opened.version === current.version &&
    disclosureDigest(opened.body.text,opened.body.salt) === current.digest ? opened.body : undefined;
  const local = useReviewDraft(session,report.id,"disclosure",secret);
  const text = local.fields?.text ?? draft?.text ?? "";
  const version = current?.version ?? 0;
  const conflict = !!local.fields && local.fields.base !== version;
  const [editing,setEditing] = useState(false);
  const [confirm,setConfirm] = useState<number>();
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const sponsor = account === project.owner;
  const approved = sponsor ? current?.sponsorApproved : current?.authorApproved;
  const valid = disclosureText.safeParse(text.trim()).success;
  async function perform(fn: () => Promise<void>) {
    if (busy) return;
    setBusy(true); setError("");
    try { await fn(); } catch (err) { setError(errorLabel(err)); }
    finally { setBusy(false); }
  }
  async function open() {
    if (!current) return;
    const { openMessage } = await import("@/lib/seal");
    const body = await openMessage(report.id,project.address,current,secret);
    if (body.kind !== "disclosure" || disclosureDigest(body.text,body.salt) !== current.digest) {
      throw new Notice("The draft does not match this revision.");
    }
    setOpened({version:current.version,body});
  }
  async function save() {
    if (!partner || !valid || conflict || current?.published) return;
    const { sealMessage } = await import("@/lib/seal");
    const revision = (current?.version ?? 0)+1;
    const body: Draft = { kind:"disclosure", text:text.trim(), salt:randomWord() };
    const ciphertext = await sealMessage(report.id,project.address,account,sponsor ? report.author : project.owner,
      revision,body,secret,partner);
    await send({action:"draft",revision,digest:disclosureDigest(body.text,body.salt),ciphertext});
    local.clear();
    setOpened(undefined);
    setEditing(false);
  }
  async function approve() {
    if (!current || !draft) return;
    const revision = current.version;
    const digest = disclosureDigest(draft.text,draft.salt);
    if (current.digest !== digest) throw new Notice("Review the new revision before approving.");
    const signer = await assertWallet(wallet);
    const signature = await wallet.signMessage({account:signer,
      message:publicationStatement(project,report.id,report.author,revision,digest)});
    await assertWallet(wallet);
    await send({action:"approve",revision,digest,signature});
  }
  return <section className="stack divided">
    <h3>Responsible disclosure</h3>
    {local.loading ? <p>{local.message}</p> : current?.published ? <>
      <p>Published on the program overview with both approvals.</p>
      <p className="excerpt multiline">{current.published}</p>
      {local.fields && <><strong>Unpublished local edits</strong><p className="multiline">{text}</p>
        <button className="link" onClick={local.discard}>Discard local edits</button></>}
    </> : !partner ? <p>Both parties need a report key before they can share a redacted draft.</p> : editing || local.fields ?
      <fieldset className="stack" disabled={busy} data-review-editor>
        <label>Redacted summary<textarea value={text} rows={5} minLength={20} maxLength={3000}
          onChange={e=>local.edit({text:e.target.value,base:local.fields?.base ?? version})} placeholder="Describe what changed and who benefits."/>
          <small>20 to 3,000 characters. Remove names, addresses, private links, amounts and technical details.</small></label>
        <div className="stack-tight"><strong>Public preview</strong>
          <p className="excerpt multiline">{text.trim() || "Your summary will appear here."}</p></div>
        <p>Only you and the {sponsor ? "researcher" : "customer"} can read this draft.
          {current && " Saving a revision clears both approvals."}</p>
        {local.message && <small role={local.warning ? "alert" : "status"}>{local.message}</small>}
        {conflict && <div className="stack-tight">
          <p role="alert">Revision {version} arrived while you were editing. Compare it with your text before saving.</p>
          {!draft ? <button className="btn secondary" onClick={()=>perform(open)}>Read latest revision</button> :
            <><strong>Latest revision</strong><p className="excerpt multiline">{draft.text}</p>
              <div className="row">
                <button className="btn secondary" onClick={()=>local.edit({text,base:version})}>Keep my text</button>
                <button className="btn secondary" onClick={()=>{ if (local.discard()) setEditing(false); }}>Use latest revision</button>
              </div></>}
        </div>}
        <div className="row">
          <button className="btn" disabled={conflict || !valid || draft?.text === text.trim()} onClick={()=>perform(save)}>Save encrypted draft</button>
          <button className="btn secondary" onClick={()=>{ if (local.discard()) setEditing(false); }}>Cancel</button>
        </div>
      </fieldset> : !current ? <>
        <p>Write a separate summary for the public program page. Both parties must approve the same text.</p>
        <button className="btn secondary" onClick={()=>setEditing(true)}>Draft summary</button>
      </> : <>
        <div className="between"><span>Revision {current.version}</span><code title={current.digest}>{short(current.digest)}</code></div>
        {draft ? <>
          <div className="stack-tight"><strong>Public preview</strong>
            <p className="excerpt multiline">{draft.text}</p></div>
          <dl className="facts settings">
            <div><dt>Researcher</dt><dd>{current.authorApproved ? "Approved" : "Pending"}</dd></div>
            <div><dt>Customer</dt><dd>{current.sponsorApproved ? "Approved" : "Pending"}</dd></div>
          </dl>
          <p>Your signature lets either party publish this exact summary once both parties approve it.</p>
          <div className="row">
            {current.authorApproved && current.sponsorApproved &&
              <button className="btn" disabled={busy} onClick={()=>setConfirm(version)}>Review publication</button>}
            {approved ? <button className="btn secondary" disabled={busy} onClick={()=>perform(()=>
              send({action:"withdraw",revision:current.version,digest:current.digest}))}>Withdraw approval</button> :
              <button className="btn" disabled={busy} onClick={()=>perform(approve)}>Sign approval</button>}
            <button className="btn secondary" disabled={busy} onClick={()=>setEditing(true)}>Edit summary</button>
          </div>
          {confirm === version && current.authorApproved && current.sponsorApproved &&
            <Dialog title="Publish this summary?" close={()=>setConfirm(undefined)}>
            <p>Anyone who can open the program page will see the following text. You can’t withdraw a published summary.</p>
            <p className="excerpt multiline">{draft.text}</p>
            <button className="btn" disabled={busy} onClick={()=>perform(async()=>{
              setConfirm(undefined);
              await send({action:"publish",revision:current.version,digest:current.digest,text:draft.text,salt:draft.salt});
            })}>Publish summary</button>
          </Dialog>}
        </> : <button className="btn secondary" disabled={busy} onClick={()=>perform(open)}>Read encrypted draft</button>}
      </>}
    {busy && <p role="status">Checking this revision…</p>}
    {error && <p role="alert">{error}</p>}
  </section>;
}
