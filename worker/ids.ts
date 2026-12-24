/** URL-safe random string. 24 bytes is far beyond guessing. */
export function randomToken(bytes = 24): string {
  const raw = crypto.getRandomValues(new Uint8Array(bytes));
  return btoa(String.fromCharCode(...raw))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
}

export async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

const READABLE = "ABCDEFGHJKMNPQRSTVWXYZ23456789";
/** Short id a person can read out, like ORD-7KQ2MX4P. */
export const orderId = () => `ORD-${Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => READABLE[b % READABLE.length]).join("")}`;
