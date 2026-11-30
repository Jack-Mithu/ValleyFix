import { trackerFor } from './client-ip-throttler.guard.js';

const SECRET = 's'.repeat(40);

describe('rate-limit tracker (which IP a request counts against)', () => {
  it('uses the connecting IP by default', () => {
    expect(trackerFor({ ip: '203.0.113.9', headers: {} }, SECRET)).toBe('203.0.113.9');
  });

  it("uses the forwarded visitor IP when our web server vouches for it", () => {
    const req = { ip: '76.76.21.1', headers: { 'x-internal-secret': SECRET, 'x-client-ip': '198.51.100.7' } };
    expect(trackerFor(req, SECRET)).toBe('198.51.100.7');
  });

  it('ignores a forwarded IP with a wrong or missing secret (no spoofing)', () => {
    expect(trackerFor({ ip: '203.0.113.9', headers: { 'x-client-ip': '1.2.3.4' } }, SECRET)).toBe('203.0.113.9');
    expect(trackerFor({ ip: '203.0.113.9', headers: { 'x-internal-secret': 'guess', 'x-client-ip': '1.2.3.4' } }, SECRET)).toBe('203.0.113.9');
  });

  it('ignores the header entirely when no secret is configured', () => {
    expect(trackerFor({ ip: '203.0.113.9', headers: { 'x-internal-secret': '', 'x-client-ip': '1.2.3.4' } }, undefined)).toBe('203.0.113.9');
  });

  it('ignores something that is not an IP address', () => {
    const req = { ip: '203.0.113.9', headers: { 'x-internal-secret': SECRET, 'x-client-ip': 'everyone' } };
    expect(trackerFor(req, SECRET)).toBe('203.0.113.9');
  });
});
