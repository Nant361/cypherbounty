import { decodeFunctionData, encodeFunctionData, getAddress, isAddressEqual, parseAbi, type Address, type Hex } from "viem";
import { token } from "@shared/program";
import { chain } from "@shared/network";
import { Notice } from "./api";

export const underlying = getAddress("0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC");
const abi = parseAbi([
  "function mint(address,uint256)", "function approve(address,uint256) returns (bool)",
  "function wrap(address,uint256)", "function underlying() view returns (address)",
  "function rate() view returns (uint256)", "function decimals() view returns (uint8)",
  "function symbol() view returns (string)", "function balanceOf(address) view returns (uint256)",
  "function allowance(address,address) view returns (uint256)",
]);
export async function wrappingState(account: Address, rpc = chain) {
  const asset = { address: token, abi };
  const mock = { address: underlying, abi };
  const [source,rate,symbol,decimals,plainDecimals,balance,allowance] = await rpc.multicall({
    allowFailure: false, contracts: [
      { ...asset, functionName: "underlying" }, { ...asset, functionName: "rate" },
      { ...asset, functionName: "symbol" }, { ...asset, functionName: "decimals" },
      { ...mock, functionName: "decimals" }, { ...mock, functionName: "balanceOf", args: [account] },
      { ...mock, functionName: "allowance", args: [account,token] },
    ],
  });
  if (!isAddressEqual(source,underlying) || rate !== 1n || symbol !== "cUSDCMock" || decimals !== 6 || plainDecimals !== 6) {
    throw new Notice("The mock token or wrapper has changed.");
  }
  return { balance, allowance };
}
export function wrappingCall(action: "mint" | "approve" | "wrap", account: Address, amount: bigint) {
  if (amount < 0n || (amount === 0n && action !== "approve") || amount > 10_000_000n) {
    throw new Notice("Prepare up to 10 mock tokens per transaction.");
  }
  return { to: action === "wrap" ? token : underlying,
    data: encodeFunctionData({ abi, functionName: action, args: [action === "approve" ? token : account, amount] }) };
}
export function checkWrappingCall(account: Address, to: Address, data: Hex) {
  const call = decodeFunctionData({ abi, data });
  if (call.functionName === "mint" || call.functionName === "approve" || call.functionName === "wrap") {
    const expected = wrappingCall(call.functionName,account,call.args[1]);
    if (expected.to === to && data === expected.data) return call;
  }
  throw new Notice("The test token request did not match this wallet.");
}
