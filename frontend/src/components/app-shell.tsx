"use client";
import { usePathname } from "next/navigation";
import { createConfig, injected, useConnection, WagmiProvider } from "wagmi";
import { bscTestnet } from "viem/chains";
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Moon, Sun } from "lucide-react";
import { Toaster } from "sonner";
import { rpcTransport } from "@shared/network";
import { api } from "@/lib/api";
import { returningLogin } from "@/lib/roles";
import { Navbar } from "./navbar";
import { LoginScope, RoleBoundary, WalletScope } from "./wallet";

function subscribeTheme(onChange: () => void) {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  return () => observer.disconnect();
}

function Theme() {
  const dark = useSyncExternalStore(subscribeTheme,
    () => document.documentElement.dataset.theme === "dark", () => false);
  return <button className="link" onClick={() => {
    const theme = dark ? "light" : "dark";
    document.documentElement.dataset.theme = theme;
    try { localStorage.setItem("cb-theme", theme); } catch {}
  }}>{dark ? <Sun size={16}/> : <Moon size={16} />}{dark ? "Light mode" : "Dark mode"}</button>;
}

function Isolated({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const [client] = useState(() => new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0, staleTime: 5000 } },
  }));
  useEffect(() => () => { client.removeQueries({ type: "inactive" }); }, [client]);
  return <QueryClientProvider client={client}><WalletScope>
    <a className="skip" href="#content">Skip to content</a>
    <Navbar key={pathname} pathname={pathname}/>
    <main className="container" id="content"><RoleBoundary>{children}</RoleBoundary></main>
    <footer className="container"><span>CipherBounty <span className="muted">/</span> BSC Testnet</span><Theme/></footer>
    <Toaster position="bottom-right" duration={3200} />
  </WalletScope></QueryClientProvider>;
}
function IdentityBoundary({ children }: { children: ReactNode }) {
  const connection = useConnection();
  const active = connection.isConnected && connection.chainId === 97 ? connection.address : undefined;
  const previous = useRef(active);
  useEffect(() => {
    const old = previous.current;
    previous.current = active;
    if (old && old !== active) void api("auth/logout", old, {}).catch(() => {
      // Local state is still discarded immediately. Server sessions expire in one hour.
    });
  }, [active]);
  return <Isolated key={connection.address + "-" + connection.chainId}>{children}</Isolated>;
}
export function AppShell({ children }: { children: ReactNode }) {
  // Restore only a connection that followed a role choice in this tab.
  const [resume] = useState(returningLogin);
  const [config] = useState(() => createConfig({
    chains: [bscTestnet], ssr: true, connectors: [injected({ shimDisconnect: true })],
    transports: { [bscTestnet.id]: rpcTransport() },
  }));
  return <WagmiProvider config={config} reconnectOnMount={!!resume}>
    <LoginScope initial={resume}><IdentityBoundary>{children}</IdentityBoundary></LoginScope>
  </WagmiProvider>;
}
