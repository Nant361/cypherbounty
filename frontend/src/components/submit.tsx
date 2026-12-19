"use client";
import Link from "next/link";
import { useRef, useState, type FormEvent, type RefObject } from "react";
import { CheckCircle2, LockKeyhole } from "lucide-react";
import type { PrivateKey } from "openpgp";
import { AuthGate, type Session } from "./wallet";
import { KeyGate } from "./report-key";
import { IntakeGate } from "./intake";
import { RewardTerms } from "./payment-progress";
import { Back, Dialog, Empty, Retry } from "./common";
import { api, errorLabel } from "@/lib/api";
import { fileTypes, readEvidence } from "@/lib/evidence";
import { randomWord, signConsent } from "@/lib/consent";
import { useProgram, useProject } from "@/lib/use-program";
import { useReportDraft } from "@/lib/use-report-draft";
import { programApi, programPath, short, type Consent, type KeyRecord } from "@shared/program";

function Form({ session, secret, reviewer, paused, beforeLock }: {
  session: Session; secret: PrivateKey; reviewer: KeyRecord; paused: boolean;
  beforeLock: RefObject<(() => Promise<boolean>) | null>;
}) {
  const [busy,setBusy] = useState("");
  const { project } = session;
  const [error,setError] = useState("");
  const [done,setDone] = useState("");
  const [formRef, draft] = useReportDraft(session, secret, beforeLock, !!busy);
  const prepared = useRef<{ id: string; ciphertext: string; consent: Consent } | null>(null);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || paused) return;
    const form = event.currentTarget;
    const formData = new FormData(form);
    const files = formData.getAll("evidence");
    formData.delete("evidence");
    setBusy("Encrypting report…"); setError("");
    try {
      if (!prepared.current || prepared.current.consent.deadline <= Date.now() / 1000) {
        const { sealReport } = await import("@/lib/seal");
        const data = { ...Object.fromEntries(formData), files: await readEvidence(files) };
        const id = crypto.randomUUID(), awardId = randomWord();
        const ciphertext = await sealReport(id, awardId, session.account, data, secret, reviewer, project);
        setBusy("Confirm reward consent in wallet…");
        const consent = await signConsent(session, awardId);
        prepared.current = { id, consent, ciphertext };
      }
      setBusy("Sending encrypted report…");
      const { id } = prepared.current;
      await api(programApi(project, "reports"), session.account, prepared.current);
      prepared.current = null;
      setDone(id);
      try { draft.clear(); }
      catch { setError("Your report was sent, but the local draft could not be removed. Check it before submitting another report."); }
    } catch (err) { setError(errorLabel(err)); }
    finally { setBusy(""); }
  }
  if (done) return <Empty title="Report submitted"
    action={<Link className="btn" href={programPath(project, "reports") + "#report-" + done}>View my reports</Link>}>
    <CheckCircle2 size={17} /> Report <code>{done.slice(0,8)}</code> is ready for the triager.
    {error && <span role="alert">{error}</span>}
  </Empty>;
  return <><form ref={formRef} className="stack" onSubmit={submit} autoComplete="off" onChange={event => {
    prepared.current = null;
    if (event.target.name) draft.edit();
  }}>
    <div className="notice"><LockKeyhole size={17}/>Only you and the triager can read this report.</div>
    <div className="between">
      <small role="status">{draft.state === "loading" ? "Checking saved drafts…" :
        draft.state === "empty" ? "Only you can open this encrypted draft. It expires 24 hours after your last save." :
        draft.state === "saving" ? "Saving encrypted draft…" :
        draft.state === "saved" ? "Draft saved on this device for 24 hours." :
        draft.state === "restored" ? "Draft restored. Check your report and evidence before submitting." : ""}</small>
      {draft.state === "failed" && <button className="link" type="button" disabled={!!busy} onClick={draft.flush}>Retry save</button>}
      {draft.state !== "empty" && draft.state !== "loading" &&
        <button className="link" type="button" disabled={!!busy} onClick={() => draft.setConfirm(true)}>Discard draft</button>}
    </div>
    {draft.error && <p role="alert">{draft.error}</p>}
    <fieldset disabled={!!busy || draft.state === "loading" || draft.state === "unreadable"} className="stack">
      <label>Title<input name="title" placeholder="e.g. Reward status stays pending" minLength={3} maxLength={140} required/></label>
      <div className="field-pair">
        <label>Scope<select name="scope" required defaultValue="">
          <option disabled value="">Select scope</option>{project.scope.map(s => <option key={s} value={s}>{s}</option>)}</select></label>
        <label>Severity<select name="severity" required defaultValue="">
          <option value="" disabled>Select severity</option>
          {["Low","Medium","High","Critical"].map(s => <option key={s}>{s}</option>)}</select></label>
      </div>
      <label>Description<textarea name="description" rows={5} minLength={10} maxLength={6000}
        placeholder="Describe the synthetic issue and how you observed it." required/></label>
      <label>Expected behavior<textarea name="expected" rows={3} minLength={3} maxLength={2000}
        placeholder="What should happen instead?" required/></label>
      <label>Evidence (optional)<input type="file" name="evidence" multiple accept={fileTypes}/>
        <small>Up to 3 files, 2 MB total. PNG, JPEG, PDF, TXT, WebM or MP4. Filenames and contents are encrypted with your report.</small></label>
      {draft.hasEvidence && <button type="button" className="link" onClick={() => {
        const input = formRef.current!.elements.namedItem("evidence") as HTMLInputElement;
        input.value = "";
        prepared.current = null;
        setError("");
        draft.edit();
        input.focus();
      }}>Remove evidence</button>}
      <label className="check"><input type="checkbox" required/>This report contains synthetic data only</label>
      {draft.rotated && <label className="check"><input type="checkbox" required/>The triager changed. I agree to send this report to {short(project.triager)}.</label>}
      <RewardTerms project={project}/>
      <div className="end-actions"><Link href={programPath(project)} className="btn secondary">Cancel</Link>
        <button className="btn" type="submit" disabled={paused}>{busy || "Encrypt & submit"}</button></div>
    </fieldset>
    {error && <p role="alert">{error}</p>}
  </form>
    {draft.confirm && <Dialog title="Delete this draft?" close={() => draft.setConfirm(false)}>
      <p>This removes the text and evidence saved for this program on this device.</p>
      <div className="row">
        <button className="btn secondary" data-initial-focus onClick={() => draft.setConfirm(false)}>Cancel</button>
        <button className="btn danger" onClick={() => {
          prepared.current = null;
          try { draft.clear(); setError(""); }
          catch (err) { draft.setConfirm(false); setError(errorLabel(err)); }
        }}>Delete draft</button>
      </div>
    </Dialog>}
  </>;
}
export function SubmitPage() {
  const program = useProgram();
  const project = useProject();
  const beforeLock = useRef<(() => Promise<boolean>) | null>(null);
  const { title } = project;
  return <div className="narrow inner-page">
    <Back href={programPath(project)}/><div className="stack"><div><h1>Submit report</h1><p className="subtitle">{title}</p></div>
    {program.error && <Retry retry={program.refetch}/>}
    {!program.data ? !program.error && <p role="status">Checking intake…</p> :
      program.data.phase === "Draft" ? <Empty title="Awaiting funding">Reports open after the sponsor funds this program.</Empty> :
      program.data.phase !== "Open" ? <Empty title="Intake closed">This program no longer accepts reports.</Empty> :
      <IntakeGate><AuthGate>{session =>
        <KeyGate session={session} requireReviewer beforeLock={beforeLock}>{(key,reviewer) => reviewer &&
          <Form session={session} secret={key} reviewer={reviewer} paused={!!program.error} beforeLock={beforeLock}/>}
        </KeyGate>}</AuthGate></IntakeGate>}
    </div>
  </div>;
}
