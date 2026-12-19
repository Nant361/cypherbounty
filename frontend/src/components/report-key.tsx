"use client";
import { useState, type FormEvent, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, KeyRound, LockKeyhole } from "lucide-react";
import type { PrivateKey } from "openpgp";
import { api, errorLabel, Notice } from "@/lib/api";
import { assertWallet } from "@/lib/use-wallet";
import { keyStatement, programApi, sandbox, short, type KeyRecord, type Registry } from "@shared/program";
import { Retry } from "./common";
import type { Session } from "./wallet";

export function KeyGate({ session, children }: {
  session: Session; children: (key: PrivateKey, reviewer: KeyRecord | null) => ReactNode;
}) {
  const { account, wallet, project } = session;
  const storage = "cipherbounty:pgp:" + project.address + ":" + account;
  const endpoint = programApi(project, "keys");
  const queryKey = ["keys", project.address, account, project.triagerEpoch];
  const cache = useQueryClient();
  const registry = useQuery({ queryKey, queryFn: () => api<Registry>(endpoint, account) });
  const [armor, setArmor] = useState(() => {
    try { return localStorage.getItem(storage); }
    catch { return undefined; }
  });
  const [key, setKey] = useState<PrivateKey>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [restore, setRestore] = useState(false);

  if (registry.error) return <Retry retry={registry.refetch} text={errorLabel(registry.error)} />;
  if (armor === undefined) return <Retry text="Enable local storage to use encrypted report keys." retry={() => location.reload()}/>;
  if (!registry.data) return <p role="status">Checking report keys…</p>;
  const { own, reviewer } = registry.data;
  const needsFile = restore || (!!own && !armor);
  const isNew = !own && !armor && !needsFile;

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const passphrase = String(data.get("passphrase"));
    setBusy(true);
    setError("");
    try {
      const { makeKey, unlock } = await import("@/lib/seal");
      let candidate = armor;
      if (needsFile) {
        const backup = data.get("backup");
        if (!(backup instanceof File) || !backup.size || backup.size > 25000) throw new Notice("Select your encrypted .asc backup.");
        candidate = await backup.text();
      } else if (isNew) {
        if (data.get("confirm") !== passphrase) throw new Notice("Passphrases must match.");
        candidate = (await makeKey(passphrase)).privateKey;
      }
      if (!candidate) throw new Notice("No report key available.");
      const unlocked = await unlock(candidate, passphrase, own?.fingerprint);
      await assertWallet(wallet);
      localStorage.setItem(storage, candidate);
      setArmor(candidate);
      setRestore(false);
      if (!own) {
        const signature = await wallet.signMessage({ account, message: keyStatement(account, unlocked.getFingerprint(), project.address) });
        await assertWallet(wallet);
        const result = await api<Registry>(endpoint, account, { armor: unlocked.toPublic().armor(), signature });
        cache.setQueryData(queryKey, result);
      }
      form.reset();
      setKey(unlocked);
    } catch (err) { setError(errorLabel(err)); }
    finally { setBusy(false); }
  }

  function backup() {
    if (!armor) return;
    const url = URL.createObjectURL(new Blob([armor], {type: "application/pgp-keys"}));
    const a = document.createElement("a");
    a.href = url;
    a.download = "cipherbounty-" + project.address.slice(0, 10) + "-" + account.slice(0, 10) + ".asc";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }
  if (key && own) return <>
    <div className="between key-strip">
      <span className="hint"><KeyRound size={16}/>Report key <code>{short(own.fingerprint)}</code></span>
      <div className="row"><button className="link" onClick={backup}><Download size={15}/>Save backup</button>
        <button className="link" onClick={() => setKey(undefined)}><LockKeyhole size={15}/>Lock</button></div>
    </div>
    {project.address !== sandbox.address && account === project.triager && !own.approval &&
      <div className="stack-tight">
        <strong>Report key fingerprint</strong>
        <code>{own.fingerprint}</code>
        <p>Share this fingerprint with the sponsor for approval. Keep the backup and passphrase private.</p>
      </div>}
    {children(key, reviewer)}
  </>;
  return <form className="panel stack" onSubmit={onSubmit}>
    <h2>{isNew ? "Create a report key" : needsFile ? "Restore your report key" : "Unlock your report key"}</h2>
    <p>{isNew
      ? "Choose a separate passphrase for encrypted reports. Your wallet signs the public key. Save a backup before switching devices."
      : "Your encrypted key stays on this device. A lost passphrase cannot be reset."}</p>
    <fieldset className="stack" disabled={busy}>
      {needsFile && <label>Encrypted key backup<input type="file" name="backup" required accept=".asc"/></label>}
      <label>Report passphrase<input type="password" name="passphrase" autoComplete={isNew ? "new-password" : "current-password"}
        placeholder={isNew ? "At least 12 characters" : "Unlock locally"} minLength={12} maxLength={256} required /></label>
      {isNew && <label>Confirm passphrase<input name="confirm" type="password" autoComplete="new-password" required /></label>}
      <div className="between">
        <button className="btn" type="submit">{busy ? "Checking key…" : isNew ? "Create and sign key" :
          needsFile ? "Restore key" : own ? "Unlock key" : "Sign and register key"}</button>
        {armor && own && <button className="link" type="button" onClick={() => setRestore(!restore)}>
          {restore ? "Use local key" : "Use backup"}</button>}
      </div>
    </fieldset>
    {error && <p role="alert">{error}</p>}
  </form>;
}
