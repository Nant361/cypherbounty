import { chromium } from "@playwright/test";

export const origin = "http://127.0.0.1:3097";
export const launch = () => chromium.launch(process.env.PLAYWRIGHT_CHANNEL === "chromium"
  ? {} : { channel: process.env.PLAYWRIGHT_CHANNEL || "chrome" });
export const button = (scope, name) => scope.getByRole("button", { name, exact: true });
export const link = (scope, name) => scope.getByRole("link", { name, exact: true });

/** Expose only the wallet's EIP-1193 interface. Signing stays in the test process. */
export async function injectWallet(page, address, request, initialChain = 97, appOrigin = origin) {
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(appOrigin)) throw Error("Use an isolated local origin");
  await page.exposeBinding("walletRequest", async ({ frame }, method, params) => {
    if (frame !== page.mainFrame() || new URL(frame.url()).origin !== appOrigin) throw Error("Wrong origin");
    return request(method, params);
  });
  await page.addInitScript(({ address, initialChain, origin }) => {
    if (window.top !== window || location.origin !== origin) return;
    const listeners = new Map();
    const connected = () => sessionStorage.getItem("test-connected") === "yes";
    let accounts = [address];
    let chainId = sessionStorage.getItem("test-chain") ?? "0x" + initialChain.toString(16);
    function notify(name, data) {
      for (const handler of listeners.get(name) ?? []) handler(data);
    }
    window.ethereum = {
      on(name, handler) {
        if (!listeners.has(name)) listeners.set(name, new Set());
        listeners.get(name).add(handler);
        return this;
      },
      removeListener(name, handler) {
        listeners.get(name)?.delete(handler);
        return this;
      },
      async request({ method, params = [] }) {
        if (method === "eth_chainId") return chainId;
        if (method === "eth_accounts") return connected() ? accounts : [];
        if (method === "wallet_requestPermissions" || method === "eth_requestAccounts") {
          sessionStorage.setItem("test-connected", "yes");
          return method === "eth_requestAccounts" ? accounts :
            [{ parentCapability: "eth_accounts", caveats: [{ type: "restrictReturnedAccounts", value: accounts }] }];
        }
        if (method === "wallet_switchEthereumChain") {
          if (params[0].chainId !== "0x61") throw Error("Unexpected chain");
          chainId = "0x61";
          sessionStorage.setItem("test-chain",chainId);
          notify("chainChanged", chainId);
          return null;
        }
        if (method === "wallet_revokePermissions") {
          sessionStorage.removeItem("test-connected");
          return null;
        }
        if (!connected() || chainId !== "0x61") throw Error("Disconnected");
        return window.walletRequest(method, params);
      },
    };
    window.testSwitchAccount = (address) => {
      accounts = [address];
      notify("accountsChanged", accounts);
    };
  }, { address, initialChain, origin:appOrigin });
}

export async function chooseRole(page, role) {
  const dialog = page.getByRole("dialog",{name:"Log in as"});
  await dialog.getByRole("button",{name:new RegExp("^"+role+"\\b")}).click();
  await page.getByRole("dialog",{name:"Log in as "+role}).waitFor();
}

export async function connect(page, path, appOrigin = origin, role) {
  await page.goto(appOrigin + path, { waitUntil: "domcontentloaded" });
  await button(page.getByRole("banner"),"Log in").click();
  const section = new URL(path,appOrigin).pathname.split("/").at(-1);
  const choice = role ?? (["workspace","customer","sponsor","new"].includes(section) ? "Customer" :
    section === "triage" ? "Triager" : "Researcher");
  await chooseRole(page,choice);
  await button(page, "Browser wallet").click();
}

export async function signIn(page) {
  await button(page.locator("main"), "Sign in").click();
  await page.waitForFunction(() => !document.querySelector("main .empty h2")?.textContent?.startsWith("Sign in"));
}
