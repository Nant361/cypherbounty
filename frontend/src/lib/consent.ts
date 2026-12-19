import { bytesToHex, type Hex } from "viem";
import { awardConsentTypedData } from "@chain/src/input";
import type { Consent } from "@shared/program";
import { assertWallet } from "./use-wallet";
import type { Session } from "@/components/wallet";

export const randomWord = () => bytesToHex(crypto.getRandomValues(new Uint8Array(32)));
export async function signConsent({ account, wallet, project }: Session, awardId: Hex): Promise<Consent> {
  const nonce = BigInt(randomWord());
  const deadline = Math.floor(Date.now() / 1000) + 30 * 86400;
  const typedData = awardConsentTypedData(project.address, {
    awardId, recipient: account, nonce, deadline: BigInt(deadline),
  });
  const signer = await assertWallet(wallet);
  const signature = await wallet.signTypedData({ account: signer, ...typedData });
  await assertWallet(wallet);
  return { awardId, nonce: nonce.toString(), deadline, signature };
}
