"use client";
import { useSyncExternalStore } from "react";

function subscribe(update: () => void) {
  window.addEventListener("popstate",update);
  window.addEventListener("cb-program-view",update);
  return () => {
    window.removeEventListener("popstate",update);
    window.removeEventListener("cb-program-view",update);
  };
}

// Keep search edits synchronous. Replacing the URL avoids adding one history
// entry per keystroke and lets Back return directly to the filtered catalog.
export function useProgramLocation() {
  const search = useSyncExternalStore(subscribe, () => window.location.search, () => "");
  const params = new URLSearchParams(search);
  const version = params.get("version");
  const page = Number(params.get("page"));
  return {
    query: (params.get("q") ?? "").slice(0,120),
    version: version === "1" || version === "2" ? version : "",
    sort: params.get("sort") === "reward" ? "reward" : "registry",
    open: params.get("status") === "open",
    mine: params.get("mine") === "1",
    page: Number.isSafeInteger(page) && page > 0 ? page - 1 : 0,
    tab: params.get("tab") ?? "",
  };
}

type View = ReturnType<typeof useProgramLocation>;

// Forward only public list settings. No return URLs or wallet addresses.
export function programSearch(view: View) {
  const params = new URLSearchParams();
  if (view.query) params.set("q",view.query);
  if (view.version) params.set("version",view.version);
  if (view.sort === "reward") params.set("sort","reward");
  if (view.open) params.set("status","open");
  if (view.mine) params.set("mine","1");
  if (view.page > 0) params.set("page",String(view.page + 1));
  if (view.tab) params.set("tab",view.tab);
  return params.size ? "?" + params.toString() : "";
}

export function replaceProgramView(view: View) {
  window.history.replaceState(null,"",window.location.pathname + programSearch(view) + window.location.hash);
  window.dispatchEvent(new Event("cb-program-view"));
}
