"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.extractMentionIds = extractMentionIds;
exports.renderExcerpt = renderExcerpt;
const shared_1 = require("@volt/shared");
/** Distinct `<@userId>` ids of a body, in order of appearance, at most 10. */
function extractMentionIds(body) {
    const out = new Set();
    for (const m of body.matchAll(new RegExp(shared_1.MENTION_TOKEN_RE.source, 'g'))) {
        out.add(m[1].toLowerCase());
        if (out.size >= shared_1.COMMENT_MENTIONS_MAX)
            break;
    }
    return [...out];
}
/** Body as plain text for an excerpt: tokens become `@Name`, unknown ones `@unknown`. */
function renderExcerpt(body, names) {
    const plain = body
        .replace(new RegExp(shared_1.MENTION_TOKEN_RE.source, 'g'), (_t, id) => `@${names.get(id.toLowerCase()) ?? 'unknown'}`)
        .replace(/\s+/g, ' ')
        .trim();
    return plain.length > shared_1.NOTIFICATION_EXCERPT_MAX ? `${plain.slice(0, shared_1.NOTIFICATION_EXCERPT_MAX - 1)}…` : plain;
}
//# sourceMappingURL=mentions.js.map