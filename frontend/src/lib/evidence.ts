import { z } from "zod";
import { Notice } from "./api";

const sizeLimit = 2 * 1024 * 1024;
const formats: Record<string, string> = {
  png:"image/png", jpg:"image/jpeg", jpeg:"image/jpeg", txt:"text/plain",
  pdf:"application/pdf", webm:"video/webm", mp4:"video/mp4",
};
export const fileTypes = Object.keys(formats).map(ext => "." + ext).join(",");
const file = z.strictObject({
  name: z.string().min(1).max(120).regex(/^[\p{L}\p{N} _()\-.,]+\.[a-zA-Z0-9]+$/u),
  type: z.string().min(1).max(40),
  data: z.base64().min(4).max(Math.ceil(sizeLimit / 3) * 4),
}).refine(f => formats[f.name.split(".").pop()!.toLowerCase()] === f.type);
export type Attachment = z.infer<typeof file>;
export const evidence = z.array(file).max(3).refine(files => files.reduce((sum,f) =>
  sum + f.data.length * 3 / 4 - (f.data.endsWith("==") ? 2 : f.data.endsWith("=") ? 1 : 0),0) <= sizeLimit);

export async function readEvidence(list: FormDataEntryValue[]) {
  const files = list.filter((v): v is File => typeof v !== "string" && v.name !== "");
  if (!files.length) return undefined;
  if (files.length > 3 || files.some(f => !f.size) || files.reduce((sum,f) => sum + f.size,0) > sizeLimit) {
    throw new Notice("Attach up to three nonempty files, 2 MB total.");
  }
  const result = await Promise.all(files.map(async f => {
    const bytes = new Uint8Array(await f.arrayBuffer());
    let binary = "";
    for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i,i+8192));
    return { name: f.name, type: f.type, data: btoa(binary) };
  }));
  if (!evidence.safeParse(result).success) throw new Notice("Check the file type and use a short, simple filename.");
  return result;
}

// Never inline untrusted material in the application origin.
export function downloadEvidence(item: Attachment) {
  const data = Uint8Array.from(atob(file.parse(item).data), c => c.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([data], { type: "application/octet-stream" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = item.name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
