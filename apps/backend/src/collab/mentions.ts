import { COMMENT_MENTIONS_MAX, MENTION_TOKEN_RE, NOTIFICATION_EXCERPT_MAX } from '@volt/shared';

/** Distinct `<@userId>` ids of a body, in order of appearance, at most 10. */
export function extractMentionIds(body: string): string[] {
  const out = new Set<string>();
  for (const m of body.matchAll(new RegExp(MENTION_TOKEN_RE.source, 'g'))) {
    out.add(m[1]!.toLowerCase());
    if (out.size >= COMMENT_MENTIONS_MAX) break;
  }
  return [...out];
}

/** Body as plain text for an excerpt: tokens become `@Name`, unknown ones `@unknown`. */
export function renderExcerpt(body: string, names: Map<string, string>): string {
  const plain = body
    .replace(new RegExp(MENTION_TOKEN_RE.source, 'g'), (_t, id: string) => `@${names.get(id.toLowerCase()) ?? 'unknown'}`)
    .replace(/\s+/g, ' ')
    .trim();
  return plain.length > NOTIFICATION_EXCERPT_MAX ? `${plain.slice(0, NOTIFICATION_EXCERPT_MAX - 1)}…` : plain;
}
