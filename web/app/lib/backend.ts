// Server-only: every call from the Next.js server to the NestJS API goes
// through backendFetch(), so they all behave the same way.
import { headers } from "next/headers";

export function getBackendUrl(): string {
  const url = process.env.BACKEND_API_URL;
  if (!url) {
    throw new Error("BACKEND_API_URL is not configured for the web app.");
  }
  return url.replace(/\/$/, "");
}

/** The visitor's IP as seen by our host (Vercel puts it first in X-Forwarded-For). */
async function visitorIp(): Promise<string | null> {
  try {
    const h = await headers();
    const forwarded = h.get("x-forwarded-for")?.split(",")[0]?.trim();
    return forwarded || h.get("x-real-ip") || null;
  } catch {
    return null; // not inside a request (e.g. at build time)
  }
}

/**
 * fetch() to the API, adding the visitor's real IP plus our shared secret.
 * Without this, the API would see every visitor as "the Vercel server" and
 * its rate limits would lock everyone out together (see the backend's
 * common/client-ip-throttler.guard.ts).
 */
export async function backendFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const requestHeaders = new Headers(init.headers);
  const secret = process.env.INTERNAL_API_SECRET;
  const ip = secret ? await visitorIp() : null;
  if (secret && ip) {
    requestHeaders.set("X-Client-IP", ip);
    requestHeaders.set("X-Internal-Secret", secret);
  }
  return fetch(`${getBackendUrl()}${path}`, { cache: "no-store", ...init, headers: requestHeaders });
}
