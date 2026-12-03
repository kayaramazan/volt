// Phase 8b review: per-IP limits on register, failed logins and
// forgot-password, through the controller (req.ip as Express sets it).
import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import { dbTestsEnabled } from './db-guard';

describe.skipIf(!dbTestsEnabled())('8b per-IP limits', async () => {
  const { prisma } = await import('@volt/db');
  const argon2 = (await import('argon2')).default;
  const { AuthService } = await import('../src/auth/auth.service');
  const { AuthController } = await import('../src/auth/auth.controller');
  const { MailService } = await import('../src/mail/mail.service');
  const res = () => ({ setHeader: () => undefined }) as never;
  const from = (ip: string) => ({ ip, socket: {}, headers: {} }) as never;
  const codeOf = (p: Promise<unknown>) => p.then(() => null, (e: { code?: string }) => e.code ?? String(e));
  let ctl: InstanceType<typeof AuthController>;

  beforeEach(async () => {
    await prisma.$executeRawUnsafe('TRUNCATE users, teams, workspaces, organizations CASCADE');
    ctl = new AuthController(new AuthService(MailService.disabled()));
  });
  afterAll(async () => {
    await prisma.$executeRawUnsafe('TRUNCATE users, teams, workspaces, organizations CASCADE');
    await prisma.$disconnect();
  });

  it('register: 50 per IP per hour, then 429; another IP is unaffected; an invited address is not counted', async () => {
    const auth = (ctl as unknown as { auth: InstanceType<typeof AuthService> }).auth;
    // Cheap: fill the window directly (49 hits), then two real registrations.
    for (let i = 0; i < 49; i++) auth.registerByIp.hit('10.0.0.1');
    expect(await codeOf(ctl.register({ email: 'r49@volt.test', password: 'password-1!', name: 'r' }, from('10.0.0.1')))).toBeNull();
    expect(await codeOf(ctl.register({ email: 'r50@volt.test', password: 'password-1!', name: 'r' }, from('10.0.0.1')))).toBe('RATE_LIMITED');
    expect(await codeOf(ctl.register({ email: 'r51@volt.test', password: 'password-1!', name: 'r' }, from('10.0.0.2')))).toBeNull();
    // Pending invite (case-insensitive): allowed even from the limited IP.
    const owner = await prisma.user.findFirstOrThrow({ where: { email: 'r49@volt.test' } });
    const team = await prisma.team.create({ data: { name: 'T', ownerId: owner.id } });
    await prisma.teamInvite.create({ data: { teamId: team.id, email: 'Invited@volt.test', code: 'inv-code-1', createdBy: owner.id, expiresAt: new Date(Date.now() + 86_400_000) } });
    expect(await codeOf(ctl.register({ email: 'invited@volt.test', password: 'password-1!', name: 'i' }, from('10.0.0.1')))).toBeNull();
    // An expired invite does not exempt.
    await prisma.teamInvite.create({ data: { teamId: team.id, email: 'old@volt.test', code: 'inv-code-2', createdBy: owner.id, expiresAt: new Date(Date.now() - 1000) } });
    expect(await codeOf(ctl.register({ email: 'old@volt.test', password: 'password-1!', name: 'o' }, from('10.0.0.1')))).toBe('RATE_LIMITED');
  });

  it('IPv6: addresses in one /64 share the register and failed-login limits; another /64 does not', async () => {
    const auth = (ctl as unknown as { auth: InstanceType<typeof AuthService> }).auth;
    for (let i = 0; i < 50; i++) auth.registerByIp.hit('2001:db8:1:2::/64'); // the /64 key
    expect(await codeOf(ctl.register({ email: 'v6@volt.test', password: 'password-1!', name: 'v' }, from('2001:db8:1:2:ffff::9')))).toBe('RATE_LIMITED');
    expect(await codeOf(ctl.register({ email: 'v6b@volt.test', password: 'password-1!', name: 'v' }, from('2001:db8:1:3::9')))).toBeNull();
    for (let i = 0; i < 30; i++) {
      expect(await codeOf(ctl.login({ email: `n${i}@volt.test`, password: 'x' }, res(), from(`2001:db8:9:9::${(i + 1).toString(16)}`)))).toBe('INVALID_CREDENTIALS');
    }
    expect(await codeOf(ctl.login({ email: 'n@volt.test', password: 'x' }, res(), from('2001:db8:9:9:abcd::1')))).toBe('RATE_LIMITED');
    expect(await codeOf(ctl.login({ email: 'n@volt.test', password: 'x' }, res(), from('2001:db8:9:a::1')))).toBe('INVALID_CREDENTIALS');
  });

  it('failed logins: 30 per IP across many emails, then 429 even for a right password; accounts beyond are not locked by that IP', async () => {
    const hash = await argon2.hash('right-password');
    const victim = await prisma.user.create({ data: { email: 'victim@volt.test', passwordHash: hash, name: 'v' } });
    for (let i = 0; i < 30; i++) {
      expect(await codeOf(ctl.login({ email: `nobody${i}@volt.test`, password: 'x' }, res(), from('10.0.0.9')))).toBe('INVALID_CREDENTIALS');
    }
    // The address is blocked before any per-email counting: it cannot lock the victim.
    for (let i = 0; i < 5; i++) {
      expect(await codeOf(ctl.login({ email: victim.email, password: 'wrong' }, res(), from('10.0.0.9')))).toBe('RATE_LIMITED');
    }
    expect(await codeOf(ctl.login({ email: victim.email, password: 'right-password' }, res(), from('10.0.0.7')))).toBeNull();
    // Successful logins from a fresh IP are not counted.
    for (let i = 0; i < 40; i++) await ctl.login({ email: victim.email, password: 'right-password' }, res(), from('10.0.0.8'));
  });

  it('forgot-password: 10 per IP per hour, then 429', async () => {
    for (let i = 0; i < 10; i++) expect(await codeOf(ctl.forgotPassword({ email: `f${i}@volt.test` }, from('10.0.0.3')))).toBeNull();
    expect(await codeOf(ctl.forgotPassword({ email: 'f@volt.test' }, from('10.0.0.3')))).toBe('RATE_LIMITED');
  });
});
