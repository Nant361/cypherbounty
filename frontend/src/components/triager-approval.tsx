"use client";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, RefreshCw } from "lucide-react";
import { api, errorLabel } from "@/lib/api";
import { approvalStatement, programApi, short, type Registry } from "@shared/program";
import { assertWallet } from "@/lib/use-wallet";
import { CopyAddress, Dialog, Retry } from "./common";
import type { Session } from "./wallet";

export function TriagerApproval({ session }: { session: Session }) {
  const { project, account, wallet } = session;
  const queryKey = ["keys", project.address, account, project.triagerEpoch];
  const cache = useQueryClient();
  const registry = useQuery({ queryKey, queryFn: () => api<Registry>(programApi(project,"keys"), account),
    refetchInterval: q => q.state.data?.reviewer?.approval ? false : 30_000 });
  const [confirming, setConfirming] = useState(false);
  const [signing, setSigning] = useState(false);
  const [error, setError] = useState("");
  if (registry.error) return <Retry retry={registry.refetch} text="Could not check the triager key."/>;
  if (!registry.data) return <p role="status">Checking the triager key…</p>;
  const reviewer = registry.data.reviewer;
  if (!reviewer) return <div className="notice">
    <p className="grow">Waiting for {short(project.triager)} to create a report key in this workspace. You can fund the program now.</p>
    <button className="link" disabled={registry.isFetching} onClick={() => registry.refetch()}>
      <RefreshCw size={15}/>Check again</button>
  </div>;
  if (reviewer.approval) return <p className="hint"><Check size={16}/>Triager key approved
    <code title={reviewer.fingerprint}>{short(reviewer.fingerprint)}</code></p>;
  const { fingerprint } = reviewer;
  async function approve() {
    if (!reviewer || signing) return;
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
      setConfirming(false);
    } catch (err) { setError(errorLabel(err)); }
    finally { setSigning(false); }
  }
  return <div className="notice">
    <p className="grow">Approve the triager’s key so researchers can encrypt reports.</p>
    <button className="btn secondary" onClick={() => { setError(""); setConfirming(true); }}>Review key</button>
    {confirming && <Dialog title="Approve triager key" close={() => setConfirming(false)}>
      <p>Confirm this address and fingerprint with the triager. Approval applies only to {project.title}.</p>
      <CopyAddress value={project.triager} full/>
      <div className="stack-tight"><strong>Report key fingerprint</strong><code>{fingerprint}</code></div>
      <p>This signature costs no gas. Approval applies to the current triager assignment.</p>
      {error && <p role="alert">{error}</p>}
      <button disabled={signing} className="btn" onClick={approve}>{signing ? "Confirm in wallet…" : "Approve key"}</button>
    </Dialog>}
  </div>;
}
