"use client";
import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ArrowRight, FileText, LayoutDashboard, LockKeyhole, Minus, Play, Plus, Receipt, Wallet, X } from "lucide-react";
import { useCatalog } from "@/lib/use-program";
import { lastProgramPath, programTitle, rememberProgram } from "@/lib/program-memory";
import { purgeExpiredDrafts } from "@/lib/report-draft";
import { sandbox, short } from "@shared/program";
import { Bnb, Modal } from "./common";
import { WalletButton } from "./wallet";
import { usePublicActions } from "./public-actions";
import { WorkLinks } from "./my-work";
import styles from "./navbar.module.css";

function sections(program: string, { guest, signedIn, canCreate, canResearch }: ReturnType<typeof usePublicActions>,
  readOnly: boolean) {
  const projects = [];
  if (guest) projects.push({ href: program + "/workspace", label: "Workspace", icon: LayoutDashboard });
  if (canCreate && !readOnly) projects.push({ href: "/programs/new", label: "Create program", icon: Plus });
  const research = canResearch ? [
    { href: program + "/reports", label: "My reports", icon: FileText },
    { href: program + "/rewards", label: "Rewards", icon: Wallet },
  ] : [];
  if (!signedIn && canResearch) research.push({ href: "/dashboard", label: "Dashboard", icon: LayoutDashboard });
  return [
    { name: "Projects", links: projects },
    { name: signedIn ? "My work" : "Researchers", links: research },
    { name: "Resources", links: [
      { href: "/demo", label: "Guided demo", icon: Play },
      { href: "/demo/playground", label: "Privacy playground", icon: LockKeyhole },
      { href: "/demo#receipts", label: "Testnet receipts", icon: Receipt },
    ] },
  ].filter(group => group.links.length || group.name === "My work");
}

type Disclosure = { name: string; hover: boolean; program: string };

export function Navbar({ pathname }: { pathname: string }) {
  const actions = usePublicActions();
  const { account, ready, guest } = actions;
  // Read the catalog state without starting registry requests on public demo pages.
  const catalog = useCatalog(false);
  const scoped = pathname.match(/^\/programs\/0x[a-fA-F0-9]{40}(?=\/|$)/)?.[0];
  const sandboxPage = ["/workspace", "/customer", "/sponsor", "/triage", "/reports", "/rewards", "/submit"].includes(pathname);
  const [mobile, setMobile] = useState(false);
  const [open, setOpen] = useState<Disclosure>();
  const desktop = useRef<HTMLElement>(null);
  const menu = useRef<HTMLButtonElement>(null);
  useEffect(() => { purgeExpiredDrafts(); }, []);
  useEffect(() => {
    if (sandboxPage && ready) rememberProgram(account, sandbox.address);
  }, [account, ready, sandboxPage]);

  function show(name: string, hover: boolean) {
    const program = scoped ?? (sandboxPage ? "" : lastProgramPath(account));
    setOpen({ name, hover, program });
  }

  function close() {
    setOpen(undefined);
    setMobile(false);
  }
  function dismissMobile() {
    close();
    requestAnimationFrame(() => menu.current?.focus({ preventScroll: true }));
  }

  useEffect(() => {
    const small = window.matchMedia("(max-width: 960px)");
    small.addEventListener("change", close);
    return () => small.removeEventListener("change", close);
  }, []);

  useEffect(() => {
    if (!open || mobile) return;
    const nav = desktop.current!;
    function dismiss(event: PointerEvent) {
      if (!nav.contains(event.target as Node)) setOpen(undefined);
    }
    function escape(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      if (nav.contains(document.activeElement)) nav.querySelector<HTMLButtonElement>("[aria-expanded=true]")?.focus();
      setOpen(undefined);
    }
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("keydown", escape);
    };
  }, [open, mobile]);

  function groups() {
    const program = scoped ?? open?.program ?? "";
    const address = program.slice("/programs/".length) || sandbox.address;
    return sections(program, actions, !!catalog.error).map(({ name, links }) => {
      const expanded = open?.name === name;
      const work = name === "My work";
      const id = "nav-" + name.replaceAll(" ", "-");
      const active = work ? /\/(work|dashboard|customer|sponsor|triage|reports|rewards|submit)$/.test(pathname) :
        links.some(link => link.href === pathname);
      return <div key={name} className={styles.group}
        onPointerEnter={event => {
          if (mobile || event.pointerType !== "mouse" || expanded || desktop.current?.querySelector("a:focus-visible")) return;
          show(name, true);
        }}
        onPointerLeave={() => {
          if (expanded && open.hover && !desktop.current?.querySelector("a:focus-visible")) setOpen(undefined);
        }}
        onBlur={event => {
          if (!mobile && expanded && !event.currentTarget.contains(event.relatedTarget)) setOpen(undefined);
        }}>
        <button className={styles.trigger} aria-expanded={expanded} aria-controls={id} data-current={active}
          onClick={() => expanded && !open.hover ? setOpen(undefined) : show(name, false)}>
          {name}
          {mobile && (expanded ? <Minus size={18} aria-hidden/> : <Plus size={18} aria-hidden/>)}
        </button>
        <div id={id} className={styles.panel} data-work={work} hidden={!expanded}>
          {expanded && <div className={styles.links}>
            {work && <WorkLinks close={close}/>}
            {((name === "Projects" && guest) || (work && links.length > 0)) && <p className={styles.context} id={id + "-program"}>
              <span>{programTitle(account,address) ?? "Selected program"}</span>
              <code>{short(address)}</code>
            </p>}
            {links.map(({ href, label, icon: Icon }) =>
              <Link key={href} href={href} prefetch={false}
                aria-describedby={work || label === "Workspace" ? id + "-program" : undefined}
                aria-current={pathname === href ? "page" : undefined} onClick={close}>
                <Icon size={17} aria-hidden/>{label}
              </Link>)}
            {work && <Link href="/login" prefetch={false} onClick={close}>
              <ArrowRight size={17} aria-hidden/>Choose another role
            </Link>}
          </div>}
        </div>
      </div>;
    });
  }

  const network = <span className={styles.network}><Bnb/>BSC Testnet</span>;
  const explore = <Link className="btn secondary" href="/programs" prefetch={false}
    aria-current={pathname === "/programs" ? "page" : undefined} onClick={close}>
    Explore bounties{mobile && <ArrowRight size={16} aria-hidden/>}
  </Link>;

  const bar = <div className={"container " + styles.frame}>
    <Link href="/" aria-label="CipherBounty" className={styles.brand} onClick={close}>
      <Image src="/cipher.png" alt="" priority width={44} height={44}/><span>CipherBounty</span>
    </Link>
    {!mobile && <nav ref={desktop} aria-label="Main" className={styles.desktop}>{groups()}</nav>}
    <div className={styles.actions}>
      {!mobile && explore}
      <WalletButton onOpen={close}/>
      {mobile ? <button className={"btn secondary " + styles.menu} aria-label="Close dialog" onClick={dismissMobile}>
        <X size={18} aria-hidden/>
      </button> : <button ref={menu} className={"btn secondary " + styles.menu} aria-label="Open navigation menu"
        aria-haspopup="dialog" onClick={() => setMobile(true)}>Menu</button>}
    </div>
  </div>;

  return <header className={styles.header}>
    <div className={styles.utility}><div className={"container " + styles.frame}>{network}</div></div>
    {mobile ? <Modal title="Navigation" close={dismissMobile}>
      {bar}
      <nav aria-label="Mobile" className={"container " + styles.mobile}>
        {groups()}
        {explore}
      </nav>
      {network}
    </Modal> : bar}
  </header>;
}
