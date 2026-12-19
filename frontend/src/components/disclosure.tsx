"use client";
import { useState } from "react";
import type { PrivateKey } from "openpgp";
import { disclosureDigest, disclosureText, publicationStatement, type Contents, type Context } from "@shared/correspondence";
import { randomWord } from "@/lib/consent";
import { Notice, errorLabel } from "@/lib/api";
import { assertWallet } from "@/lib/use-wallet";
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
  const [draft,setDraft] = useState<Draft>();
  const [text,setText] = useState("");
  const [editing,setEditing] = useState(false);
  const [confirm,setConfirm] = useState(false);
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
    setDraft(body);
    setText(body.text);
  }
  async function save() {
    if (!partner || !valid) return;
    const { sealMessage } = await import("@/lib/seal");
    const revision = (current?.version ?? 0)+1;
    const body: Draft = { kind:"disclosure", text:text.trim(), salt:randomWord() };
    const ciphertext = await sealMessage(report.id,project.address,account,sponsor ? report.author : project.owner,
      revision,body,secret,partner);
    await send({action:"draft",revision,digest:disclosureDigest(body.text,body.salt),ciphertext});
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
    {current?.published ? <>
      <p>Published on the program overview with both approvals.</p>
      <p className="excerpt multiline">{current.published}</p>
    </> : !partner ? <p>Both parties need a report key before they can share a redacted draft.</p> : editing ?
      <fieldset className="stack" disabled={busy}>
        <label>Redacted summary<textarea value={text} rows={5} minLength={20} maxLength={3000}
          onChange={e=>setText(e.target.value)} placeholder="Describe what changed and who benefits."/>
          <small>20 to 3,000 characters. Remove names, addresses, private links, amounts and technical details.</small></label>
        <div className="stack-tight"><strong>Public preview</strong>
          <p className="excerpt multiline">{text.trim() || "Your summary will appear here."}</p></div>
        <p>Only you and the {sponsor ? "researcher" : "sponsor"} can read this draft.
          {current && " Saving a revision clears both approvals."}</p>
        <div className="row">
          <button className="btn" disabled={!valid || draft?.text === text.trim()} onClick={()=>perform(save)}>Save encrypted draft</button>
          <button className="btn secondary" onClick={()=>{ setText(draft?.text ?? ""); setEditing(false); }}>Cancel</button>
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
            <div><dt>Sponsor</dt><dd>{current.sponsorApproved ? "Approved" : "Pending"}</dd></div>
          </dl>
          <p>Your signature lets either party publish this exact summary once both parties approve it.</p>
          <div className="row">
            {current.authorApproved && current.sponsorApproved &&
              <button className="btn" disabled={busy} onClick={()=>setConfirm(true)}>Review publication</button>}
            {approved ? <button className="btn secondary" disabled={busy} onClick={()=>perform(()=>
              send({action:"withdraw",revision:current.version,digest:current.digest}))}>Withdraw approval</button> :
              <button className="btn" disabled={busy} onClick={()=>perform(approve)}>Sign approval</button>}
            <button className="btn secondary" disabled={busy} onClick={()=>setEditing(true)}>Edit summary</button>
          </div>
          {confirm && <Dialog title="Publish this summary?" close={()=>setConfirm(false)}>
            <p>Anyone who can open the program page will see the following text. You can’t withdraw a published summary.</p>
            <p className="excerpt multiline">{draft.text}</p>
            <button className="btn" disabled={busy} onClick={()=>perform(async()=>{
              setConfirm(false);
              await send({action:"publish",revision:current.version,digest:current.digest,text:draft.text,salt:draft.salt});
            })}>Publish summary</button>
          </Dialog>}
        </> : <button className="btn secondary" disabled={busy} onClick={()=>perform(open)}>Read encrypted draft</button>}
      </>}
    {busy && <p role="status">Checking this revision…</p>}
    {error && <p role="alert">{error}</p>}
  </section>;
}
