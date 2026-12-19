"use client";

import Link from "next/link";
import { ArrowUpRight, ChevronDown, ChevronUp } from "lucide-react";
import { useState } from "react";
import release from "@chain/deployments/bsc-release.json";
import lab from "@chain/deployments/bsc-lab.json";
import sandboxPayment from "@chain/deployments/bsc-web.json";
import { days, explorer, sandbox, short } from "@shared/program";
import { Empty } from "./common";

// Keep examples outside the query cache. A snapshot must never authorize a role or enable a form.
const examples = [
  { ...sandbox, version:1, payment:sandboxPayment.transactions.finalizeClaim },
  { ...lab.policy, version:1, address:lab.vault, payment:lab.transactions.finalizeClaim },
  { ...release.policy, address:release.vault, payment:release.transactions.finalizeClaim },
];

function Example({ project }: { project: typeof examples[number] }) {
  const [open,setOpen] = useState(false);
  const id = "terms-" + project.address;
  return <li>
    <button type="button" className="item program-item" aria-expanded={open} aria-controls={id}
      onClick={()=>setOpen(!open)}>
      <span className="grow"><strong>{project.title}</strong>
        <small>V{project.version} · <code>{short(project.address)}</code> · Up to {project.cap} cUSDCMock</small>
      </span>
      {open ? <ChevronUp size={18} aria-hidden/> : <ChevronDown size={18} aria-hidden/>}
    </button>
    <div id={id} hidden={!open}>
      <div className="details stack-tight">
        <p>{project.description}</p>
        <h3>Scope</h3>
        <p>{project.scope.join(" · ")}</p>
        <h3>Rules</h3>
        <p>{project.rules}</p>
        <p>Settlement window · {days(project.settlement)}</p>
        <div className="row">
          <a className="link" href={explorer+"/address/"+project.address} target="_blank" rel="noreferrer">
            Contract on BscScan <ArrowUpRight size={16} aria-hidden/></a>
          <a className="link" href={explorer+"/tx/"+project.payment} target="_blank" rel="noreferrer">
            Payout on BscScan <ArrowUpRight size={16} aria-hidden/></a>
        </div>
      </div>
    </div>
  </li>;
}

export function ExampleCatalog({ retry, busy }: { retry: () => void; busy: boolean }) {
  const [query,setQuery] = useState("");
  const results = examples.filter(project=>[project.title,project.address,...project.scope]
    .some(item=>item.toLowerCase().includes(query.trim().toLowerCase())));
  return <div className="page narrow stack">
    <div className="between"><h1>Programs</h1><Link className="link" href="/demo">Guided demo</Link></div>
    <div className="notice">
      <div className="grow" style={{flexBasis:300}} role="status">
        <strong>Read-only examples</strong>
        <p>The registry is unavailable. You can read saved program rules and check payouts.
          Live status, program creation and reports need the registry.</p>
      </div>
      <button className="btn secondary" disabled={busy} onClick={retry}>{busy ? "Checking…" : "Retry registry"}</button>
    </div>
    <label>Find a program<input type="search" placeholder="Name, escrow address or scope"
      value={query} onChange={event=>setQuery(event.target.value)}/></label>
    {results.length ? <ul className="items catalog">{results.map(project=>
      <Example key={project.address} project={project}/>)}</ul> :
      <Empty title="No matching programs" action={<button className="btn secondary" onClick={()=>setQuery("")}>
        Clear filters</button>}>Try a different program name or address.</Empty>}
    <p>Running locally? Start PostgreSQL with <code>npm run web:db</code> in a second terminal, then retry.</p>
  </div>;
}
