// Readable text for an audit log action name ("MEMBER_INVITED" -> "Member invited").

const OVERRIDES: Record<string, string> = {
  ADMIN_JOINED_TEAM: 'Admin joined the team',
  BILLING_CHECKOUT_STARTED: 'Checkout started',
  BILLING_PORTAL_OPENED: 'Billing portal opened',
  BILLING_PLAN_CHANGED: 'Plan changed',
  BILLING_CANCELED: 'Subscription canceled',
  DOCS_PUBLISHED: 'Docs published',
  DOCS_UNPUBLISHED: 'Docs unpublished',
};

export function auditActionLabel(action: string): string {
  const known = OVERRIDES[action];
  if (known) return known;
  const words = action.toLowerCase().split('_').filter(Boolean);
  if (words.length === 0) return action;
  const text = words.join(' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}
