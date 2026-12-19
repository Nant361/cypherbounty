import { PublicKeyEncryptedSessionKeyPacket, SymEncryptedIntegrityProtectedDataPacket, readMessage } from "openpgp";

export const maxEnvelope = 4_200_000;

// OpenPGP.js may return a stream for a parsed message, even for an armored string input.
async function armorText(value: string | ReadableStream<string>) {
  if (typeof value === "string") return value;
  const reader = value.getReader();
  let text = "";
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) return text;
      text += chunk.value;
      if (text.length > maxEnvelope) throw new Error("Message too long");
    }
  } finally { reader.releaseLock?.(); }
}

/** Only store the two-recipient encrypted format produced by the report form. */
export async function parseEnvelope(ciphertext: string) {
  try {
    if (ciphertext.length > maxEnvelope) return null;
    if (!/^-----BEGIN PGP MESSAGE-----\r?\n\r?\n[A-Za-z0-9+/=\r\n]+\r?\n-----END PGP MESSAGE-----(?:\r?\n)?$/.test(ciphertext)) return null;
    const message = await readMessage({ armoredMessage: ciphertext });
    const packets = message.packets;
    if (packets.length !== 3 ||
      !(packets[0] instanceof PublicKeyEncryptedSessionKeyPacket) ||
      !(packets[1] instanceof PublicKeyEncryptedSessionKeyPacket) ||
      !(packets[2] instanceof SymEncryptedIntegrityProtectedDataPacket)) return null;
    const recipients = message.getEncryptionKeyIDs().map(id => id.toHex());
    if (recipients.length !== 2 || new Set(recipients).size !== 2) return null;
    // Packet-length encoding may change when re-serializing. Persist only the parsed envelope.
    return { recipients, ciphertext: await armorText(message.armor()) };
  } catch { return null; }
}
