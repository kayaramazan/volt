"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.MailService = void 0;
exports.publicUrlFromEnv = publicUrlFromEnv;
exports.mailConfigFromEnv = mailConfigFromEnv;
const common_1 = require("@nestjs/common");
const mail_transport_1 = require("./mail.transport");
const mail_templates_1 = require("./mail.templates");
/** PUBLIC_URL with its default, no trailing slash. Used by mail links and
 *  by the CORS allow-list in main.ts, so both agree. */
function publicUrlFromEnv(env) {
    return (env.PUBLIC_URL?.trim() || 'http://localhost:4000').replace(/\/+$/, '');
}
/** Reads SMTP_URL, MAIL_FROM, PUBLIC_URL, NODE_ENV. Throws (boot fails) when
 *  SMTP_URL is set without MAIL_FROM. */
function mailConfigFromEnv(env) {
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
/**
 * One transport, chosen at boot. Typed helpers render plain template
 * literals (text + HTML). Callers decide whether to await (invites) or fire
 * and forget (reset / verification, so timing reveals nothing).
 */
class MailService {
    logger = new common_1.Logger('Mail');
    configured;
    publicUrl;
    production;
    transport;
    constructor(config, transport) {
        this.configured = config.configured;
        this.publicUrl = config.publicUrl;
        this.production = config.production;
        this.transport =
            transport ??
                (config.configured
                    ? new mail_transport_1.SmtpTransport(config.smtpUrl, config.from)
                    : new mail_transport_1.ConsoleTransport(config.production));
    }
    /** No SMTP, sends nothing, logs nothing. For direct construction in tests. */
    static disabled(publicUrl = 'http://localhost:4000') {
        return new MailService({ configured: false, publicUrl, production: false }, { send: async () => { } });
    }
    /** `${PUBLIC_URL}/l#<kind>/<value>`: the value stays in the fragment, so it
     *  never reaches access logs or the Referer header. */
    link(kind, value) {
        return `${this.publicUrl}/l#${kind}/${value}`;
    }
    sendInvite(p) {
        const link = this.link('invite', p.code);
        return this.send({ to: p.to, link, ...(0, mail_templates_1.inviteMail)({ ...p, link }) });
    }
    sendPasswordReset(p) {
        const link = this.link('reset', p.token);
        return this.send({ to: p.to, link, ...(0, mail_templates_1.passwordResetMail)({ link }) });
    }
    sendVerification(p) {
        const link = this.link('verify', p.token);
        return this.send({ to: p.to, link, ...(0, mail_templates_1.verificationMail)({ link }) });
    }
    /** Fire-and-forget wrapper: never throws. */
    background(p, what) {
        void p.catch((e) => this.logFailure(what, e));
    }
    /** Logs only the error code: SMTP error messages can echo the recipient
     *  address, which must not reach logs. */
    logFailure(what, e) {
        const err = e;
        const code = String(err?.code ?? err?.responseCode ?? err?.name ?? 'unknown');
        this.logger.warn(`${what} mail failed (${code})`);
    }
    send(m) {
        return this.transport.send(m);
    }
}
exports.MailService = MailService;
//# sourceMappingURL=mail.service.js.map