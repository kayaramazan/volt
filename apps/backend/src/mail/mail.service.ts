import { Logger } from '@nestjs/common';

import {
  ConsoleTransport,
  SmtpTransport,
  type MailMessage,
  type MailTransport,
} from './mail.transport';
import {
  inviteMail,
  notificationMail,
  passwordChangedMail,
  passwordResetMail,
  testMail,
  verificationMail,
} from './mail.templates';

export interface MailConfig {
  /** True only when SMTP_URL is set (real email goes out). */
  configured: boolean;
  smtpUrl?: string;
  from?: string;
  /** Base for links in emails, no trailing slash. */
  publicUrl: string;
  production: boolean;
}

/** PUBLIC_URL with its default, no trailing slash. Used by mail links and
 *  by the CORS allow-list in main.ts, so both agree. */
export function publicUrlFromEnv(env: NodeJS.ProcessEnv): string {
  return (env.PUBLIC_URL?.trim() || 'http://localhost:4000').replace(/\/+$/, '');
}

/** Reads SMTP_URL, MAIL_FROM, PUBLIC_URL, NODE_ENV. Throws (boot fails) when
 *  SMTP_URL is set without MAIL_FROM. */
export function mailConfigFromEnv(env: NodeJS.ProcessEnv): MailConfig {
  const smtpUrl = env.SMTP_URL?.trim() || undefined;
  const from = env.MAIL_FROM?.trim() || undefined;
  if (smtpUrl && !from) {
    throw new Error('MAIL_FROM is required when SMTP_URL is set.');
  }
  if (smtpUrl && !/^smtps?:\/\//i.test(smtpUrl)) {
    throw new Error('SMTP_URL must start with smtp:// or smtps://');
  }
  const publicUrl = publicUrlFromEnv(env);
  return {
    configured: !!smtpUrl,
    smtpUrl,
    from,
    publicUrl,
    production: env.NODE_ENV === 'production',
  };
}

export type LinkKind = 'invite' | 'reset' | 'verify';

/** `host:port` of an SMTP URL for the startup log; never the credentials. */
export function smtpHostOf(smtpUrl: string | undefined): string | null {
  if (!smtpUrl) return null;
  try {
    const u = new URL(smtpUrl);
    return u.port ? `${u.hostname}:${u.port}` : u.hostname;
  } catch {
    return null;
  }
}

/**
 * One transport, chosen at boot. Typed helpers render plain template
 * literals (text + HTML). Callers decide whether to await (invites) or fire
 * and forget (reset / verification, so timing reveals nothing).
 */
export class MailService {
  private readonly logger = new Logger('Mail');
  readonly configured: boolean;
  readonly publicUrl: string;
  readonly production: boolean;
  private readonly transport: MailTransport;

  constructor(config: MailConfig, transport?: MailTransport) {
    this.configured = config.configured;
    this.publicUrl = config.publicUrl;
    this.production = config.production;
    this.transport =
      transport ??
      (config.configured
        ? new SmtpTransport(config.smtpUrl!, config.from!)
        : new ConsoleTransport(config.production));
  }

  /** No SMTP, sends nothing, logs nothing. For direct construction in tests. */
  static disabled(publicUrl = 'http://localhost:4000'): MailService {
    return new MailService(
      { configured: false, publicUrl, production: false },
      { send: async () => {} },
    );
  }

  /** `${PUBLIC_URL}/l#<kind>/<value>`: the value stays in the fragment, so it
   *  never reaches access logs or the Referer header. */
  link(kind: LinkKind, value: string): string {
    return `${this.publicUrl}/l#${kind}/${value}`;
  }

  sendInvite(p: {
    to: string;
    teamName: string;
    inviterName: string;
    inviterEmail: string;
    role: 'EDITOR' | 'VIEWER';
    code: string;
  }): Promise<void> {
    const link = this.link('invite', p.code);
    return this.send({ to: p.to, link, ...inviteMail({ ...p, link }) });
  }

  sendPasswordReset(p: { to: string; token: string }): Promise<void> {
    const link = this.link('reset', p.token);
    return this.send({ to: p.to, link, ...passwordResetMail({ link }) });
  }

  sendVerification(p: { to: string; token: string }): Promise<void> {
    const link = this.link('verify', p.token);
    return this.send({ to: p.to, link, ...verificationMail({ link }) });
  }

  /** Security notice after a password change or reset. */
  sendPasswordChanged(p: { to: string; how: 'changed' | 'reset' }): Promise<void> {
    return this.send({ to: p.to, ...passwordChangedMail({ how: p.how }) });
  }

  /** A mention or a reply. `item` links the commented request or folder. */
  sendNotification(p: {
    to: string;
    kind: 'mention' | 'comment';
    actorName: string;
    workspaceName: string;
    excerpt: string;
    item: { workspaceId: string; type: 'r' | 'f'; id: string } | null;
  }): Promise<void> {
    // Ids only, in the fragment: the link grants nothing by itself.
    const link = p.item ? `${this.publicUrl}/l#item/${p.item.workspaceId}/${p.item.type}/${p.item.id}` : null;
    return this.send({ to: p.to, ...notificationMail({ ...p, link }) });
  }

  /** One message through the configured transport; rejects with the provider's error. */
  sendTest(to: string): Promise<void> {
    return this.send({ to, ...testMail({ sentAt: new Date().toISOString() }) });
  }

  /** Fire-and-forget wrapper: never throws. */
  background(p: Promise<void>, what: string): void {
    void p.catch((e: unknown) => this.logFailure(what, e));
  }

  /** Logs only the error code: SMTP error messages can echo the recipient
   *  address, which must not reach logs. */
  logFailure(what: string, e: unknown): void {
    const err = e as { code?: unknown; responseCode?: unknown; name?: unknown } | null;
    const code = String(err?.code ?? err?.responseCode ?? err?.name ?? 'unknown');
    this.logger.warn(`${what} mail failed (${code})`);
  }

  private send(m: MailMessage): Promise<void> {
    return this.transport.send(m);
  }
}
