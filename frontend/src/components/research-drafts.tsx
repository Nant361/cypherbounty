"use client";
import Link from "next/link";
import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { programPath, sandbox, short, type Project } from "@shared/program";
import { draftExpiry, draftKey, draftLifetime } from "@/lib/report-draft";
import { Empty } from "./common";
import type { Session } from "./wallet";

type Draft = {project:Project;expires:number};

export function useResearchDrafts({account}:Session,projects:Project[]) {
  const known = [...new Map([sandbox,...projects].map(p=>[p.address,p])).values()];
  const drafts = useQuery({
    queryKey:["research-drafts",account,known.map(p=>p.address)],
    queryFn:()=>{
      // Distinguish blocked storage from an empty browser before checking expiry metadata.
      if (!localStorage.length) return [];
      return known.flatMap(project=>{
        const expires = draftExpiry(draftKey(project.address,account));
        return expires === null ? [] : [{project,expires}];
      });
    },
    gcTime:0,staleTime:0,
    refetchInterval:query=>{
      const next = query.state.data?.reduce((time,d)=>d.expires ? Math.min(time,d.expires) : time,Infinity);
      return next && Number.isFinite(next) ? Math.max(1,Math.min(next-Date.now(),draftLifetime)) : false;
    },
  });
  const {refetch} = drafts;
  useEffect(()=>{
    const check = ()=>{ void refetch(); };
    window.addEventListener("storage",check);
    window.addEventListener("cb-draft",check);
    return ()=>{
      window.removeEventListener("storage",check);
      window.removeEventListener("cb-draft",check);
    };
  },[refetch]);
  return drafts;
}

export function ResearchDrafts({drafts,ready}:{drafts:Draft[];ready:boolean}) {
  if (!drafts.length) return ready ? <Empty title="No drafts in this browser"
    action={<Link className="btn" href="/programs">Browse programs</Link>}>
    Start a report with this wallet to save an encrypted draft on this device.</Empty> : null;
  return <>
    <p>Drafts stay in this browser for 24 hours after the last save. Unlock your report key to continue.</p>
    <ul className="items">{drafts.map(({project,expires})=>
      <li className="item between" key={project.address}>
        <div><strong>{project.title}</strong><small>{short(project.address)}</small>
          <small>{expires ? "Expires "+new Date(expires).toLocaleString(undefined,{dateStyle:"medium",timeStyle:"short"}) :
            "Unlock your report key to check this draft."}</small></div>
        <Link className="btn secondary" href={programPath(project,"submit")}
          aria-label={"Resume draft for "+project.title}>Resume draft</Link>
      </li>)}
    </ul>
  </>;
}
