// PBKDF2 through WebCrypto. 100,000 rounds is the most Workers allows.
const ROUNDS = 100_000;
const toBase64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const fromBase64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

async function derive(password: string, salt: Uint8Array<ArrayBuffer>, rounds: number) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: rounds }, key, 256));
}

/** "pbkdf2$rounds$salt$hash", so the cost can change later without breaking old passwords. */
export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `pbkdf2$${ROUNDS}$${toBase64(salt)}$${toBase64(await derive(password, salt, ROUNDS))}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [, rounds, salt, hash] = stored.split("$");
  const expected = fromBase64(hash!);
  const actual = await derive(password, fromBase64(salt!), Number(rounds));
  return crypto.subtle.timingSafeEqual(actual, expected);
}
