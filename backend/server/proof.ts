import { z } from "zod";
import { Problem } from "./problem";

const pull = /^https:\/\/github\.com\/([a-zA-Z0-9][a-zA-Z0-9-]{0,38})\/([a-zA-Z0-9_-][a-zA-Z0-9_.-]{0,99})\/pull\/([1-9][0-9]{0,9})$/;
const result = z.object({
  number: z.number().int(), merged: z.literal(true), merged_at: z.iso.datetime(),
  merge_commit_sha: z.string().regex(/^[0-9a-f]{40}$/),
  base: z.object({ repo: z.object({ full_name: z.string(), private: z.literal(false) }) }),
});

// Only a canonical public PR number is sent to api.github.com, never report data or a token.
export async function mergeEvidence(url: string, request = fetch) {
  const parts = pull.exec(url);
  if (!parts) throw new Problem(400, "Use a public GitHub pull request URL.");
  const [,owner,repository,number] = parts;
  const name = owner + "/" + repository;
  const response = await request("https://api.github.com/repos/" + name + "/pulls/" + number, {
    redirect: "error", cache: "no-store", signal: AbortSignal.timeout(6000),
    headers: { Accept: "application/vnd.github+json", "User-Agent": "CipherBounty-merge-check" },
  }).catch(() => null);
  if (!response?.ok) throw new Problem(422, "GitHub could not confirm this public pull request.");
  const parsed = result.safeParse(await response.json());
  if (!parsed.success || parsed.data.base.repo.full_name.toLowerCase() !== name.toLowerCase() ||
    parsed.data.number !== Number(number)) throw new Problem(422, "GitHub did not confirm a merge for this pull request.");
  return { url, sha: parsed.data.merge_commit_sha, merged: parsed.data.merged_at };
}
