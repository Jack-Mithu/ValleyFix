import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import nodemailer, { type Transporter } from 'nodemailer';
import type { EmailContent } from './templates.js';

export type OutgoingEmail = EmailContent & { to: string };

/*
 * Sends ValleyFix emails.
 *
 *  - Production: set SMTP_URL (e.g. smtps://user:pass@smtp.provider.com:465).
 *    Works with any SMTP provider: Resend, Postmark, Amazon SES, Brevo...
 *  - Development: leave SMTP_URL empty and every email is saved as an .html
 *    file in backend/.mail-outbox/ so you can open it in a browser.
 *
 * Callers use queue(): sending happens in the background and a failure is
 * logged, never thrown, so an email problem can't break a booking.
 */
@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private readonly transporter?: Transporter;
  private readonly outboxDir = resolve(process.cwd(), '.mail-outbox');
  private readonly from: string;
  private readonly webUrl: string;

  constructor(config: ConfigService) {
    const smtpUrl = config.get<string>('SMTP_URL');
    this.from = config.get<string>('MAIL_FROM') ?? 'ValleyFix <no-reply@valleyfix.co.uk>';
    this.webUrl = (config.get<string>('WEB_URL') ?? 'http://localhost:3001').replace(/\/$/, '');

    if (smtpUrl) {
      this.transporter = nodemailer.createTransport(smtpUrl);
    } else if (process.env.NODE_ENV === 'production') {
      // Fail at startup rather than silently dropping every email.
      throw new Error('SMTP_URL is missing: emails cannot be sent in production.');
    } else {
      this.logger.log(`No SMTP_URL set: emails will be saved to ${this.outboxDir}`);
    }
  }

  /** Absolute link to a page on the website, for buttons in emails. */
  link(path: string) {
    return `${this.webUrl}${path.startsWith('/') ? path : `/${path}`}`;
  }

  async send(email: OutgoingEmail): Promise<void> {
    if (this.transporter) {
      await this.transporter.sendMail({
        from: this.from,
        to: email.to,
        subject: email.subject,
        html: email.html,
        text: email.text,
      });
      return;
    }

    // Development outbox: one browsable HTML file per email.
    await mkdir(this.outboxDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const slug = email.subject.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 50);
    // Random suffix: several emails with the same subject can be saved in the
    // same millisecond (e.g. one per technician), and must not overwrite each other.
    const file = resolve(this.outboxDir, `${stamp}-${randomBytes(3).toString('hex')}-${slug}.html`);
    const header = `<!-- To: ${email.to.replace(/--/g, '')} | Subject: ${email.subject.replace(/--/g, '')} -->\n`;
    await writeFile(file, header + email.html, { encoding: 'utf8', flag: 'wx' });
    this.logger.log(`Email "${email.subject}" saved to .mail-outbox`);
  }

  /** Send in the background; never throws. */
  queue(...emails: OutgoingEmail[]) {
    for (const email of emails) {
      this.send(email).catch((error: unknown) => {
        this.logger.error(
          `Failed to send "${email.subject}": ${error instanceof Error ? error.message : String(error)}`,
        );
      });
    }
  }
}
