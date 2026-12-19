"use client";
import { useCallback, useEffect, useImperativeHandle, useRef, useState, type RefObject } from "react";
import type { PrivateKey } from "openpgp";
import type { Session } from "@/components/wallet";
import { assignment, reportDraft } from "./report-draft";
import { Notice } from "./api";
import type { SubmissionAttempt } from "./seal";
import type { Attachment } from "./evidence";

type LockGuard = RefObject<(() => Promise<boolean>) | null>;
type State = "loading" | "empty" | "restored" | "saving" | "saved" | "unreadable" | "failed";

const warn = () => window.confirm("Your latest edits have not been saved. Leave and lose these edits?");

export function useReportDraft({ project, account }: Session, secret: PrivateKey, beforeLockRef: LockGuard, submitting: boolean) {
  const form = useRef<HTMLFormElement>(null);
  const [store] = useState(() => reportDraft(project, account, secret));
  const [state, setState] = useState<State>("loading");
  const [error, setError] = useState("");
  const [rotated, setRotated] = useState(false);
  const [hasEvidence, setHasEvidence] = useState(false);
  const [restoredFiles, setRestoredFiles] = useState<Attachment[]>([]);
  const [confirm, setConfirm] = useState(false);
  const [attempt, setAttempt] = useState<SubmissionAttempt>();
  const timer = useRef<number | undefined>(undefined);
  const pending = useRef<FormData | null>(null);
  const writing = useRef<{ data: FormData; job: Promise<boolean> } | null>(null);
  const currentReviewer = assignment(project);

  useEffect(() => {
    let active = true;
    store.load().then(draft => {
      const f = form.current;
      if (!active || !f) return;
      if (!draft) return setState("empty");
      const { files, ...fields } = draft.fields;
      if (files?.length) {
        const evidence = new DataTransfer();
        for (const file of files) {
          const bytes = Uint8Array.from(atob(file.data), c => c.charCodeAt(0));
          evidence.items.add(new File([bytes], file.name, {type:file.type}));
        }
        const input = f.elements.namedItem("evidence") as HTMLInputElement;
        input.files = evidence.files;
        if (input.files.length !== files.length) throw new Error();
        setRestoredFiles(files);
        setHasEvidence(true);
      }
      for (const [name, value] of Object.entries(fields)) {
        (f.elements.namedItem(name) as HTMLInputElement).value = value;
      }
      setRotated(draft.reviewer !== currentReviewer);
      setAttempt(draft.attempt);
      setState("restored");
    }).catch(() => {
      if (!active) return;
      setError("Could not restore your encrypted draft. Check your backup before discarding it.");
      setState("unreadable");
    });
    return () => { active = false; };
  }, [currentReviewer, store]);

  const flush = useCallback(async () => {
    window.clearTimeout(timer.current);
    const data = pending.current;
    if (!data) return true;
    if (writing.current?.data === data) return writing.current.job;
    const job = store.save(data).then(() => {
      if (pending.current !== data) return false;
      pending.current = null;
      setState("saved");
      setError("");
      return true;
    }).catch(err => {
      if (pending.current === data) {
        setState("failed");
        setError(err instanceof Notice ? err.message :
          "Draft not saved. Free up space on this device or reduce the size of your evidence.");
      }
      return false;
    });
    writing.current = { data, job };
    try {
      return await job;
    } finally {
      if (writing.current?.job === job) writing.current = null;
    }
  }, [store]);

  useImperativeHandle(beforeLockRef, () => async function lock() {
    if (submitting) return false;
    const saved = await flush();
    // The user can start submitting while the last edit is being encrypted.
    return beforeLockRef.current === lock && (saved || warn());
  }, [beforeLockRef, flush, submitting]);
  useEffect(() => {
    function unload(event: BeforeUnloadEvent) {
      if (pending.current) event.preventDefault();
    }
    function navigate(event: MouseEvent) {
      const link = event.target instanceof Element && event.target.closest<HTMLAnchorElement>("a[href]");
      if (pending.current && link && link.target !== "_blank" && !event.metaKey && !event.ctrlKey && !warn()) {
        event.preventDefault();
      }
    }
    window.addEventListener("beforeunload", unload);
    document.addEventListener("click", navigate, true);
    return () => {
      window.removeEventListener("beforeunload", unload);
      document.removeEventListener("click", navigate, true);
      // A session can expire or a wallet can change before the debounce finishes.
      if (pending.current) void flush();
    };
  }, [flush]);

  function edit() {
    pending.current = new FormData(form.current!);
    const evidence = pending.current.get("evidence");
    setHasEvidence(evidence instanceof File && !!evidence.name);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(flush, 350);
    setState("saving");
  }
  async function remember(data: FormData, identity: SubmissionAttempt) {
    if (!await flush()) throw new Notice("Save your encrypted draft before submitting.");
    try {
      // Keep recovery data inside the author's signed draft. Never send without a durable ID.
      await store.save(data, identity);
      setAttempt(identity);
      setState("saved");
    } catch (err) {
      if (err instanceof Notice) throw err;
      throw new Notice("Nothing was sent. Free up space to save your submission on this device, then try again.");
    }
  }
  const clear = useCallback(() => {
    window.clearTimeout(timer.current);
    store.clear();
    pending.current = null;
    form.current?.reset();
    setHasEvidence(false);
    setRestoredFiles([]);
    setRotated(false);
    setConfirm(false);
    setAttempt(undefined);
    setError("");
    setState("empty");
  }, [store]);
  return [form, { state, error, rotated, hasEvidence, restoredFiles, edit, confirm, setConfirm, clear, flush, attempt, remember }] as const;
}
