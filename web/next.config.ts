import type { NextConfig } from "next";

// Security headers sent with every page.
const securityHeaders = [
  // Don't let other sites put ValleyFix in a frame (prevents "clickjacking").
  { key: "X-Frame-Options", value: "DENY" },
  // Browsers must trust the declared file type (no guessing/sniffing).
  { key: "X-Content-Type-Options", value: "nosniff" },
  // When following a link to another site, only send our domain, not full URLs.
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  // We don't use these browser features; refuse them outright.
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
  // Always use HTTPS for the next 2 years (Vercel serves HTTPS).
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
];

const nextConfig: NextConfig = {
  // Don't advertise "X-Powered-By: Next.js" to attackers.
  poweredByHeader: false,
  experimental: {
    // Job photos go through a Server Action. The browser shrinks them first
    // (usually well under 1 MB); this is the ceiling for an unshrunk photo.
    serverActions: { bodySizeLimit: "4mb" },
  },
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
