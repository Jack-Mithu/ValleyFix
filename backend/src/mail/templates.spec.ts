import { bookingRequestReceived, esc, passwordReset, technicianRejected } from './templates.js';

const booking = {
  reference: 'VF-TEST1234',
  service: 'Plumbing',
  start: new Date('2026-12-01T10:00:00Z'),
  end: new Date('2026-12-01T11:00:00Z'),
  location: '1 Test St, Cardiff, CF14 3AB',
  description: '<script>alert(1)</script> tap leaks',
};

describe('email templates', () => {
  it('escapes HTML in anything a user typed', () => {
    expect(esc('<b>"x" & \'y\'</b>')).toBe('&lt;b&gt;&quot;x&quot; &amp; &#39;y&#39;&lt;/b&gt;');

    const email = bookingRequestReceived('<img src=x onerror=alert(1)>', booking, 'http://localhost:3001/dashboard');
    expect(email.html).not.toContain('<script>');
    expect(email.html).not.toContain('<img src=x');
    expect(email.html).toContain('&lt;script&gt;');
  });

  it('shows times in UK time and includes a plain-text version', () => {
    const email = bookingRequestReceived('Rhys Morgan', booking, 'http://localhost:3001/dashboard');
    expect(email.text).toContain('Hi Rhys,');
    expect(email.text).toContain('Tuesday 1 December, 10:00–11:00'); // GMT in December
    expect(email.text).toContain('http://localhost:3001/dashboard');
  });

  it('builds the password reset and rejection emails', () => {
    const reset = passwordReset('Rhys', 'http://localhost:3001/reset-password?token=abc', 60);
    expect(reset.subject).toBe('Reset your ValleyFix password');
    expect(reset.text).toContain('expires in 60 minutes');
    expect(technicianRejected('Gareth', 'ID unreadable').text).toContain('Reason: ID unreadable');
  });
});
