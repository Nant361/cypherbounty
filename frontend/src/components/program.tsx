"use client";
import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ArrowRight, ArrowUpRight, CodeXml, Laptop, LockKeyhole, Plus, RefreshCw, ShieldCheck } from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { parseAmount } from "@chain/src/input";
import { days, explorer, programApi, programPath, sandbox, short, type Activity, type Program, type Project } from "@shared/program";
import { useCatalog, useProgram, useProject } from "@/lib/use-program";
import { loginForAssignment, roleActions, roleFor, roleNames, rolePath } from "@/lib/roles";
import { programSearch, replaceProgramView, useProgramLocation } from "@/lib/program-location";
import type { Publication } from "@shared/correspondence";
import { api } from "@/lib/api";
import { usePublicActions } from "./public-actions";
import { Back, CopyAddress, Empty, Retry, USDC } from "./common";
import { ExampleCatalog } from "./example-catalog";
import { intake } from "./intake";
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

type SummaryProps = {
  program?: Program; unavailable: boolean; checking: boolean; refresh: () => void;
};

function ProgramAction({ program, unavailable, checking, refresh }: SummaryProps) {
  const project = useProject();
  const { account, ready, role, canResearch } = usePublicActions();
  if (!ready || !program) return <button className="btn wide" disabled>
    {unavailable ? "Intake unavailable" : "Checking program…"}
  </button>;
  const assignment = roleFor(project, account);
  if (assignment && loginForAssignment(assignment) === role) return <>
    <Link className="btn wide" href={rolePath(project, assignment)}>{roleActions[assignment]}</Link>
    <p className="secure"><LockKeyhole size={15} />
      {assignment === "nominee" ? roleNames[assignment] : roleNames[assignment] + " access"}</p>
  </>;
  const blocked = intake(program, project);
  if (assignment || (!canResearch && !blocked)) return <>
    <Link className="btn secondary wide" href="/login">Choose another role</Link>
    <p className="secure">{assignment === "nominee" ? "Choose Triager to review your invitation." :
      assignment ? "This wallet manages the program." : "Only researchers can submit reports."}</p>
  </>;
  return <>
    {blocked && (program.phase === "Open" || program.phase === "Draft") ?
      <button className="btn secondary wide" disabled={checking} onClick={refresh}>
        <RefreshCw size={16} aria-hidden/>{checking ? "Checking…" : "Check again"}
      </button> :
      !blocked && canResearch ? <Link className="btn wide" href={programPath(project,"submit")}>Submit report</Link> :
      <button className="btn wide" disabled>Intake closed</button>}
    <p className="secure"><LockKeyhole size={15} />{blocked?.message ?? "Encrypted before upload"}</p>
  </>;
}

function Summary(props: SummaryProps) {
  const project = useProject();
  return <aside className="summary">
    <h2>Maximum reward · Testnet</h2>
    <div className={"price" + (project.cap.length > 5 ? " long-price" : "")}>
      <USDC /><strong>{props.program?.cap ?? project.cap}</strong><span>cUSDCMock</span></div>
    <ProgramAction {...props}/>
    <Facts program={props.program}/>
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
const tabNames = { Overview: "", Scope: "scope", Rules: "rules", "Onchain activity": "activity" };

function Disclosures() {
  const project = useProject();
  const query = useQuery({ queryKey: ["disclosures",project.address],
    queryFn: () => api<Publication[]>(programApi(project,"disclosures")) });
  if (query.error) return <Retry retry={query.refetch} text="Could not load published summaries."/>;
  if (!query.data?.length) return null;
  return <section className="stack"><h2>Responsible disclosures</h2>
    <p>The customer and the researcher approved these summaries.</p>
    {query.data.map(item => <article key={item.date} className="stack-tight">
      <time className="subtle" dateTime={item.date}>{new Date(item.date).toLocaleDateString("en-GB")}</time>
      <p className="multiline">{item.text}</p>
    </article>)}
  </section>;
}

function Info({ confirmed }: { confirmed: boolean }) {
  const project = useProject();
  const demo = project.address === sandbox.address;
  const view = useProgramLocation();
  const tab = tabs.find(item => tabNames[item] === view.tab) ?? "Overview";
  const setTab = (item: typeof tabs[number]) => replaceProgramView({ ...view, tab: tabNames[item] });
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
            <div><dt>Customer</dt><dd><CopyAddress value={project.owner}/></dd></div>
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
          <li>The triager decides eligibility. The customer sets a reward within the public limit and available budget.</li>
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
  const view = useProgramLocation();
  const { data, error, refetch, isFetching } = useProgram(initial);
  return <>
    <Back href={"/programs" + programSearch({ ...view, tab:"" })}>All programs</Back>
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
    <div className={"columns " + catalog.details}>
      <Summary unavailable={!!error} program={error ? undefined : data} checking={isFetching} refresh={refetch}/>
      <Info confirmed={!!data && !error}/>
    </div>
    <div className="mobile-facts"><Facts program={data}/></div>
  </>;
}

type Row = { project: Project; search: string };

function ProgramItem({ project, search, read }: Row & { read: ReadStatus }) {
  const { data, error, refetch } = useProgram(undefined, project, read);
  return <ProgramRow project={project} search={search} data={data} retry={error ? refetch : undefined}/>;
}

function ProgramRow({ project, search, data, retry }: Row & { data?: Program; retry?: () => void }) {
  const { account, role } = usePublicActions();
  const current = data?.project ?? project;
  const assignment = roleFor(current, account);
  const label = assignment && loginForAssignment(assignment) === role ? roleNames[assignment] : null;
  return <li>
    <Link className={"item program-item " + catalog.row} href={programPath(project) + search}>
      <span className="grow"><strong>{project.title}</strong>
        <small><code>{short(project.address)}</code> · V{project.version ?? 1}{label && " · " + label}</small></span>
      <span className={catalog.terms}>
        <span className={catalog.reward}><span className={catalog.prefix}>Up to </span>{project.cap} cUSDCMock</span>
        {retry ? <span className="muted">Unavailable</span> : <Phase program={data} project={current}/>}
      </span>
      <ArrowRight size={18} aria-hidden/>
    </Link>
    {retry && <Retry retry={retry}/>}
  </li>;
}

const pageSize = 8;
type ReadStatus = (project: Project, signal: AbortSignal) => Promise<Program>;

// Cancel obsolete queued reads before touching the cache. Once a read starts,
// a newly visible row can reuse it even if the original filter went away.
function statusReader(cache: ReturnType<typeof useQueryClient>): ReadStatus {
  const waiting: Array<() => void> = [];
  let active = 0;
  return async (project, signal) => {
    if (active < pageSize) active++;
    else await new Promise<void>(resolve => waiting.push(resolve));
    try {
      signal.throwIfAborted();
      return await cache.fetchQuery({
        queryKey: ["catalog-status",project.address],
        queryFn: () => api<Program>(programApi(project),undefined,undefined,AbortSignal.timeout(20_000)),
        staleTime: 5000, gcTime: 10_000,
      });
    } finally {
      const next = waiting.shift();
      if (next) next();
      else active--;
    }
  };
}

// Only visible rows poll by default. The explicit Open filter checks the full
// registry in page-sized batches, sharing recent and in-flight status reads.
function useOpenPrograms(projects: Project[] | undefined, enabled: boolean, read: ReadStatus) {
  return useQuery({
    queryKey: ["open-programs",enabled ? projects?.map(p => p.address) : null],
    enabled: enabled && !!projects,
    refetchInterval: 30_000,
    queryFn: async ({ signal }) => {
      const statuses: Record<string,Program | undefined> = {};
      const all = projects ?? [];
      for (let start = 0; start < all.length; start += pageSize) {
        signal.throwIfAborted();
        await Promise.all(all.slice(start,start + pageSize).map(async project => {
          statuses[project.address] = await read(project,signal).catch(() => undefined);
        }));
      }
      return statuses;
    },
  });
}

const mineKey = "cb-catalog:97:mine";
export function Catalog() {
  const { account, ready, role, canCreate } = usePublicActions();
  const { data, error, refetch, isFetching } = useCatalog();
  const view = useProgramLocation();
  const { query,version,sort,page,open } = view;
  const [mineFor,setMineFor] = useState(() => {
    try { return sessionStorage.getItem(mineKey); } catch { return null; }
  });
  const filterOwner = account && (role === "customer" || role === "triager") ? account + ":" + role : undefined;
  const mine = view.mine && !!filterOwner && mineFor === filterOwner;
  useEffect(() => {
    if (view.mine && !mine && ready) replaceProgramView({ ...view, mine:false, page:0 });
  }, [view,mine,ready]);
  const cache = useQueryClient();
  const [read] = useState(() => statusReader(cache));
  const statuses = useOpenPrograms(data,open && !error,read);
  const list = useRef<HTMLUListElement>(null);
  if (error) return <ExampleCatalog retry={refetch} busy={isFetching}/>;
  const keyword = query.trim().toLowerCase();
  const matches = (data ?? []).filter(p => {
    if (version && String(p.version ?? 1) !== version) return false;
    if (mine) {
      const assignment = roleFor(statuses.data?.[p.address]?.project ?? p,account);
      if (!assignment || loginForAssignment(assignment) !== role) return false;
    }
    return [p.title, p.address, ...p.scope].some(s => s.toLowerCase().includes(keyword));
  });
  const checking = open && !statuses.data;
  const incomplete = open && !!statuses.data && matches.some(p => !statuses.data[p.address]);
  const results = open ? matches.filter(project => {
    const status = statuses.data?.[project.address];
    return status && !intake(status,status.project ?? project);
  }) : matches;
  if (sort === "reward") results.sort((a,b) => {
    const left = parseAmount(a.cap), right = parseAmount(b.cap);
    return left > right ? -1 : left < right ? 1 : 0;
  });
  const pages = Math.ceil(results.length / pageSize);
  const index = Math.max(0, Math.min(page, pages - 1));
  const start = index * pageSize;
  const search = programSearch({ ...view, mine, page:index, tab:"" });
  function update(change: Partial<typeof view>) {
    replaceProgramView({ ...view, mine, page:0, tab:"", ...change });
  }
  function changePage(next: number) {
    update({ page:next });
    requestAnimationFrame(() => list.current?.querySelector("a")?.focus());
  }
  function clear() {
    update({ query:"", version:"", sort:"registry", open:false, mine:false });
  }
  return <div className="page stack">
    <div className="between"><h1>Programs</h1>
      {canCreate && data && <Link className="btn" href="/programs/new"><Plus size={17}/>Create program</Link>}
    </div>
    <p>Compare reward limits on BSC Testnet. Open a program to check its scope and rules.</p>
    <div className={catalog.filters}>
      <label>Find a program<input type="search" maxLength={120} placeholder="Name, escrow address or scope"
        value={query} onChange={event => update({ query:event.target.value })}/></label>
      <label>Version<select value={version} onChange={event => update({ version:event.target.value })}>
        <option value="">All</option><option value="1">V1</option><option value="2">V2</option>
      </select></label>
      <label>Sort by<select value={sort} onChange={event => update({ sort:event.target.value })}>
        <option value="registry">Registry order</option><option value="reward">Highest reward</option>
      </select></label>
    </div>
    <div className={"between " + catalog.summary}>
      <div className="row">
        <label className="check"><input type="checkbox" checked={open} onChange={event => update({ open:event.target.checked })}/>
          Open only</label>
        <p role="status">{!data ? "Loading programs…" : checking ? "Checking intake…" :
          results.length + (results.length === 1 ? " program" : " programs")}</p>
        {(query || version || mine || open || sort !== "registry") && <button className="link" onClick={clear}>Clear filters</button>}
      </div>
      {filterOwner && <button className="btn secondary" aria-pressed={mine} onClick={() => {
        setMineFor(filterOwner);
        try { sessionStorage.setItem(mineKey,filterOwner); } catch { /* Keep filtering available in memory. */ }
        update({ mine:!mine });
      }}>
        {mine ? "Show all programs" : "My programs"}</button>}
    </div>
    {incomplete && <Retry retry={statuses.refetch} text="Some programs couldn’t be checked. Only confirmed open programs are shown."/>}
    {data && !checking && (results.length ? <>
      <div className={"items catalog " + catalog.directory}>
        <div className={catalog.columns} aria-hidden>
          <span>Program</span><span>Maximum reward</span><span>Status</span>
        </div>
        <ul ref={list} className={catalog.list}>
          {results.slice(start, start + pageSize).map(p => open ?
            <ProgramRow key={p.address} project={p} search={search} data={statuses.data?.[p.address]}/> :
            <ProgramItem key={p.address} project={p} search={search} read={read}/>)}
        </ul>
      </div>
      {pages > 1 && <nav className="between" aria-label="Program pages">
        <button className="btn secondary" disabled={!index} onClick={() => changePage(index - 1)}>Previous</button>
        <span role="status">{index + 1} of {pages}</span>
        <button className="btn secondary" disabled={index + 1 === pages} onClick={() => changePage(index + 1)}>Next</button>
      </nav>}
    </> : <Empty title="No matching programs">
      {open ? "Clear Open only to include programs that aren’t accepting reports." :
        mine ? "This wallet has no matching programs in this role." : "Try another name, escrow address, scope or version."}</Empty>)}
  </div>;
}
