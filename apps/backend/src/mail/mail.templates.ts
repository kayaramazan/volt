/** Escapes user-controlled text (team and user names) for the HTML part. */
export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Strips CR/LF so user text can't break a header line (subject). */
function oneLine(s: string): string {
  return s.replace(/[\r\n]+/g, ' ').trim();
}

export interface RenderedMail {
  subject: string;
  text: string;
  html: string;
}

function layout(bodyHtml: string): string {
  return `<!doctype html><html><body style="font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;font-size:14px;line-height:1.5;color:#111">${bodyHtml}<p style="color:#666;font-size:12px">Sent by Chita. If you didn't expect this email, you can ignore it.</p></body></html>`;
}

function button(link: string, label: string): string {
  const href = escapeHtml(link);
  return `<p><a href="${href}" style="display:inline-block;padding:8px 14px;background:#111;color:#fff;text-decoration:none;border-radius:6px">${escapeHtml(label)}</a></p><p style="color:#666;font-size:12px">Or open this link: ${href}</p>`;
}

export function inviteMail(p: {
  teamName: string;
  inviterName: string;
  inviterEmail: string;
  role: 'EDITOR' | 'VIEWER';
  link: string;
}): RenderedMail {
  const role = p.role === 'VIEWER' ? 'viewer' : 'editor';
  const subject = oneLine(`${p.inviterName} invited you to ${p.teamName} on Chita`).slice(0, 200);
  const text = [
    `${p.inviterName} (${p.inviterEmail}) invited you to join the team "${p.teamName}" on Chita as ${role}.`,
    '',
    `Open the invite: ${p.link}`,
    '',
    'The invite expires in 7 days. Sign in with this email address to join.',
    "If you didn't expect this email, you can ignore it.",
  ].join('\n');
  const html = layout(
    `<p><strong>${escapeHtml(p.inviterName)}</strong> (${escapeHtml(p.inviterEmail)}) invited you to join the team <strong>${escapeHtml(p.teamName)}</strong> on Chita as ${role}.</p>` +
      button(p.link, 'Open invite') +
      '<p>The invite expires in 7 days. Sign in with this email address to join.</p>',
  );
  return { subject, text, html };
}

export function passwordResetMail(p: { link: string }): RenderedMail {
  const subject = 'Reset your Chita password';
  const text = [
    'Someone asked to reset the password for your Chita account.',
    '',
    `Choose a new password: ${p.link}`,
    '',
    'The link expires in 1 hour and works once.',
    "If you didn't ask for this, you can ignore this email; your password stays the same.",
  ].join('\n');
  const html = layout(
    '<p>Someone asked to reset the password for your Chita account.</p>' +
      button(p.link, 'Choose a new password') +
      "<p>The link expires in 1 hour and works once. If you didn't ask for this, your password stays the same.</p>",
  );
  return { subject, text, html };
}

export function verificationMail(p: { link: string }): RenderedMail {
  const subject = 'Verify your email for Chita';
  const text = [
    'Confirm that this email address belongs to your Chita account.',
    '',
    `Verify: ${p.link}`,
    '',
    'The link expires in 24 hours.',
  ].join('\n');
  const html = layout(
    '<p>Confirm that this email address belongs to your Chita account.</p>' +
      button(p.link, 'Verify email') +
      '<p>The link expires in 24 hours.</p>',
  );
  return { subject, text, html };
}
