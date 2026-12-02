import { Logger } from '@nestjs/common';
import type { Transporter } from 'nodemailer';
import type SMTPTransport from 'nodemailer/lib/smtp-transport';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
  /** Only the dev console transport reads this; it carries a token. */
  link?: string;
}

export interface MailTransport {
  send(m: MailMessage): Promise<void>;
}

type LogFn = (msg: string) => void;

/**
 * Used when SMTP_URL is not set. In development it logs the subject and the
 * link so a developer can follow it. In production it logs only that a mail
 * was suppressed: the link contains a token and must never reach logs. The
 * recipient address is never logged.
 */
export class ConsoleTransport implements MailTransport {
  constructor(
    private readonly production: boolean,
    private readonly log: LogFn = (msg) => new Logger('Mail').log(msg),
  ) {}

  async send(m: MailMessage): Promise<void> {
    if (this.production) {
      this.log('mail suppressed (SMTP_URL not set)');
      return;
    }
    this.log(`[dev mail] ${m.subject}${m.link ? ` -> ${m.link}` : ''}`);
  }
}

/**
 * SMTP via nodemailer, loaded lazily on the first send so servers without
 * SMTP never load it. `pool: false`: one connection per message, closed
 * after the send, so no idle socket stays open.
 */
export class SmtpTransport implements MailTransport {
  private transporter?: Promise<Transporter>;

  constructor(
    private readonly url: string,
    private readonly from: string,
  ) {}

  private get(): Promise<Transporter> {
    // `pool: false` is the default; stated so a pooled transport is never picked.
    const options: SMTPTransport.Options & { pool: false } = {
      url: this.url,
      pool: false,
      connectionTimeout: 5_000,
      greetingTimeout: 5_000,
      socketTimeout: 10_000,
    };
    this.transporter ??= import('nodemailer').then((nm) => nm.createTransport(options));
    return this.transporter;
  }

  async send(m: MailMessage): Promise<void> {
    const t = await this.get();
    await t.sendMail({ from: this.from, to: m.to, subject: m.subject, text: m.text, html: m.html });
  }
}
