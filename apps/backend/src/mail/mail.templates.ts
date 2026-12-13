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

export function passwordChangedMail(p: { how: 'changed' | 'reset' }): RenderedMail {
  const subject = 'Your Chita password was changed';
  const what =
    p.how === 'reset'
      ? 'The password of your Chita account was just reset with a link sent to this address.'
      : 'The password of your Chita account was just changed.';
  const next =
    'If this was you, nothing else is needed. If it was not, reset your password now with "Forgot password" on the sign-in screen: that signs out every device.';
  const text = [what, '', next].join('\n');
  const html = layout(`<p>${what}</p><p>${escapeHtml(next)}</p>`);
  return { subject, text, html };
}

export function notificationMail(p: {
  kind: 'mention' | 'comment';
  actorName: string;
  workspaceName: string;
  /** Plain-text excerpt of the comment (already shortened). */
  excerpt: string;
  /** Opens the commented item; null when there is none to link. */
  link: string | null;
}): RenderedMail {
  const did = p.kind === 'mention' ? 'mentioned you' : 'replied to a thread you commented on';
  const subject = oneLine(`${p.actorName} ${did} in ${p.workspaceName}`).slice(0, 200);
  const off = 'You get this because mail for mentions and replies is on. Turn it off in Chita under Notifications.';
  const text = [
    `${p.actorName} ${did} in the workspace "${p.workspaceName}" on Chita:`,
    '',
    `  ${p.excerpt}`,
    '',
    ...(p.link ? [`Open it: ${p.link}`, ''] : []),
    off,
  ].join('\n');
  const html = layout(
    `<p><strong>${escapeHtml(p.actorName)}</strong> ${did} in the workspace <strong>${escapeHtml(p.workspaceName)}</strong>:</p>` +
      `<blockquote style="margin:0 0 12px;padding:8px 12px;border-left:3px solid #ddd;color:#333">${escapeHtml(p.excerpt)}</blockquote>` +
      (p.link ? button(p.link, 'Open in Chita') : '') +
      `<p style="color:#666;font-size:12px">${escapeHtml(off)}</p>`,
  );
  return { subject, text, html };
}

export function testMail(p: { sentAt: string }): RenderedMail {
  const subject = 'Chita mail test';
  const line = `This is a test message from your Chita server, sent at ${p.sentAt}. If you can read it, outgoing mail works.`;
  return { subject, text: line, html: layout(`<p>${escapeHtml(line)}</p>`) };
}
