"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { programApi, short } from "@shared/program";
import { forLogin, logins, rolePath, roleNames, workDestination, workItems, type Login } from "@/lib/roles";
import { api } from "@/lib/api";
import { useCatalog } from "@/lib/use-program";
import { Empty, Retry } from "./common";
import { AuthGate, useIdentity, WalletOptions } from "./wallet";
import styles from "./role-layout.module.css";
import loginStyles from "./login.module.css";

export function WorkLinks({ close, login }: { close?: () => void; login?: Login }) {
  const { account, signedIn } = useIdentity();
  const router = useRouter();
  const pathname = usePathname();
  const catalog = useCatalog(signedIn && login !== "researcher");
  const [checking,setChecking] = useState(false);
  const [incomplete,setIncomplete] = useState(false);
  const items = catalog.data && account ? workItems(catalog.data, account) : [];
  const matches = forLogin(items,login);
  const ready = login === "researcher" || (catalog.data && !catalog.error && !catalog.isFetching && !checking);
  const destination = !close && ready && account && signedIn && workDestination(items,login);

  useEffect(() => {
    if (destination) router.replace(destination);
  }, [destination, router]);

  // A nomination can happen outside the app. Scoped reads sync assignments in the registry.
  async function checkAssignments() {
    setChecking(true);
    try {
      const changing = catalog.data?.filter(p=>p.version === 2) ?? [];
      let failed = false;
      for (let start = 0; start < changing.length; start += 4) {
        const batch = changing.slice(start,start+4);
        const result = await Promise.allSettled(batch.map(p =>
          api(programApi(p),undefined,undefined,AbortSignal.timeout(15_000))));
        if (result.some(r=>r.status === "rejected")) failed = true;
      }
      setIncomplete(failed);
      await catalog.refetch();
    } finally { setChecking(false); }
  }

  if (destination) return <p role="status">Opening your dashboard…</p>;
  if (!close && catalog.isPending) return <p role="status">Checking program assignments…</p>;
  const triage = login === "triager";
  const check = <button type="button" className="link" onClick={checkAssignments}
    disabled={checking || catalog.isFetching}>{checking ? "Checking assignments…" : "Check assignments"}</button>;
  const unavailable = incomplete && <p role="alert">Some assignments could not be checked. Retry or open the invitation link.</p>;
  if (login && !matches.length && !catalog.error) return <>
    <Empty title={triage ? "No triage assignments" : "No programs yet"} action={triage ? check :
      <Link className="btn" href="/programs/new">Create program</Link>}>
      {triage ? "Use the wallet the customer assigned to the program. If you received an invitation, open its link to accept." :
        "Create your first program with this wallet or connect the wallet that owns an existing one."}
    </Empty>
    {unavailable}
  </>;
  return <>
    {!close && !catalog.error && <p>{login ? "Choose a program to open." :
      "Choose a program to manage or open your own reports."}</p>}
    <div className={styles.choices}>
      {!login && <Link href="/dashboard" onClick={close} aria-current={pathname === "/dashboard" ? "page" : undefined}>
        <strong>Researcher dashboard</strong>
        <span>My reports and rewards</span>
      </Link>}
      {catalog.isPending ? <p role="status">Checking programs…</p> :
        catalog.error ? <Retry retry={catalog.refetch} text="Could not load your program assignments."/> :
        matches.map(({project, role}) => {
          const href = rolePath(project,role);
          return <Link key={href} href={href} prefetch={false} onClick={close}
            aria-current={pathname === href ? "page" : undefined}>
            <strong>{roleNames[role]}</strong>
            <span>{project.title} · <code>{short(project.address)}</code></span>
          </Link>;
        })}
      {triage && !catalog.error && check}
      {unavailable}
      {close && <Link href="/login" onClick={close} prefetch={false}>Choose another role</Link>}
    </div>
  </>;
}

export function LoginPage({ role }: { role: Login }) {
  const { account, isReconnecting, signedIn } = useIdentity();
  const {title,description} = logins[role];
  return <div className={loginStyles.page}>
    <header>
      <h1>{signedIn ? title + " programs" : "Log in as " + title}</h1>
      {!signedIn && <p>{description}</p>}
    </header>
    {!account && !isReconnecting ? <div className={loginStyles.action}>
      <WalletOptions role={role}/>
    </div> : <AuthGate>{() => <WorkLinks login={role}/>}</AuthGate>}
    <Link className="link" href="/login">Choose another role</Link>
  </div>;
}

export function WorkPage() {
  return <div className="page narrow stack">
    <h1>My work</h1>
    <AuthGate>{() => <WorkLinks/>}</AuthGate>
  </div>;
}
