"use client";
import { useEffect, useRef, useState } from "react";
import type { PrivateKey } from "openpgp";
import type { Session } from "@/components/wallet";
import { draftLifetime } from "./report-draft";

type Fields = { text: string; amount?: string; severity?: string; base: number };
type Kind = "feedback" | "recommendation" | "disclosure";
const pending = new Map<string, Promise<void>>();

async function read(name: string, secret: PrivateKey): Promise<Fields | undefined> {
  await pending.get(name);
  const raw = sessionStorage.getItem(name);
  if (!raw) return;
  const { expires, ciphertext } = JSON.parse(raw);
  if (!Number.isSafeInteger(expires) || expires <= Date.now()) {
    sessionStorage.removeItem(name);
    return;
  }
  const { decrypt, readMessage } = await import("openpgp");
  const result = await decrypt({ message: await readMessage({armoredMessage:ciphertext}),
    decryptionKeys:secret, verificationKeys:secret.toPublic(), expectSigned:true,
    config:{maxDecompressedMessageSize:64_000} });
  await result.signatures[0].verified;
  const saved = JSON.parse(result.data);
  if (saved.name !== name || saved.expires !== expires || typeof saved.fields?.text !== "string" ||
      !Number.isSafeInteger(saved.fields.base)) throw Error();
  return saved.fields;
}

// Finish the latest edit even if the report folds while the key is signing.
// Earlier writes cannot overwrite later edits or restore a discarded draft.
function persist(name: string, secret: PrivateKey, fields: Fields) {
  const previous = pending.get(name);
  const operation: Promise<void> = Promise.resolve(previous).catch(()=>{}).then(async () => {
    if (pending.get(name) !== operation) return;
    const { encrypt, createMessage } = await import("openpgp");
    const expires = Date.now() + draftLifetime;
    const text = JSON.stringify({name,expires,fields});
    const ciphertext = await encrypt({message:await createMessage({text}), signingKeys:secret,
      encryptionKeys:secret.toPublic(), format:"armored"});
    if (pending.get(name) === operation) sessionStorage.setItem(name,JSON.stringify({expires,ciphertext}));
  }).finally(()=>{ if (pending.get(name) === operation) pending.delete(name); });
  pending.set(name,operation);
  return operation;
}

export function useReviewDraft(session: Session, id: string, kind: Kind, secret: PrivateKey) {
  const {project,account} = session;
  const name = ["cb-review-v1",project.address,account,id,kind,
    kind === "disclosure" ? "" : project.triagerEpoch ?? 1,secret.getFingerprint()].join(":");
  const [fields,setFields] = useState<Fields>();
  const [status,setStatus] = useState<"loading"|"empty"|"saving"|"restored"|"saved"|"failed"|"unreadable">("loading");
  const revision = useRef(0);
  useEffect(()=>{
    let active = true;
    void read(name,secret).then(value=>{
      if (!active) return;
      setFields(value);
      setStatus(value ? "restored" : "empty");
    },()=>{ if (active) setStatus("unreadable"); });
    return ()=>{ active = false; };
  },[name,secret]);
  const atRisk = !!fields || status === "failed" || status === "saving";
  useEffect(()=>{
    if (!atRisk) return;
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = true;
    }
    window.addEventListener("beforeunload",warn);
    return ()=>window.removeEventListener("beforeunload",warn);
  },[atRisk]);
  useEffect(()=>{
    if (status !== "failed") return;
    function protect(event: MouseEvent) {
      if (!(event.target instanceof Element) || !event.target.closest("a,button") ||
          event.target.closest("[data-review-editor]")) return;
      if (!window.confirm("This edit could not be saved. Continue and risk losing it?")) {
        event.preventDefault();
        event.stopPropagation();
      }
    }
    document.addEventListener("click",protect,true);
    return ()=>document.removeEventListener("click",protect,true);
  },[status]);
  function edit(value: Fields) {
    const cursor = ++revision.current;
    setFields(value);
    setStatus("saving");
    void persist(name,secret,value).then(()=>{
      if (cursor === revision.current) setStatus("saved");
    },()=>{ if (cursor === revision.current) setStatus("failed"); });
  }
  function clear() {
    revision.current++;
    pending.delete(name);
    setFields(undefined);
    try { sessionStorage.removeItem(name); setStatus("empty"); }
    catch { setStatus("unreadable"); }
  }
  const message = {
    empty:"", loading:"Checking for local edits…", saving:"Saving encrypted edits…",
    saved:"Encrypted in this tab for up to 24 hours. Closing the tab clears local edits.",
    restored:"Restored encrypted edits from this tab. Send or save before closing the tab.",
    failed:"Could not save edits. Keep this report open until you send or save.",
    unreadable:"Could not open local edits. Check browser storage before replacing them.",
  }[status];
  return { fields, edit, clear, message, loading:status === "loading", warning:status === "failed" || status === "unreadable",
    discard: () => {
      if ((fields || status === "unreadable") && !window.confirm("Discard these unsent edits?")) return false;
      clear();
      return true;
    } };
}
