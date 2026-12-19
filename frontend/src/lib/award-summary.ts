import { useQuery } from "@tanstack/react-query";
import { isAddressEqual, type Address, type Hex } from "viem";
import { chain } from "@shared/network";
import { accepted, escrowAt, statuses, type Award, type Review } from "@shared/program";

type Candidate = {id:string; state:Review; author?: Address; awardId?: Hex};

// Only accepted references may leave the browser. Verify the recipient before
// attributing a reservation or a payment to anyone.
export function useAwardSummary(vault: Address, wallet: Address, reports?: Candidate[]) {
  const rows = reports?.filter(r=>accepted(r.state)) ?? [];
  return useQuery({
    queryKey:["award-summary",vault,wallet,rows.map(r=>[r.id,r.awardId,r.author])],
    enabled: !!reports, retry:false, staleTime:0, refetchInterval:30_000, gcTime:0,
    queryFn:async()=>{
      const escrow = escrowAt(vault);
      const states: Record<string,Award["state"]> = {};
      if (!rows.length) return states;
      const values = await chain.multicall({allowFailure:false,contracts:rows.flatMap(row=>{
        if (!row.awardId) throw Error("Missing reference");
        const args = [row.awardId] as const;
        return [{...escrow,args,functionName:"statusOf" as const},{...escrow,args,functionName:"recipientOf" as const}];
      })});
      rows.forEach((row,index)=>{
        const status = values[index*2], recipient = values[index*2+1];
        if (typeof status !== "number" || !statuses[status] || typeof recipient !== "string" ||
            (status > 0 && !isAddressEqual(row.author ?? wallet,recipient))) throw Error("Unverified reward");
        states[row.id] = statuses[status];
      });
      return states;
    },
  });
}
