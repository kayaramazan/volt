"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.SmtpTransport = exports.ConsoleTransport = void 0;
const common_1 = require("@nestjs/common");
/**
 * Used when SMTP_URL is not set. In development it logs the subject and the
 * link so a developer can follow it. In production it logs only that a mail
 * was suppressed: the link contains a token and must never reach logs. The
 * recipient address is never logged.
 */
class ConsoleTransport {
    production;
    log;
    constructor(production, log = (msg) => new common_1.Logger('Mail').log(msg)) {
        this.production = production;
        this.log = log;
    }
    async send(m) {
        if (this.production) {
            this.log('mail suppressed (SMTP_URL not set)');
            return;
        }
        this.log(`[dev mail] ${m.subject}${m.link ? ` -> ${m.link}` : ''}`);
    }
}
exports.ConsoleTransport = ConsoleTransport;
/**
 * SMTP via nodemailer, loaded lazily on the first send so servers without
 * SMTP never load it. `pool: false`: one connection per message, closed
 * after the send, so no idle socket stays open.
 */
class SmtpTransport {
    url;
    from;
    transporter;
    constructor(url, from) {
        this.url = url;
        this.from = from;
    }
    get() {
        // `pool: false` is the default; stated so a pooled transport is never picked.
        const options = {
            url: this.url,
            pool: false,
            connectionTimeout: 5_000,
            greetingTimeout: 5_000,
            socketTimeout: 10_000,
        };
        this.transporter ??= Promise.resolve().then(() => __importStar(require('nodemailer'))).then((nm) => nm.createTransport(options));
        return this.transporter;
    }
    async send(m) {
        const t = await this.get();
        await t.sendMail({ from: this.from, to: m.to, subject: m.subject, text: m.text, html: m.html });
    }
}
exports.SmtpTransport = SmtpTransport;
//# sourceMappingURL=mail.transport.js.map