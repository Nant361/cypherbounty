import { useQuery } from "@tanstack/react-query";
import type { Session } from "@/components/wallet";
import { programApi, type Report } from "@shared/program";
import { api } from "./api";

export function useReports(session: Session, view: "inbox" | "funding" | "mine" | "rewards", enabled = true) {
  return useQuery({
    queryKey: ["reports", session.project.address, view, session.account, session.project.triagerEpoch],
    queryFn: () => api<Report[]>(programApi(session.project, "reports?view=" + view), session.account),
    enabled, staleTime: 0, refetchInterval: 30_000,
  });
}
