"use client";
import Link from "next/link";
import { useRef, useState, type FormEvent } from "react";
import { CheckCircle2, LockKeyhole } from "lucide-react";
import type { PrivateKey } from "openpgp";
import { AuthGate, type Session } from "./wallet";
import { KeyGate } from "./report-key";
import { RewardTerms } from "./payment-progress";
import { Back, Empty, Retry } from "./common";
import { api, errorLabel } from "@/lib/api";
import { fileTypes, readEvidence } from "@/lib/evidence";
import { randomWord, signConsent } from "@/lib/consent";
import { useProgram, useProject } from "@/lib/use-program";
import { programApi, programPath, sandbox, type Consent, type KeyRecord } from "@shared/program";

function Form({ session, secret, reviewer, paused }: {
  session: Session; secret: PrivateKey; reviewer: KeyRecord; paused: boolean;
}) {
  const [busy,setBusy] = useState("");
  const { project } = session;
  const [error,setError] = useState("");
  const [done,setDone] = useState(false);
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
      await api(programApi(project, "reports"), session.account, prepared.current);
      prepared.current = null;
      form.reset(); setDone(true);
    } catch (err) { setError(errorLabel(err)); }
    finally { setBusy(""); }
  }
  if (done) return <Empty title="Report submitted"
    action={<Link className="btn" href={programPath(project, "reports")}>View my reports</Link>}>
    <CheckCircle2 size={17} /> Your encrypted report is ready for the triager.
  </Empty>;
  return <form className="stack" onSubmit={submit} autoComplete="off" onChange={() => { prepared.current = null; }}>
    <div className="notice"><LockKeyhole size={17}/>Only you and the triager can read this report.</div>
    <fieldset disabled={!!busy} className="stack">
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
      <label className="check"><input type="checkbox" required/>This report contains synthetic data only</label>
      <RewardTerms project={project}/>
      <div className="end-actions"><Link href={programPath(project)} className="btn secondary">Cancel</Link>
        <button className="btn" type="submit" disabled={paused}>{busy || "Encrypt & submit"}</button></div>
    </fieldset>
    {error && <p role="alert">{error}</p>}
  </form>;
}
export function SubmitPage() {
  const program = useProgram();
  const project = useProject();
  const { title, owner, triager } = project;
  return <div className="narrow inner-page">
    <Back href={programPath(project)}/><div className="stack"><div><h1>Submit report</h1><p className="subtitle">{title}</p></div>
    {program.error && <Retry retry={program.refetch}/>}
    {!program.data ? !program.error && <p role="status">Checking intake…</p> :
      program.data.phase === "Draft" ? <Empty title="Awaiting funding">Reports open after the sponsor funds this program.</Empty> :
      program.data.phase !== "Open" ? <Empty title="Intake closed">This program no longer accepts reports.</Empty> :
      <AuthGate>{session => session.account === owner || session.account === triager ?
        <Empty title="Use a researcher wallet">The sponsor and triager use the workspace to review reports and rewards.</Empty> :
        <KeyGate session={session}>{(key,reviewer) => reviewer && (project.address === sandbox.address || reviewer.approval) ?
          <Form session={session} secret={key} reviewer={reviewer} paused={!!program.error}/> :
          <Empty title={reviewer ? "Waiting for sponsor approval" : "Waiting for the triager’s key"}
            action={<button className="btn secondary" onClick={() => location.reload()}>Check again</button>}>
            {reviewer ? "The sponsor must confirm the triager’s key before you can submit." :
              "The assigned triager must register a public key in the workspace before you can encrypt a report."}
          </Empty>}</KeyGate>}</AuthGate>}
    </div>
  </div>;
}
