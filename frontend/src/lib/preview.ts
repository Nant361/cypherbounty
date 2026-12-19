import { parseAmount } from "@chain/src/input";
import trace from "@chain/demo-v2.json";
import { display } from "@shared/program";

const available = parseAmount(String(trace.before));
const limit = parseAmount(String(trace.cap));

/** An independent trial always starts after the first payout in the guided demo. */
export function checkRequest(input: string) {
  const value = parseAmount(input);
  const approved = value <= limit && value <= available;
  return { amount:display(value), status:approved ? 4 : 3, remaining:display(approved ? available - value : available) };
}
