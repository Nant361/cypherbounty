import { useQuery } from "@tanstack/react-query";
import { useSyncExternalStore } from "react";
import type { Session } from "@/components/wallet";
import { programApi, programPath, type Project, type Report } from "@shared/program";
import { api } from "./api";

function subscribe(listener: () => void) {
  window.addEventListener("hashchange",listener);
  window.addEventListener("popstate",listener);
  return () => {
    window.removeEventListener("hashchange",listener);
    window.removeEventListener("popstate",listener);
  };
}

// A client transition can render the new route before Next commits its URL.
// Recheck on subscription and on history navigation, including Back/Forward.
export function useLinkedReport(project: Project, page: "rewards" | "reports") {
  return useSyncExternalStore(subscribe,()=>{
    const path = location.pathname.toLowerCase();
    if (path !== programPath(project,page).toLowerCase() &&
        path !== "/programs/" + project.address.toLowerCase() + "/" + page) return;
    return location.hash.match(/^#report-([a-f0-9-]{36})$/i)?.[1];
  },()=>undefined);
}

export function useReports(session: Session, view: "inbox" | "funding" | "mine" | "rewards", enabled = true) {
  return useQuery({
    queryKey: ["reports", session.project.address, view, session.account, session.project.triagerEpoch],
    queryFn: () => api<Report[]>(programApi(session.project, "reports?view=" + view), session.account),
    enabled, staleTime: 0, refetchInterval: 30_000,
  });
}
