"use client";
import { useEffect, useState } from "react";
import { Check, Copy } from "lucide-react";
import { programPath, type Project } from "@shared/program";
import { Dialog } from "./common";

export function CopyPublic(props: { project: Project } | { fingerprint: string }) {
  const [manual, setManual] = useState("");
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1800);
    return () => clearTimeout(timer);
  }, [copied]);
  const label = "project" in props ? "workspace link" : "fingerprint";
  async function copy() {
    const value = "project" in props ?
      new URL(programPath(props.project, "workspace"), window.location.origin).href : props.fingerprint;
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
    } catch {
      setManual(value);
    }
  }
  return <>
    <button type="button" className="link" onClick={copy} aria-live="polite">
      {copied ? <><Check size={15} aria-hidden/>{"project" in props ? "Workspace link copied" : "Fingerprint copied"}</> :
        <><Copy size={15} aria-hidden/>Copy {label}</>}
    </button>
    {manual && <Dialog title={"Copy " + label} close={() => setManual("")}>
      <p>Clipboard access is unavailable. Select and copy the value below.</p>
      <label>{"project" in props ? "Workspace link" : "Public fingerprint"}
        <input readOnly value={manual} onFocus={event => event.currentTarget.select()}/>
      </label>
    </Dialog>}
  </>;
}
