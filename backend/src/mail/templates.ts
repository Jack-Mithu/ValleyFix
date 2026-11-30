/*
 * ValleyFix email templates.
 *
 * Every email is described as structured content (heading, paragraphs,
 * details, button) and rendered twice: HTML (brand-styled, inline CSS because
 * email clients ignore stylesheets) and plain text (for clients that show text).
 * All user-provided text is HTML-escaped, so names or notes can't inject markup.
 */

export type EmailContent = { subject: string; html: string; text: string };

type Section = {
  subject: string;
  heading: string;
  greeting?: string;
  paragraphs: string[];
  details?: [label: string, value: string][];
  cta?: { label: string; url: string };
  footnote?: string;
};

const BRAND = { oxford: '#002147', gold: '#ffbf00', slate: '#5b6977', light: '#f5f7f9' };

export function esc(value: string) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function render(s: Section): EmailContent {
  const p = (text: string) =>
    `<p style="margin:0 0 14px;font-size:15px;line-height:1.6;color:#26292c">${esc(text)}</p>`;

  const details = s.details?.length
    ? `<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;margin:6px 0 18px;background:${BRAND.light};border-radius:12px">
        ${s.details
          .map(
            ([label, value]) => `<tr>
              <td style="padding:10px 16px;font-size:13px;color:${BRAND.slate};width:38%;vertical-align:top">${esc(label)}</td>
              <td style="padding:10px 16px;font-size:14px;color:${BRAND.oxford};font-weight:600">${esc(value)}</td>
            </tr>`,
          )
          .join('')}
      </table>`
    : '';

  const cta = s.cta
    ? `<p style="margin:22px 0 8px"><a href="${esc(s.cta.url)}" style="display:inline-block;background:${BRAND.gold};color:${BRAND.oxford};font-weight:700;font-size:15px;text-decoration:none;padding:13px 22px;border-radius:12px">${esc(s.cta.label)}</a></p>`
    : '';

  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(s.subject)}</title></head>
<body style="margin:0;padding:0;background:${BRAND.light};font-family:Arial,Helvetica,sans-serif">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${BRAND.light};padding:24px 12px">
    <tr><td align="center">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:16px;overflow:hidden">
        <tr><td style="background:${BRAND.oxford};padding:20px 28px">
          <span style="font-size:22px;font-weight:700;color:#ffffff">Valley<span style="color:${BRAND.gold}">Fix</span></span>
        </td></tr>
        <tr><td style="padding:28px">
          <h1 style="margin:0 0 16px;font-size:21px;color:${BRAND.oxford}">${esc(s.heading)}</h1>
          ${s.greeting ? p(s.greeting) : ''}
          ${s.paragraphs.map(p).join('')}
          ${details}
          ${cta}
          ${s.footnote ? `<p style="margin:18px 0 0;font-size:12px;line-height:1.5;color:${BRAND.slate}">${esc(s.footnote)}</p>` : ''}
        </td></tr>
        <tr><td style="padding:16px 28px;border-top:1px solid #eaeef2;font-size:12px;color:${BRAND.slate}">
          ValleyFix · Local home services across South Wales
        </td></tr>
      </table>
    </td></tr>
  </table>
</body></html>`;

  const text = [
    s.heading,
    '',
    ...(s.greeting ? [s.greeting, ''] : []),
    ...s.paragraphs.flatMap((x) => [x, '']),
    ...(s.details?.map(([l, v]) => `${l}: ${v}`) ?? []),
    ...(s.cta ? ['', `${s.cta.label}: ${s.cta.url}`] : []),
    ...(s.footnote ? ['', s.footnote] : []),
    '',
    '-- ValleyFix',
  ].join('\n');

  return { subject: s.subject, html, text };
}

// ---------------------------------------------------------------------------
// Shared booking details
// ---------------------------------------------------------------------------

export type BookingSummary = {
  reference: string;
  service: string;
  start: Date;
  end: Date;
  /** Full address for the customer / assigned technician; town + postcode area for open requests. */
  location: string;
  description?: string | null;
};

const UK = 'Europe/London';
export function formatWhen(start: Date, end: Date) {
  const day = start.toLocaleDateString('en-GB', { timeZone: UK, weekday: 'long', day: 'numeric', month: 'long' });
  const time = (d: Date) => d.toLocaleTimeString('en-GB', { timeZone: UK, hour: '2-digit', minute: '2-digit' });
  return `${day}, ${time(start)}–${time(end)}`;
}

function bookingDetails(b: BookingSummary, extra: [string, string][] = []): [string, string][] {
  return [
    ['Reference', b.reference],
    ['Service', b.service],
    ['When', formatWhen(b.start, b.end)],
    ['Where', b.location],
    ...extra,
    ...(b.description ? ([['Notes', b.description]] as [string, string][]) : []),
  ];
}

const hi = (name: string) => `Hi ${name.split(' ')[0]},`;

// ---------------------------------------------------------------------------
// Customers
// ---------------------------------------------------------------------------

export const bookingRequestReceived = (name: string, b: BookingSummary, url: string) =>
  render({
    subject: `Booking request received (${b.reference})`,
    heading: "We've received your booking request",
    greeting: hi(name),
    paragraphs: [
      "We've shared your request with verified technicians in your area. We'll email you as soon as one accepts it.",
    ],
    details: bookingDetails(b),
    cta: { label: 'View my bookings', url },
    footnote: "If no technician is available before the booked time, the request is cancelled automatically and we'll let you know.",
  });

export const bookingConfirmed = (name: string, b: BookingSummary, technician: string, url: string) =>
  render({
    subject: `Booking confirmed: ${technician} is coming (${b.reference})`,
    heading: 'Your booking is confirmed',
    greeting: hi(name),
    paragraphs: [`${technician} has accepted your booking and will arrive at the time below.`],
    details: bookingDetails(b, [['Technician', technician]]),
    cta: { label: 'View booking', url },
    footnote: 'Need to change plans? You can cancel from your bookings page before the start time.',
  });

export const bookingCancelledForCustomer = (name: string, b: BookingSummary, reason: string, url: string) =>
  render({
    subject: `Booking cancelled (${b.reference})`,
    heading: 'Your booking has been cancelled',
    greeting: hi(name),
    paragraphs: ['Your booking below has been cancelled by ValleyFix.', `Reason: ${reason}`],
    details: bookingDetails(b),
    cta: { label: 'Book again', url },
  });

export const requestExpired = (name: string, b: BookingSummary, url: string) =>
  render({
    subject: `Sorry, no technician was available (${b.reference})`,
    heading: "We couldn't find a technician in time",
    greeting: hi(name),
    paragraphs: [
      "Unfortunately no technician was able to accept your request before the booked time, so it has been cancelled. You haven't been charged.",
      'Please try another day or time.',
    ],
    details: bookingDetails(b),
    cta: { label: 'Book another time', url },
  });

export const jobCompleted = (name: string, b: BookingSummary, technician: string, url: string) =>
  render({
    subject: `Job completed (${b.reference})`,
    heading: 'Your job is complete',
    greeting: hi(name),
    paragraphs: [`${technician} has marked your job as complete. Thanks for using ValleyFix!`],
    details: bookingDetails(b, [['Technician', technician]]),
    cta: { label: 'View my bookings', url },
  });

// ---------------------------------------------------------------------------
// Technicians
// ---------------------------------------------------------------------------

export const newBookingRequest = (name: string, b: BookingSummary, url: string) =>
  render({
    subject: `New booking request: ${b.service}, ${formatWhen(b.start, b.end)}`,
    heading: 'New booking request near you',
    greeting: hi(name),
    paragraphs: [
      'A customer has requested a job that matches your services, area and working hours. The first technician to accept gets it.',
    ],
    details: bookingDetails(b),
    cta: { label: 'View and accept', url },
    footnote: "You'll see the customer's name, phone and full address after accepting.",
  });

export const bookingCancelledForTechnician = (name: string, b: BookingSummary, reason: string, url: string) =>
  render({
    subject: `Job cancelled (${b.reference})`,
    heading: 'A job you accepted has been cancelled',
    greeting: hi(name),
    paragraphs: ['The job below has been cancelled. It no longer needs your time.', `Reason: ${reason}`],
    details: bookingDetails(b),
    cta: { label: 'View my jobs', url },
  });

export const technicianApplicationReceived = (name: string, url: string) =>
  render({
    subject: 'We received your ValleyFix application',
    heading: 'Thanks for applying',
    greeting: hi(name),
    paragraphs: [
      'Our team will check your details and identity document. We usually review applications within 2 working days, and we will email you when we have.',
    ],
    cta: { label: 'Go to your portal', url },
  });

export const technicianApproved = (name: string, url: string) =>
  render({
    subject: "You're approved to work with ValleyFix",
    heading: 'Welcome to ValleyFix!',
    greeting: hi(name),
    paragraphs: [
      'Your application has been approved. Booking requests for your services and areas will now appear in your portal, and we will email you about new ones.',
      'Make sure your working hours are up to date so you only see jobs you can take.',
    ],
    cta: { label: 'See booking requests', url },
  });

export const technicianRejected = (name: string, reason: string) =>
  render({
    subject: 'Your ValleyFix application',
    heading: "We couldn't approve your application",
    greeting: hi(name),
    paragraphs: [
      `Unfortunately we couldn't approve your application this time. Reason: ${reason}`,
      'If you have questions, please reply to this email or contact ValleyFix support.',
    ],
  });

// ---------------------------------------------------------------------------
// Account security
// ---------------------------------------------------------------------------

export const passwordReset = (name: string, url: string, minutes: number) =>
  render({
    subject: 'Reset your ValleyFix password',
    heading: 'Reset your password',
    greeting: hi(name),
    paragraphs: [`Someone asked to reset the password for your ValleyFix account. This link works once and expires in ${minutes} minutes.`],
    cta: { label: 'Choose a new password', url },
    footnote: "If you didn't ask for this, you can ignore this email. Your password won't change.",
  });

export const passwordChanged = (name: string, url: string) =>
  render({
    subject: 'Your ValleyFix password was changed',
    heading: 'Your password was changed',
    greeting: hi(name),
    paragraphs: [
      'The password for your ValleyFix account was just changed, and any other devices were signed out.',
      "If this was you, there's nothing else to do.",
    ],
    cta: { label: "Wasn't me: reset my password", url },
    footnote: "If you didn't change it, reset your password straight away and contact ValleyFix support.",
  });

// ---------------------------------------------------------------------------
// Extra charges during a job
// ---------------------------------------------------------------------------

export type ExtraChargeSummary = { reason: string; materials: number; labour: number; total: number };

export const money = (value: number) =>
  new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' }).format(value);

function chargeDetails(c: ExtraChargeSummary): [string, string][] {
  return [
    ['Reason', c.reason],
    ...(c.materials > 0 ? ([['Materials', money(c.materials)]] as [string, string][]) : []),
    ...(c.labour > 0 ? ([['Extra labour', money(c.labour)]] as [string, string][]) : []),
    ['Extra cost', money(c.total)],
  ];
}

/** To the customer: please approve or decline. */
export const extraChargeRequested = (
  name: string,
  b: BookingSummary,
  technician: string,
  charge: ExtraChargeSummary,
  newTotal: number,
  url: string,
) =>
  render({
    subject: `Please approve an extra cost of ${money(charge.total)} (${b.reference})`,
    heading: 'Your technician needs your approval',
    greeting: hi(name),
    paragraphs: [
      `${technician} has found that your job needs more than was booked and is asking for an extra ${money(charge.total)}.`,
      `If you approve, your new total will be ${money(newTotal)}. Nothing is added unless you approve it.`,
    ],
    details: [...bookingDetails(b), ...chargeDetails(charge)],
    cta: { label: 'Review the request', url },
    footnote: 'Not sure? Talk to your technician before deciding. You can decline and the job continues at the booked price.',
  });

/** To the technician: the customer answered. */
export const extraChargeAnswered = (
  name: string,
  b: BookingSummary,
  approved: boolean,
  charge: ExtraChargeSummary,
  note: string | null,
  url: string,
) =>
  render({
    subject: `Extra cost ${approved ? 'approved' : 'declined'} (${b.reference})`,
    heading: approved ? 'The customer approved the extra cost' : 'The customer declined the extra cost',
    greeting: hi(name),
    paragraphs: [
      approved
        ? `The extra ${money(charge.total)} has been added to the job price.`
        : `The extra ${money(charge.total)} was not approved. Please continue at the agreed price, or talk to the customer.`,
      ...(note ? [`Customer's note: ${note}`] : []),
    ],
    details: [...bookingDetails(b), ...chargeDetails(charge)],
    cta: { label: 'Open the job', url },
  });
