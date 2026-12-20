"use client";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, RefreshCw } from "lucide-react";
import { api, errorLabel } from "@/lib/api";
import { approvalStatement, programApi, short, type Registry } from "@shared/program";
import { assertWallet } from "@/lib/use-wallet";
import { CopyAddress, Dialog, Retry } from "./common";
import { CopyPublic } from "./copy-public";
import { intake } from "./intake";
import { useActions } from "./transactions";
import type { Session } from "./wallet";

export function TriagerApproval({ session, openReviews }: { session: Session; openReviews?: () => void }) {
  const { project, account, wallet } = session;
  const { program } = useActions();
  const queryKey = ["keys", project.address, account, project.triagerEpoch];
  const cache = useQueryClient();
  const registry = useQuery({ queryKey, queryFn: () => api<Registry>(programApi(project,"keys"), account),
    refetchInterval: q => q.state.data?.reviewer?.approval ? false : 30_000 });
  const [confirming, setConfirming] = useState<string>();
  const [signing, setSigning] = useState(false);
  const [error, setError] = useState("");
  if (registry.error) return <Retry retry={registry.refetch} text="Could not check the triager key."/>;
  if (!registry.data) return <p role="status">Checking the triager key…</p>;
  const reviewer = registry.data.reviewer;
  const accepting = !intake(program, project) && !!reviewer?.approval;
  const opening = !!openReviews && (program.phase === "Draft" || program.phase === "Open");
  async function approve() {
    if (!reviewer || confirming !== reviewer.fingerprint || signing) return;
    const { fingerprint } = reviewer;
    setSigning(true); setError("");
    try {
      const { verifiedPublicKey } = await import("@/lib/seal");
      await verifiedPublicKey(reviewer, project.triager, project.address);
      const signer = await assertWallet(wallet);
      const signature = await wallet.signMessage({ account: signer, message: approvalStatement(project, fingerprint) });
      await assertWallet(wallet);
      const result = await api<Registry>(programApi(project,"keys/approve"), account, { fingerprint, signature });
      cache.setQueryData(queryKey, result);
      void cache.invalidateQueries({ queryKey: ["program", project.address] });
      setConfirming(undefined);
    } catch (err) { setError(errorLabel(err)); }
    finally { setSigning(false); }
  }
  return <section className="stack-tight">
    {opening && <h2>{accepting ? "Accepting reports" : "Program setup"}</h2>}
    {!reviewer ? <div className="stack-tight">
      <p>Ask <code>{short(project.triager)}</code> to register a report key in this workspace. You’ll approve it here.</p>
      <div className="row"><CopyPublic project={project}/>
        <button className="link" disabled={registry.isFetching} onClick={() => registry.refetch()}>
          <RefreshCw size={15}/>Check again</button>
      </div>
    </div> : reviewer.approval ? <p className="hint"><Check size={16}/>Triager key approved
      <code title={reviewer.fingerprint}>{short(reviewer.fingerprint)}</code></p> :
      <div className="between">
        <p>The triager registered a key. Check the fingerprint before approval.</p>
        <button className="btn secondary" onClick={() => { setError(""); setConfirming(reviewer.fingerprint); }}>Review key</button>
      </div>}
    {opening && <p className="hint">{program.phase === "Open" ? <><Check size={16}/>First deposit confirmed</> :
      program.pending?.operation === "Deposit" ? "Finalize your first deposit above." : "Fund the escrow below and finalize your first deposit."}</p>}
    {opening && !registry.data.own && <div className="stack-tight divided">
      <small>A customer key is optional for opening reports. Create one to read private reward recommendations.</small>
      <button type="button" className="link setup-toggle" onClick={openReviews}>Set up recommendation key</button>
    </div>}
    {reviewer && confirming === reviewer.fingerprint && <Dialog title="Approve triager key" close={() => setConfirming(undefined)}>
      <p>Confirm this address and fingerprint with the triager. Approval applies only to {project.title}.</p>
      <CopyAddress value={project.triager} full/>
      <div className="stack-tight"><strong>Report key fingerprint</strong><code>{reviewer.fingerprint}</code>
        <div className="row"><CopyPublic fingerprint={reviewer.fingerprint}/></div>
      </div>
      <p>This signature costs no gas. Approval applies to the current triager assignment.</p>
      {error && <p role="alert">{error}</p>}
      <button disabled={signing} className="btn" onClick={approve}>{signing ? "Confirm in wallet…" : "Approve key"}</button>
    </Dialog>}
  </section>;
}
