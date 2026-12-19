// Preloaded only by the isolated production browser test. The settlement check
// must see the same synthetic chain as the report, even inside the Next server.
const nativeFetch = globalThis.fetch;
globalThis.fetch = (input,options) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (["bsc-testnet-rpc.publicnode.com","bsc-testnet-dataseed.bnbchain.org"].includes(url.hostname)) {
    return nativeFetch(process.env.CB_DISCLOSURE_RPC,options);
  }
  return nativeFetch(input,options);
};
