import { Injectable } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';
import { createHash, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';

/*
 * Rate limits are counted per visitor IP. But most requests reach this API
 * from the Next.js server (on Vercel), not from the visitor's browser, so
 * req.ip would be Vercel's address and ALL visitors would share one limit.
 *
 * The Next.js server therefore forwards the visitor's IP in X-Client-IP,
 * together with a shared secret (INTERNAL_API_SECRET) that only our two
 * servers know. We only believe X-Client-IP when that secret matches;
 * otherwise anyone could send a fake IP to dodge the limits.
 */

const digest = (value: string) => createHash('sha256').update(value).digest();

/** Constant-time comparison, so the secret can't be guessed from response times. */
function sameSecret(given: string, expected: string) {
  return timingSafeEqual(digest(given), digest(expected));
}

export function trackerFor(
  req: { ip?: string; headers?: Record<string, string | string[] | undefined> },
  secret = process.env.INTERNAL_API_SECRET,
): string {
  const given = req.headers?.['x-internal-secret'];
  const clientIp = req.headers?.['x-client-ip'];

  if (
    secret &&
    typeof given === 'string' &&
    typeof clientIp === 'string' &&
    isIP(clientIp) !== 0 &&
    sameSecret(given, secret)
  ) {
    return clientIp;
  }
  return req.ip ?? 'unknown';
}

@Injectable()
export class ClientIpThrottlerGuard extends ThrottlerGuard {
  protected async getTracker(req: Record<string, unknown>): Promise<string> {
    return trackerFor(req as Parameters<typeof trackerFor>[0]);
  }
}
