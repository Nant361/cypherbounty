"use client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type FormEvent, type RefObject } from "react";
import { CheckCircle2, LockKeyhole } from "lucide-react";
import type { PrivateKey } from "openpgp";
import { AuthGate, useIdentity, type Session } from "./wallet";
import { KeyGate } from "./report-key";
import { intake, IntakeGate } from "./intake";
import { roleFor } from "@/lib/roles";
import { useSavedDraft } from "./draft-resume";
import { RewardTerms } from "./payment-progress";
import { Back, Dialog, Empty, Retry } from "./common";
import { api, errorLabel, Notice, RequestError } from "@/lib/api";
import { downloadEvidence, fileTypes, readEvidence, type Attachment } from "@/lib/evidence";
import { randomWord, signConsent } from "@/lib/consent";
import { useProgram, useProject } from "@/lib/use-program";
import { useReportDraft } from "@/lib/use-report-draft";
import type { SubmissionAttempt } from "@/lib/seal";
import { programApi, programPath, sandbox, short, type KeyRecord, type Report } from "@shared/program";

type Receipt = { id: string; warning?: string };

function Form({ session, secret, reviewer, paused, beforeLock, blocked, onReceipt }: {
  session: Session; secret: PrivateKey; reviewer: KeyRecord | null; paused: boolean; blocked?: string;
  beforeLock: RefObject<(() => Promise<boolean>) | null>;
  onReceipt: (result: Receipt) => void;
}) {
  const [busy,setBusy] = useState("");
  const { project, account } = session;
  const [error,setError] = useState("");
  const [signedFiles,setSignedFiles] = useState<Attachment[]>();
  const [formRef, draft] = useReportDraft(session, secret, beforeLock, !!busy);
  const { clear, attempt } = draft;
  const prepared = useRef<(SubmissionAttempt & { ciphertext: string }) | null>(null);
  const [lookup, setLookup] = useState<"checking" | "missing" | "offline">("checking");
  const checking = !!attempt && lookup !== "missing";
  const readOnly = !!blocked || !reviewer;
  const frozen = readOnly || !!attempt;
  const finish = useCallback((id: string) => {
    prepared.current = null;
    let warning;
    try { clear(); }
    catch { warning = "Your report was sent, but the local draft could not be removed. Check it before submitting another report."; }
    onReceipt({id,warning});
  }, [clear,onReceipt]);
  const delivered = useCallback(async (saved: SubmissionAttempt) => {
    const reports = await api<Report[]>(programApi(project, "reports?view=mine"), account);
    const existing = reports.find(item => item.id === saved.id);
    if (!existing) return false;
    if (existing.author !== account || existing.awardId !== saved.consent.awardId) {
      throw new Notice("Check the original submission in My reports.");
    }
    return true;
  }, [project, account]);

  // Reconcile a lost response after unlocking, including when intake has since closed.
  useEffect(() => {
    if (!attempt || busy || lookup !== "checking") return;
    let active = true;
    delivered(attempt).then(found => {
      if (!active) return;
      if (found) finish(attempt.id);
      else setLookup("missing");
    }).catch(() => { if (active) setLookup("offline"); });
    return () => { active = false; };
  }, [attempt, busy, lookup, delivered, finish]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || paused || blocked || !reviewer || checking || draft.state === "loading" || draft.state === "unreadable") return;
    const form = event.currentTarget;
    const formData = new FormData(form);
    // Disabled selects and file inputs are omitted from FormData. Keep the
    // exact signed version on retries, including attachments restored on reload.
    if (attempt) {
      for (const name of ["scope","severity"]) {
        formData.set(name,(form.elements.namedItem(name) as HTMLSelectElement).value);
      }
      const input = form.elements.namedItem("evidence") as HTMLInputElement;
      for (const file of Array.from(input.files ?? [])) formData.append("evidence",file);
    }
    let sending = false;
    setBusy(attempt ? "Checking submission…" : "Encrypting report…"); setError("");
    try {
      if (attempt && await delivered(attempt)) return finish(attempt.id);
      if (!prepared.current || prepared.current.consent.deadline <= Date.now() / 1000) {
        setBusy("Encrypting report…");
        const { sealReport } = await import("@/lib/seal");
        const fields = Object.fromEntries(formData);
        delete fields.evidence;
        const data = { ...fields, files: await readEvidence(formData.getAll("evidence")) };
        const id = attempt?.id ?? crypto.randomUUID(), awardId = attempt?.consent.awardId ?? randomWord();
        const ciphertext = await sealReport(id, awardId, session.account, data, secret, reviewer, project);
        let consent = attempt?.consent;
        if (!consent || consent.deadline <= Date.now() / 1000) {
          setBusy("Confirm reward consent in wallet…");
          consent = await signConsent(session, awardId);
        }
        setSignedFiles(data.files ?? []);
        prepared.current = { id, consent, ciphertext };
      }
      setBusy("Saving submission…");
      const { id, consent } = prepared.current;
      await draft.remember(formData, {id, consent});
      setLookup("checking");
      setBusy("Sending encrypted report…");
      sending = true;
      const receipt = await api<{id: string}>(programApi(project, "reports"), account, prepared.current);
      if (receipt.id !== id) throw new Error();
      finish(id);
    } catch (err) {
      if (!sending || err instanceof RequestError) setError(errorLabel(err));
    }
    finally { setBusy(""); }
  }
  return <><form ref={formRef} className="stack" onSubmit={submit} autoComplete="off" onChange={event => {
    if (event.target.name && !frozen) {
      prepared.current = null;
      draft.edit();
    }
  }}>
    <div className="notice"><LockKeyhole size={17}/>{readOnly ?
      `Read-only draft. ${blocked || "The triager’s key is not ready."}` : "Only you and the triager can read this report."}</div>
    {attempt && !busy && (lookup === "checking" ? <p role="status">Checking submission…</p> :
      lookup === "offline" ? <div className="between">
        <p role="alert">We couldn’t confirm delivery. Your encrypted draft is still here.</p>
        <button type="button" className="btn secondary" onClick={() => setLookup("checking")}>Check submission</button>
      </div> : <p role="status">No receipt found.{!readOnly && " Retry with the same report ID to avoid a duplicate."}</p>)}
    {attempt && !busy && <small>This signed version is locked while delivery is uncertain. Check My reports before discarding it.</small>}
    <div className="between">
      <small role="status">{draft.state === "loading" ? "Checking saved drafts…" :
        draft.state === "empty" ? "Only you can open this encrypted draft. It expires 24 hours after your last save." :
        draft.state === "saving" ? "Saving encrypted draft…" :
        draft.state === "saved" ? "Draft saved on this device for 24 hours." :
        draft.state === "restored" ? readOnly || attempt ? "Draft restored." : "Draft restored. Check your report and evidence before submitting." : ""}</small>
      {draft.state === "failed" && <button className="link" type="button" disabled={!!busy} onClick={draft.flush}>Retry save</button>}
      {draft.state !== "empty" && draft.state !== "loading" &&
        <button className="link" type="button" disabled={!!busy} onClick={() => draft.setConfirm(true)}>Discard draft</button>}
    </div>
    {draft.error && <p role="alert">{draft.error}</p>}
    <fieldset disabled={checking || !!busy || draft.state === "loading" || draft.state === "unreadable"} className="stack">
      <label>Title<input name="title" readOnly={frozen} placeholder="e.g. Reward status stays pending" minLength={3} maxLength={140} required/></label>
      <div className="field-pair">
        <label>Scope<select name="scope" disabled={frozen} required defaultValue="">
          <option disabled value="">Select scope</option>{project.scope.map(s => <option key={s} value={s}>{s}</option>)}</select></label>
        <label>Severity<select name="severity" disabled={frozen} required defaultValue="">
          <option value="" disabled>Select severity</option>
          {["Low","Medium","High","Critical"].map(s => <option key={s}>{s}</option>)}</select></label>
      </div>
      <label>Description<textarea name="description" readOnly={frozen} rows={5} minLength={10} maxLength={6000}
        placeholder="Describe the synthetic issue and how you observed it." required/></label>
      <label>Expected behavior<textarea name="expected" readOnly={frozen} rows={3} minLength={3} maxLength={2000}
        placeholder="What should happen instead?" required/></label>
      <div hidden={frozen}><label>Evidence (optional)<input disabled={frozen} type="file" name="evidence" multiple accept={fileTypes}/>
        <small>Up to 3 files, 2 MB total. PNG, JPEG, PDF, TXT, WebM or MP4. Filenames and contents are encrypted with your report.</small></label></div>
      {draft.hasEvidence && !frozen && <button type="button" className="link" onClick={() => {
        const input = formRef.current!.elements.namedItem("evidence") as HTMLInputElement;
        input.value = "";
        prepared.current = null;
        setError("");
        draft.edit();
        input.focus();
      }}>Remove evidence</button>}
      {!readOnly && <><label className="check"><input type="checkbox" required/>This report contains synthetic data only</label>
      {draft.rotated && <label className="check"><input type="checkbox" required/>The triager changed. I agree to send this report to {short(project.triager)}.</label>}
      <RewardTerms project={project}/>
      <div className="end-actions"><Link href={programPath(project)} className="btn secondary">Cancel</Link>
        <button className="btn" type="submit" disabled={paused}>{busy || (attempt ? "Retry submission" : "Encrypt & submit")}</button></div></>}
    </fieldset>
    {frozen && (signedFiles ?? draft.restoredFiles).map((file, index) => <button key={index} className="link" type="button"
      onClick={() => downloadEvidence(file)}>Download {file.name}</button>)}
    {(attempt || readOnly) && <Link className="link" href={programPath(project,"reports")}>My reports</Link>}
    {error && <p role="alert">{error}</p>}
  </form>
    {draft.confirm && <Dialog title="Delete this draft?" close={() => draft.setConfirm(false)}>
      <p>This removes the text and evidence saved for this program on this device.
        {attempt && " This also removes the local receipt check. Any report already sent stays in My reports."}</p>
      <div className="row">
        <button className="btn secondary" data-initial-focus onClick={() => draft.setConfirm(false)}>Cancel</button>
        <button className="btn danger" onClick={() => {
          prepared.current = null;
          try { draft.clear(); setSignedFiles(undefined); setError(""); }
          catch (err) { draft.setConfirm(false); setError(errorLabel(err)); }
        }}>Delete draft</button>
      </div>
    </Dialog>}
  </>;
}
export function SubmitPage() {
  const { account, signedIn } = useIdentity();
  const project = useProject();
  return <Submission key={[project.address,account,signedIn].join(":")}/>;
}

function Submission() {
  const program = useProgram();
  const project = useProject();
  const beforeLock = useRef<(() => Promise<boolean>) | null>(null);
  const { account } = useIdentity();
  // Clearing a recovered draft can immediately close the intake gate. The
  // receipt belongs to the signed-in wallet and survives that transition.
  const [receipt,setReceipt] = useState<Receipt>();
  const hasDraft = useSavedDraft(project.address, account) !== null;
  const blocked = program.data && intake(program.data, project);
  const manages = !!roleFor(project, account);
  const localOnly = hasDraft && (blocked || manages);
  const form = <AuthGate>{session =>
    <KeyGate key={session.account + project.address} session={session} requireReviewer={!hasDraft}
      ownOnly={hasDraft && manages} beforeLock={beforeLock}>
      {(key,reviewer) => <Form session={session} secret={key} reviewer={reviewer}
        blocked={blocked?.message ?? (manages ? "This wallet now manages the program." :
          project.address !== sandbox.address && !reviewer?.approval ? "The customer must approve the triager’s key." : undefined)}
        paused={!!program.error} beforeLock={beforeLock} onReceipt={setReceipt}/>}
    </KeyGate>}</AuthGate>;
  const { title } = project;
  return <div className="narrow inner-page">
    <Back href={programPath(project)}/><div className="stack"><div><h1>{localOnly && !receipt ? "Saved draft" : "Submit report"}</h1><p className="subtitle">{title}</p></div>
    {program.error && <Retry retry={program.refetch}/>}
    {receipt ? <AuthGate>{() => <Empty title="Report submitted"
      action={<Link className="btn" href={programPath(project, "reports") + "#report-" + receipt.id}>View my reports</Link>}>
      <CheckCircle2 size={17} /> Report <code>{receipt.id.slice(0,8)}</code> was received.
      {receipt.warning && <span role="alert">{receipt.warning}</span>}
    </Empty>}</AuthGate> :
      !program.data ? !program.error && <p role="status">Checking intake…</p> :
      localOnly ? form :
      program.data.phase === "Draft" ? <Empty title="Awaiting funding">Reports open after the customer funds this program.</Empty> :
      program.data.phase !== "Open" ? <Empty title="Intake closed">This program no longer accepts reports.</Empty> :
      <IntakeGate>{form}</IntakeGate>}
    </div>
  </div>;
}
