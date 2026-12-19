import { bscTestnet } from "viem/chains";
import { isAddress, isAddressEqual, maxUint64, maxUint256, zeroAddress, zeroHash, type Address, type Hex } from "viem";

/** Parse a positive, dot-decimal cUSDCMock amount without floating point or rounding. */
export function parseAmount(input: string): bigint {
  if (typeof input !== "string" || !/^(0|[1-9]\d{0,13})(\.\d{1,6})?$/.test(input)) {
    throw new TypeError("Use a decimal amount with up to six fractional digits");
  }
  const [whole, fraction = ""] = input.split(".");
  const value = BigInt(whole + fraction.padEnd(6, "0"));
  if (value === 0n || value > maxUint64) throw new RangeError("Amount outside positive uint64 range");
  return value;
}

export function checkAddress(address: Address) {
  if (!isAddress(address) || address === zeroAddress) throw new TypeError("Expected a nonzero address");
}

export function checkWord(value: Hex) {
  if (!/^0x[0-9a-fA-F]{64}$/.test(value) || value === zeroHash) {
    throw new TypeError("Expected a nonzero bytes32 value");
  }
}

export function checkProof(proof: Hex) {
  if (!/^0x([0-9a-fA-F]{2})+$/.test(proof)) throw new TypeError("Missing or malformed proof");
}

export type AwardConsent = {
  awardId: Hex;
  recipient: Address;
  nonce: bigint;
  deadline: bigint;
};

export function awardConsentTypedData(escrow: Address, consent: AwardConsent) {
  checkAddress(escrow);
  const { awardId, recipient, nonce, deadline } = consent;
  checkWord(awardId);
  checkAddress(recipient);
  if (isAddressEqual(recipient, escrow)) throw new TypeError("The escrow cannot receive an award");
  if (typeof nonce !== "bigint" || nonce < 0n || nonce > maxUint256 ||
      typeof deadline !== "bigint" || deadline <= 0n || deadline > maxUint256) {
    throw new RangeError("Invalid consent nonce or deadline");
  }
  return {
    domain: { name: "CipherBounty", version: "1", chainId: bscTestnet.id, verifyingContract: escrow },
    primaryType: "AwardConsent",
    types: {
      AwardConsent: [
        { name: "awardId", type: "bytes32" },
        { name: "recipient", type: "address" },
        { name: "nonce", type: "uint256" },
        { name: "deadline", type: "uint256" },
      ],
    },
    message: { awardId, recipient, nonce, deadline },
  } as const;
}
