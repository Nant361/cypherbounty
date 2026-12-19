"use client";
import { useQuery } from "@tanstack/react-query";
import { createContext, useContext } from "react";
import { api } from "./api";
import { programApi, sandbox, type Program, type Project } from "@shared/program";

export const ProjectContext = createContext<Project>(sandbox);
export const useProject = () => useContext(ProjectContext);

export function useCatalog(enabled = true) {
  return useQuery({ queryKey: ["catalog"], queryFn: () => api<Project[]>("programs"), enabled,
    refetchInterval: 60_000, staleTime: 0 });
}

export function useProgram(initial?: Program, item?: Project, read?: (project: Project, signal: AbortSignal) => Promise<Program>) {
  const selected = useProject();
  const project = item ?? selected;
  return useQuery({
    queryKey: ["program", project.address], initialData: initial,
    queryFn: read ? ({ signal }) => read(project,signal) : () => api<Program>(programApi(project)),
    refetchInterval: query => query.state.data?.pending ? 6000 : 30_000,
    staleTime: 10_000,
  });
}
