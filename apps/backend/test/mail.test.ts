import { describe, it, expect } from 'vitest';
import { createServer, type Socket } from 'node:net';
import { MailService, mailConfigFromEnv } from '../src/mail/mail.service';
import { ConsoleTransport, SmtpTransport, type MailMessage } from '../src/mail/mail.transport';
import { escapeHtml, inviteMail } from '../src/mail/mail.templates';

const TOKEN = 'A'.repeat(43);

describe('mailConfigFromEnv', () => {
  it('no SMTP_URL -> console, not configured, default PUBLIC_URL', () => {
    const c = mailConfigFromEnv({});
    expect(c.configured).toBe(false);
    expect(c.publicUrl).toBe('http://localhost:4000');
  });
  it('SMTP_URL without MAIL_FROM fails boot', () => {
    expect(() => mailConfigFromEnv({ SMTP_URL: 'smtp://u:p@h:587' })).toThrow(/MAIL_FROM/);
  });
  it('rejects non-smtp URLs', () => {
    expect(() => mailConfigFromEnv({ SMTP_URL: 'http://x', MAIL_FROM: 'a@b.co' })).toThrow();
  });
  it('SMTP_URL + MAIL_FROM -> configured; PUBLIC_URL trailing slash trimmed', () => {
    const c = mailConfigFromEnv({
      SMTP_URL: 'smtps://u:p@smtp.example.com:465',
      MAIL_FROM: 'Chita <no-reply@example.com>',
      PUBLIC_URL: 'https://api.example.com/',
      NODE_ENV: 'production',
    });
    expect(c).toMatchObject({ configured: true, publicUrl: 'https://api.example.com', production: true });
  });
});

describe('MailService', () => {
  const capture = () => {
    const sent: MailMessage[] = [];
    return { sent, transport: { send: async (m: MailMessage) => void sent.push(m) } };
  };

  it('links use the /l page with the value in the fragment', async () => {
    const c = capture();
    const mail = new MailService({ configured: true, publicUrl: 'https://x.test', production: true }, c.transport);
    await mail.sendPasswordReset({ to: 'a@b.co', token: TOKEN });
    expect(c.sent[0]!.link).toBe(`https://x.test/l#reset/${TOKEN}`);
    expect(c.sent[0]!.text).toContain(`https://x.test/l#reset/${TOKEN}`);
    expect(c.sent[0]!.text).toContain('1 hour');
    await mail.sendVerification({ to: 'a@b.co', token: TOKEN });
    expect(c.sent[1]!.link).toBe(`https://x.test/l#verify/${TOKEN}`);
    expect(mail.link('invite', 'c'.repeat(32))).toBe(`https://x.test/l#invite/${'c'.repeat(32)}`);
  });

  it('invite mail escapes user-controlled names and shows the inviter email', () => {
    const m = inviteMail({
      teamName: '<script>alert(1)</script>',
      inviterName: 'Eve "x" & co',
      inviterEmail: 'eve@x.test',
      role: 'VIEWER',
      link: 'https://x.test/l#invite/abc',
    });
    expect(m.html).not.toContain('<script>');
    expect(m.html).toContain('&lt;script&gt;');
    expect(m.html).toContain('Eve &quot;x&quot; &amp; co');
    expect(m.html).toContain('eve@x.test');
    expect(m.text).toContain('as viewer');
    expect(escapeHtml(`'`)).toBe('&#39;');
  });

  it('subject cannot carry header-breaking newlines', () => {
    const m = inviteMail({ teamName: 'A\r\nBcc: x@y', inviterName: 'n', inviterEmail: 'e', role: 'EDITOR', link: 'l' });
    expect(m.subject).not.toMatch(/[\r\n]/);
  });

  it('logFailure logs the error code only, never the address in the message', () => {
    const mail = MailService.disabled();
    const logs: string[] = [];
    (mail as unknown as { logger: { warn: (s: string) => void } }).logger = { warn: (s) => logs.push(s) };
    const err = Object.assign(new Error('550 rejected <victim@x.test>'), { code: 'EENVELOPE' });
    mail.logFailure('invite', err);
    expect(logs).toEqual(['invite mail failed (EENVELOPE)']);
  });
});

describe('ConsoleTransport', () => {
  const msg: MailMessage = {
    to: 'person@x.test',
    subject: 'Reset your Chita password',
    text: `link https://x/l#reset/${TOKEN}`,
    html: '',
    link: `https://x/l#reset/${TOKEN}`,
  };

  it('production: logs only "mail suppressed", never the token, link or address', async () => {
    const logs: string[] = [];
    await new ConsoleTransport(true, (s) => logs.push(s)).send(msg);
    expect(logs).toEqual(['mail suppressed (SMTP_URL not set)']);
    expect(logs.join()).not.toContain(TOKEN);
  });

  it('development: logs subject and link, never the address', async () => {
    const logs: string[] = [];
    await new ConsoleTransport(false, (s) => logs.push(s)).send(msg);
    expect(logs[0]).toContain(msg.subject);
    expect(logs[0]).toContain(msg.link);
    expect(logs[0]).not.toContain('person@x.test');
  });
});

/** Minimal SMTP server: enough of the dialog for nodemailer, tracks sockets. */
function fakeSmtp() {
  const open = new Set<Socket>();
  let connections = 0;
  const messages: string[] = [];
  const server = createServer((sock) => {
    connections++;
    open.add(sock);
    sock.on('close', () => open.delete(sock));
    let inData = false;
    let buf = '';
    sock.write('220 fake ESMTP\r\n');
    sock.on('data', (d) => {
      buf += d.toString('utf8');
      let idx: number;
      while (true) {
        if (inData) {
          idx = buf.indexOf('\r\n.\r\n');
          if (idx < 0) return;
          messages.push(buf.slice(0, idx));
          buf = buf.slice(idx + 5);
          inData = false;
          sock.write('250 queued\r\n');
          continue;
        }
        idx = buf.indexOf('\r\n');
        if (idx < 0) return;
        const line = buf.slice(0, idx);
        buf = buf.slice(idx + 2);
        const cmd = line.slice(0, 4).toUpperCase();
        if (cmd === 'EHLO' || cmd === 'HELO') sock.write('250 fake\r\n');
        else if (cmd === 'DATA') {
          inData = true;
          sock.write('354 go\r\n');
        } else if (cmd === 'QUIT') {
          sock.end('221 bye\r\n');
        } else sock.write('250 ok\r\n');
      }
    });
  });
  return {
    open,
    messages,
    get connections() {
      return connections;
    },
    listen: () =>
      new Promise<number>((r) => server.listen(0, '127.0.0.1', () => r((server.address() as { port: number }).port))),
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}

describe('SmtpTransport (real nodemailer against a local fake server)', () => {
  it('sends, and no SMTP socket stays open afterwards (no pool)', async () => {
    const srv = fakeSmtp();
    const port = await srv.listen();
    try {
      const t = new SmtpTransport(`smtp://127.0.0.1:${port}`, 'Chita <no-reply@volt.test>');
      await t.send({ to: 'a@b.test', subject: 'S1', text: 'hello', html: '<p>hello</p>' });
      await t.send({ to: 'a@b.test', subject: 'S2', text: 'again', html: '<p>again</p>' });
      expect(srv.messages.length).toBe(2);
      expect(srv.messages[0]).toContain('Subject: S1');
      expect(srv.connections).toBe(2); // one connection per message
      // Give the client a moment to finish closing after QUIT.
      for (let i = 0; i < 50 && srv.open.size > 0; i++) await new Promise((r) => setTimeout(r, 20));
      expect(srv.open.size).toBe(0);
    } finally {
      await srv.close();
    }
  });

  it('a refused connection rejects (caller maps it to mail: failed)', async () => {
    const srv = fakeSmtp();
    const port = await srv.listen();
    await srv.close(); // nothing listens on this port now
    const t = new SmtpTransport(`smtp://127.0.0.1:${port}`, 'no-reply@volt.test');
    await expect(t.send({ to: 'a@b.test', subject: 's', text: 't', html: 'h' })).rejects.toBeTruthy();
  });
});
