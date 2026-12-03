import { sameToken } from "./lib";

export async function verifyAdminPassword(password: string, verifier: string) {
  const match = /^pbkdf2-sha256\$100000\$([a-f0-9]{32})\$([a-f0-9]{64})$/.exec(verifier);
  if (!match) return false;
  const salt = Uint8Array.from(match[1].match(/../g)!, byte => parseInt(byte, 16));
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const result = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: 100_000 }, key, 256);
  const hex = [...new Uint8Array(result)].map(byte => byte.toString(16).padStart(2, "0")).join("");
  return sameToken(hex, match[2]);
}
