"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.escapeHtml = escapeHtml;
exports.inviteMail = inviteMail;
exports.passwordResetMail = passwordResetMail;
exports.verificationMail = verificationMail;
/** Escapes user-controlled text (team and user names) for the HTML part. */
function escapeHtml(s) {
    return s
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}
/** Strips CR/LF so user text can't break a header line (subject). */
function oneLine(s) {
    return s.replace(/[\r\n]+/g, ' ').trim();
}
function layout(bodyHtml) {
    return `<!doctype html><html><body style="font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;font-size:14px;line-height:1.5;color:#111">${bodyHtml}<p style="color:#666;font-size:12px">Sent by Volt. If you didn't expect this email, you can ignore it.</p></body></html>`;
}
function button(link, label) {
    const href = escapeHtml(link);
    return `<p><a href="${href}" style="display:inline-block;padding:8px 14px;background:#111;color:#fff;text-decoration:none;border-radius:6px">${escapeHtml(label)}</a></p><p style="color:#666;font-size:12px">Or open this link: ${href}</p>`;
}
function inviteMail(p) {
    const role = p.role === 'VIEWER' ? 'viewer' : 'editor';
    const subject = oneLine(`${p.inviterName} invited you to ${p.teamName} on Volt`).slice(0, 200);
    const text = [
        `${p.inviterName} (${p.inviterEmail}) invited you to join the team "${p.teamName}" on Volt as ${role}.`,
        '',
        `Open the invite: ${p.link}`,
        '',
        'The invite expires in 7 days. Sign in with this email address to join.',
        "If you didn't expect this email, you can ignore it.",
    ].join('\n');
    const html = layout(`<p><strong>${escapeHtml(p.inviterName)}</strong> (${escapeHtml(p.inviterEmail)}) invited you to join the team <strong>${escapeHtml(p.teamName)}</strong> on Volt as ${role}.</p>` +
        button(p.link, 'Open invite') +
        '<p>The invite expires in 7 days. Sign in with this email address to join.</p>');
    return { subject, text, html };
}
function passwordResetMail(p) {
    const subject = 'Reset your Volt password';
    const text = [
        'Someone asked to reset the password for your Volt account.',
        '',
        `Choose a new password: ${p.link}`,
        '',
        'The link expires in 1 hour and works once.',
        "If you didn't ask for this, you can ignore this email; your password stays the same.",
    ].join('\n');
    const html = layout('<p>Someone asked to reset the password for your Volt account.</p>' +
        button(p.link, 'Choose a new password') +
        "<p>The link expires in 1 hour and works once. If you didn't ask for this, your password stays the same.</p>");
    return { subject, text, html };
}
function verificationMail(p) {
    const subject = 'Verify your email for Volt';
    const text = [
        'Confirm that this email address belongs to your Volt account.',
        '',
        `Verify: ${p.link}`,
        '',
        'The link expires in 24 hours.',
    ].join('\n');
    const html = layout('<p>Confirm that this email address belongs to your Volt account.</p>' +
        button(p.link, 'Verify email') +
        '<p>The link expires in 24 hours.</p>');
    return { subject, text, html };
}
//# sourceMappingURL=mail.templates.js.map