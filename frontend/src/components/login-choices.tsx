import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { continueHere, logins, type Login } from "@/lib/roles";
import styles from "./login.module.css";

type ChoiceProps = { close?: () => void; select?: (role: Login) => void; local?: { pathname: string; choose: (role: Login) => void } };

export function LoginChoices({ close, local, select }: ChoiceProps) {
  return <nav className={styles.roles} aria-label="Choose a role">
    {(Object.keys(logins) as Login[]).map(id => {
      const role = logins[id];
      const label = <>
        <span><strong>{role.title}</strong><small>{role.description}</small></span>
        <ChevronRight size={16} aria-hidden/>
      </>;
      return local && continueHere(local.pathname,id) ?
        <button type="button" key={id} onClick={() => local.choose(id)}>{label}</button> :
        <Link key={id} href={"/login/" + id} onClick={close} prefetch={false}
          onNavigate={select ? event => { event.preventDefault(); select(id); } : undefined}>{label}</Link>;
    })}
  </nav>;
}
