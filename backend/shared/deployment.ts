import { encodeDeployData, type Address } from "viem";
import { programEscrowAbi } from "@chain/src/abi";
import { creationBytecode } from "@chain/src/bytecode";
import { creationBytecode as v2 } from "@chain/src/bytecodeV2";
import { parseAmount } from "@chain/src/input";
import { policyHash } from "./policy";
import { token, type Policy } from "./program";

export function deploymentData(owner: Address, policy: Policy) {
  return encodeDeployData({
    abi: programEscrowAbi, bytecode: policy.version === 2 ? v2 : creationBytecode,
    args: [token, policy.triager, parseAmount(policy.cap), policy.settlement, policyHash(owner, policy)],
  });
}
