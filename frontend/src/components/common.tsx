"use client";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, Check, Copy, ExternalLink, X } from "lucide-react";
import Link from "next/link";
import { toast } from "sonner";
import { explorer, short } from "@shared/program";

export function Back({ href = "/", children = "Back to program" }: { href?: string; children?: ReactNode }) {
  return <Link href={href} className="back"><ArrowLeft size={18} />{children}</Link>;
}

type DialogProps = { title: string; close: () => void; children: ReactNode };

export function Modal({ title, close, children, heading }: DialogProps & { heading?: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    dialog.querySelector<HTMLElement>("[data-initial-focus]")?.focus();
    return () => dialog.close();
  }, []);
  return <dialog ref={ref} onCancel={event => {
    // Escape dismisses only the top dialog, e.g. manual copy inside Connect wallet.
    event.stopPropagation();
    close();
  }} aria-labelledby={heading} aria-label={heading ? undefined : title}
    onClick={event => { if (event.target === ref.current) close(); }}>
    {children}
  </dialog>;
}

export function Dialog({ title, close, children }: DialogProps) {
  const heading = useId();
  return <Modal title={title} close={close} heading={heading}>
    <section className="dialog-body">
      <div className="between"><h2 id={heading}>{title}</h2>
        <button className="icon" onClick={close} aria-label="Close dialog"><X size={18} /></button>
      </div>
      {children}
    </section>
  </Modal>;
}

export function CopyAddress({ value, full = false }: { value: string; full?: boolean }) {
  const [copied,setCopied] = useState(false);
  const [manual,setManual] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1600);
    return () => clearTimeout(timer);
  }, [copied]);
  return <span className="address">
    <code title={value}>{full ? value : short(value)}</code>
    <button className="icon" aria-label={copied ? "Address copied" : "Copy address"} title="Copy address"
      onClick={async () => {
        try { await navigator.clipboard.writeText(value); setCopied(true); toast.success("Address copied"); }
        catch { setManual(true); }
      }}>{copied ? <Check /> : <Copy />}</button>
    <a className="icon" href={explorer + "/address/" + value} aria-label="View address on BscScan"
      title="View address on BscScan" rel="noreferrer" target="_blank"><ExternalLink /></a>
    {manual && <Dialog title="Copy address" close={() => setManual(false)}>
      <p>Clipboard access is unavailable. Select the full address below to copy it manually.</p>
      <label>Address<input readOnly value={value} onFocus={event => event.currentTarget.select()}/></label>
    </Dialog>}
  </span>;
}

export function USDC() {
  return <svg aria-hidden="true" width="38" height="38" viewBox="0 0 40 40" className="usdc">
    <circle cx="20" cy="20" r="20" fill="#2775ca" />
    <g stroke="#fff" strokeWidth="2.15" strokeLinecap="round" fill="none">
      <path d="M15 6.9a14 14 0 0 0 0 26.2M25 6.9a14 14 0 0 1 0 26.2M20 10v3m0 14v3M25 16c-.9-4.3-10-4-10 .4 0 5.5 10 1.5 10 7 0 4.7-9.3 5-10.3.1"/>
    </g>
  </svg>;
}

export function Bnb() {
  return <svg aria-hidden="true" width="20" height="20" fill="#eaa200" viewBox="0 0 24 24">
    <path d="M12 0 4.6 7.4 7.4 10.2 12 5.6l4.6 4.6 2.8-2.8ZM0 12l2.8-2.8L5.6 12l-2.8 2.8Zm18.4 0 2.8-2.8L24 12l-2.8 2.8ZM12 24l-7.4-7.4 2.8-2.8 4.6 4.6 4.6-4.6 2.8 2.8Zm-3-12 3-3 3 3-3 3Z"/>
  </svg>;
}

export function Empty({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return <section className="empty"><h2>{title}</h2><p>{children}</p>{action}</section>;
}

export function Retry({ retry, text = "Unable to read the program on BSC Testnet." }:
  { retry: () => void; text?: string }) {
  return <div className="feedback" role="alert">{text}
    <button className="link" type="button" onClick={retry}>Retry</button>
  </div>;
}
