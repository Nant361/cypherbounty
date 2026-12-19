"use client";
import Image from "next/image";
import Link from "next/link";
import { useRef, useState } from "react";
import { ArrowRight, ArrowUpRight, CodeXml, Laptop, LockKeyhole, Plus, RefreshCw, ShieldCheck } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { parseAmount } from "@chain/src/input";
import { days, explorer, programApi, programPath, sandbox, short, type Activity, type Program, type Project } from "@shared/program";
import { useCatalog, useProgram, useProject } from "@/lib/use-program";
import type { Publication } from "@shared/correspondence";
import { api } from "@/lib/api";
import { useIdentity } from "./wallet";
import { Back, CopyAddress, Empty, Retry, USDC } from "./common";
import { ExampleCatalog } from "./example-catalog";
import { intake, managesProgram } from "./intake";
import catalog from "./catalog.module.css";

function Phase({ program, project }: { program?: Program; project: Project }) {
  if (!program) return <span className="status">Checking…</span>;
  const blocked = intake(program, project);
  return <span className={"status" + (blocked ? "" : " positive")}>
    <i />{blocked?.label ?? "Open"}</span>;
}

function Facts({ program }: { program?: Program }) {
  const project = useProject();
  return <dl className="facts">
    <div><dt>Program type</dt><dd>{project.address === sandbox.address ? "Public sandbox" : "Public testnet"}</dd></div>
    <div><dt>Reward token</dt><dd>cUSDCMock</dd></div>
    <div><dt>Settlement window</dt><dd>{days(program?.settlement ?? project.settlement)}</dd></div>
  </dl>;
}

function Summary({ program, unavailable, checking, refresh }: {
  program?: Program; unavailable: boolean; checking: boolean; refresh: () => void;
}) {
  const project = useProject();
  const { account } = useIdentity();
  const manages = managesProgram(project, account);
  const blocked = program && intake(program, project);
  return <aside className="summary">
    <h2>Maximum reward · Testnet</h2>
    <div className={"price" + (project.cap.length > 5 ? " long-price" : "")}>
      <USDC /><strong>{program?.cap ?? project.cap}</strong><span>cUSDCMock</span></div>
    {manages ? <Link className="btn wide" href={programPath(project, "workspace")}>Open workspace</Link> :
      blocked && (program?.phase === "Open" || program?.phase === "Draft") ?
        <button className="btn secondary wide" disabled={checking} onClick={refresh}>
          <RefreshCw size={16} aria-hidden/>{checking ? "Checking…" : "Check again"}
        </button> :
      program?.phase === "Open" ? <Link className="btn wide" href={programPath(project,"submit")}>Submit report</Link> :
      <button className="btn wide" disabled>{program ? "Intake closed" : unavailable ? "Intake unavailable" : "Checking program…"}</button>}
    <p className="secure"><LockKeyhole size={15} />{manages ? account === project.owner ? "Sponsor access" :
      account === project.nominee ? "Triager invitation" : "Triager access" : blocked?.message ?? "Encrypted before upload"}</p>
    <Facts program={program}/>
  </aside>;
}

async function fetchActivity(project: Project, page: number) {
  const path = "activity" + (page ? "?page=" + page : "");
  const response = await fetch("/api/" + programApi(project, path), { cache: "no-store" });
  if (!response.ok) throw new Error("Activity unavailable");
  const entries: Activity[] = await response.json();
  return { entries, partial: response.headers.get("X-CB-Activity-Partial") === "1",
    more: response.headers.get("X-CB-Activity-More") === "1" };
}

function ActivityList() {
  const project = useProject();
  const [page,setPage] = useState(0);
  const { data, error, refetch, isFetching } = useQuery({
    queryKey: ["activity", project.address, page], queryFn: () => fetchActivity(project,page),
    refetchInterval: page ? false : 30_000, gcTime: 60_000,
  });
  const notice = error ? "Refresh failed. Showing the last confirmed activity." :
    data?.partial ? "Some confirmed activity is unavailable. Refresh to try again." : null;
  return <section className="stack">
    <div className="between"><h2>Onchain activity</h2>
      {data && <button className="link" disabled={isFetching} onClick={() => refetch()}><RefreshCw size={15} />Refresh</button>}
    </div>
    <p>Confirmed transactions on BSC Testnet. The contract keeps amounts encrypted.</p>
    {data && notice && <p className="notice" role="status">{notice}</p>}
    {!data && (isFetching ? <p role="status">Reading confirmed events…</p> :
      <Retry text="Could not load activity from BSC Testnet." retry={refetch}/>)}
    {data && (data.entries.length === 0 ? <p>No confirmed operations yet.</p> :
      <ul className="items">{data.entries.map(event =>
        <li key={event.hash + ":" + event.logIndex}><a className="item" href={explorer + "/tx/" + event.hash} target="_blank" rel="noreferrer">
          <span className="grow"><strong>{event.action}</strong>
            <small>Block {event.block} · <code>{short(event.hash)}</code></small>
          </span>
          <span className={"status" + (event.outcome === "Paid" ? " positive" : "")}>{event.outcome}</span>
          <ArrowUpRight size={17} /></a></li>)}</ul>)}
    {(page > 0 || data?.more) && <div className="between">
      <button className="btn secondary" disabled={!page || isFetching} onClick={()=>setPage(page-1)}>Newer</button>
      <span className="subtle">Page {page+1}</span>
      <button className="btn secondary" disabled={!data?.more || isFetching} onClick={()=>setPage(page+1)}>Older</button>
    </div>}
  </section>;
}
const tabs = ["Overview", "Scope", "Rules", "Onchain activity"] as const;

function Disclosures() {
  const project = useProject();
  const query = useQuery({ queryKey: ["disclosures",project.address],
    queryFn: () => api<Publication[]>(programApi(project,"disclosures")) });
  if (query.error) return <Retry retry={query.refetch} text="Could not load published summaries."/>;
  if (!query.data?.length) return null;
  return <section className="stack"><h2>Responsible disclosures</h2>
    <p>These summaries were approved by both the sponsor and the researcher.</p>
    {query.data.map(item => <article key={item.date} className="stack-tight">
      <time className="subtle" dateTime={item.date}>{new Date(item.date).toLocaleDateString("en-GB")}</time>
      <p className="multiline">{item.text}</p>
    </article>)}
  </section>;
}

function Info({ confirmed }: { confirmed: boolean }) {
  const project = useProject();
  const demo = project.address === sandbox.address;
  const [tab, setTab] = useState<typeof tabs[number]>("Overview");
  return <div className="info-column">
    <nav className="tabs" aria-label="Program details">
      {tabs.map(item => <button key={item} onClick={() => setTab(item)} aria-pressed={item === tab}>
        {item === "Onchain activity" ? <>Onchain<span className="desktop-only">&nbsp;activity</span></> : item}
      </button>)}
    </nav>
    <div className="tab-body">
      {!demo && tab === "Overview" && <>
        <section><h2>About the program</h2><p className="multiline">{project.description}</p></section>
        <section>
          <div className="between"><h2>In scope</h2>
            <button className="link" onClick={() => setTab("Scope")}>View scope <ArrowRight size={17}/></button></div>
          <ul className="items project-scope">{project.scope.map(s => <li key={s}>{s}</li>)}</ul>
        </section>
        <section><h2>Program contacts</h2>
          <dl className="facts settings">
            <div><dt>Sponsor</dt><dd><CopyAddress value={project.owner}/></dd></div>
            {project.initialTriager && project.initialTriager !== project.triager &&
              <div><dt>Initial triager</dt><dd><CopyAddress value={project.initialTriager}/></dd></div>}
            <div><dt>{project.version === 2 && !confirmed ? "Last known triager" : "Triager"}</dt>
              <dd><CopyAddress value={project.triager}/></dd></div>
          </dl>
          <a className="link" href={explorer + "/tx/" + project.deployHash} target="_blank" rel="noreferrer">
            View deployment on BscScan <ArrowUpRight size={16}/></a>
        </section>
      </>}
      {!demo && tab === "Scope" && <section><h2>In scope</h2>
        <p>Choose one of these items when you submit a test report.</p>
        <ul className="items project-scope">{project.scope.map(s => <li key={s}>{s}</li>)}</ul>
      </section>}
      {demo && tab === "Overview" && <>
        <section><h2>About the program</h2><p>Try the full disclosure flow with a synthetic finding. Your report is encrypted in your browser and shared only with the assigned triager.</p></section>
        <section>
          <div className="between"><h2>In scope</h2>
            <button className="link" onClick={() => setTab("Scope")}>View scope <ArrowRight size={17}/></button></div>
          <ul className="items">
            <li><a className="item" href={explorer + "/address/" + project.address} target="_blank" rel="noreferrer">
              <CodeXml/><span className="grow"><strong>ProgramEscrow.sol</strong><small>Smart contract</small></span>
              <ArrowUpRight size={18}/></a></li>
            <li><button className="item" onClick={() => setTab("Scope")}>
              <Laptop/><span className="grow"><strong>Reward workflow</strong><small>Web application</small></span>
              <ArrowRight size={18}/></button></li>
          </ul>
        </section>
      </>}
      {demo && tab === "Scope" && <>
        <section><h2>ProgramEscrow.sol</h2><p>Use the sandbox on BSC Testnet to try funding, reward reservation and claims with mock tokens. Include the expected status and the status you saw.</p></section>
        <section><h2>Reward workflow</h2><p>Use a fictional example to describe a problem with a report, review, wallet connection or reward display. Include your browser and the step where it happened.</p></section>
        <section><h2>Out of scope</h2><p>Mainnet contracts, third-party services, personal information and real funds are outside this sandbox.</p></section>
      </>}
      {tab === "Rules" && <>
        {!demo && <section><h2>Program rules</h2><p className="multiline">{project.rules}</p></section>}
        <section><h2>{demo ? "Sandbox rules" : "Testnet rules"}</h2><ol className="rules">
          <li>Use one test wallet for your report and reward. Keep a backup of your report key.</li>
          <li>Submit one synthetic issue per report. Never include passwords, wallet secrets or personal data.</li>
          <li>The triager decides eligibility. The sponsor sets a reward within the public limit and available budget.</li>
          <li>Only a reserved reward can be claimed. cUSDCMock is a test token with no financial value.</li>
        </ol></section>
        <section><h2>What stays private</h2><p>The report body, title and severity are encrypted. The server sees the accounts and review status. Wallet addresses, transaction times and outcomes are public.</p></section>
        {!demo && <section className="stack-tight">
          <h2>Policy hash</h2>
          <p>The escrow stores this hash of the public terms and program settings.</p>
          <code>{project.policyHash}</code>
          <a className="link proof" href={explorer + "/tx/" + project.deployHash} target="_blank" rel="noreferrer">
            View deployment on BscScan <ArrowUpRight size={16}/></a>
        </section>}
      </>}
      {tab === "Overview" && <Disclosures/>}
      {tab === "Onchain activity" ? <ActivityList /> : <p className="hint"><ShieldCheck size={18}/>Use test data only. Do not submit real vulnerabilities.</p>}
    </div>
  </div>;
}

export function ProgramDetail({ initial }: { initial?: Program }) {
  const project = useProject();
  const { data, error, refetch, isFetching } = useProgram(initial);
  return <>
    <Back href="/programs">All programs</Back>
    <section className={"banner" + (project.address === sandbox.address ? "" : " registered")} aria-labelledby="program">
      <div className="landscape">
        <Image src="/escrow.png" alt="" fill quality={90} sizes="(max-width: 700px) 165vw, (max-width: 960px) 900px, 1280px"
          loading="eager" fetchPriority="high" />
      </div>
      <div className="intro">
        <div className="title-row"><h1 id="program">{project.title}</h1>
          {error ? <span className="status">Status unavailable</span> : <Phase program={data} project={project}/>}</div>
        <p>{project.address === sandbox.address ? project.description :
          "Your browser encrypts each report for you and the assigned triager."}</p>
        <div className="meta"><CopyAddress value={project.address} />
          <span className="zama"><LockKeyhole size={16} />Powered by Zama</span></div>
      </div>
    </section>
    {error && <Retry retry={refetch} text="Could not verify the current status. You can still review the terms and activity."/>}
    <div className="columns"><Info confirmed={!!data && !error}/>
      <Summary unavailable={!!error} program={error ? undefined : data} checking={isFetching} refresh={refetch}/>
    </div>
    <div className="mobile-facts"><Facts program={data}/></div>
  </>;
}

function ProgramItem({ project }: { project: Project }) {
  const { data, error, refetch } = useProgram(undefined, project);
  const { account } = useIdentity();
  const current = data?.project ?? project;
  const role = current.owner === account ? "Sponsor" : current.triager === account ? "Triager" :
    account && current.nominee === account ? "Nominee" : null;
  return <li>
    <Link className={"item program-item " + catalog.row} href={programPath(project)}>
      <span className="grow"><strong>{project.title}</strong>
        <small><code>{short(project.address)}</code> · V{project.version ?? 1}{role && " · " + role}</small></span>
      <span className={catalog.terms}>
        <span className={catalog.reward}><span className={catalog.prefix}>Up to </span>{project.cap} cUSDCMock</span>
        {error ? <span className="muted">Unavailable</span> : <Phase program={data} project={current}/>}
      </span>
      <ArrowRight size={18} aria-hidden/>
    </Link>
    {error && <Retry retry={refetch}/>}
  </li>;
}

// Only visible rows poll the chain. Filtering and sorting use the full registry.
const pageSize = 8;
export function Catalog() {
  const { account } = useIdentity();
  const { data, error, refetch, isFetching } = useCatalog();
  const [query, setQuery] = useState("");
  const [mineFor, setMineFor] = useState<typeof account>();
  const mine = !!account && mineFor === account;
  if (mineFor && !mine) setMineFor(undefined);
  const [version, setVersion] = useState("");
  const [sort, setSort] = useState("registry");
  const [page, setPage] = useState(0);
  const list = useRef<HTMLUListElement>(null);
  if (error) return <ExampleCatalog retry={refetch} busy={isFetching}/>;
  const keyword = query.trim().toLowerCase();
  const results = (data ?? []).filter(p =>
    (!version || String(p.version ?? 1) === version) &&
    (!mine || p.owner === account || p.triager === account || p.nominee === account) &&
    [p.title, p.address, ...p.scope].some(s => s.toLowerCase().includes(keyword)));
  if (sort === "reward") results.sort((a,b) => {
    const left = parseAmount(a.cap), right = parseAmount(b.cap);
    return left > right ? -1 : left < right ? 1 : 0;
  });
  const pages = Math.ceil(results.length / pageSize);
  const index = Math.max(0, Math.min(page, pages - 1));
  const start = index * pageSize;
  function changePage(next: number) {
    setPage(next);
    requestAnimationFrame(() => list.current?.querySelector("a")?.focus());
  }
  function clear() {
    setPage(0);
    setMineFor(undefined);
    setQuery("");
    setVersion("");
    setSort("registry");
  }
  return <div className="page stack">
    <div className="between"><h1>Programs</h1>
      {data && <Link className="btn" href="/programs/new"><Plus size={17}/>Create program</Link>}
    </div>
    <p>Compare reward limits on BSC Testnet. Open a program to check its scope and rules.</p>
    <div className={catalog.filters}>
      <label>Find a program<input type="search" placeholder="Name, escrow address or scope"
        value={query} onChange={event => { setPage(0); setQuery(event.target.value); }}/></label>
      <label>Version<select value={version} onChange={event => { setPage(0); setVersion(event.target.value); }}>
        <option value="">All</option><option value="1">V1</option><option value="2">V2</option>
      </select></label>
      <label>Sort by<select value={sort} onChange={event => { setPage(0); setSort(event.target.value); }}>
        <option value="registry">Registry order</option><option value="reward">Highest reward</option>
      </select></label>
    </div>
    <div className={"between " + catalog.summary}>
      <div className="row">
        <p role="status">{data ? results.length + (results.length === 1 ? " program" : " programs") : "Loading programs…"}</p>
        {(query || version || mine || sort !== "registry") && <button className="link" onClick={clear}>Clear filters</button>}
      </div>
      {account && <button className="btn secondary" aria-pressed={mine} onClick={() => { setPage(0); setMineFor(mine ? undefined : account); }}>
        {mine ? "Show all programs" : "My programs"}</button>}
    </div>
    {data && (results.length ? <>
      <div className={"items catalog " + catalog.directory}>
        <div className={catalog.columns} aria-hidden>
          <span>Program</span><span>Maximum reward</span><span>Status</span>
        </div>
        <ul ref={list} className={catalog.list}>
          {results.slice(start, start + pageSize).map(p => <ProgramItem key={p.address} project={p}/>)}
        </ul>
      </div>
      {pages > 1 && <nav className="between" aria-label="Program pages">
        <button className="btn secondary" disabled={!index} onClick={() => changePage(index - 1)}>Previous</button>
        <span role="status">{index + 1} of {pages}</span>
        <button className="btn secondary" disabled={index + 1 === pages} onClick={() => changePage(index + 1)}>Next</button>
      </nav>}
    </> : <Empty title="No matching programs">
      {mine ? "This wallet has no matching sponsor or triager assignments." : "Try another name, escrow address, scope or version."}</Empty>)}
  </div>;
}
