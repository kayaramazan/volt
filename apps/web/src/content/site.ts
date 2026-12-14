// Everything that is still a placeholder lives in this file. A value in
// [BRACKETS] is shown on the site as-is until it is replaced here; `null`
// hides the element that depends on it. Copy comes from
// docs/07-website-content.md.

import { PLANS, PLAN_GRACE_DAYS, PLAN_TRIAL_DAYS } from '@volt/shared/plans';

// The account area (sign in, company, billing) needs the site and the API on
// the same registrable domain (the session cookie is SameSite=Lax). A build
// for a host where that is not true (github.io) sets NEXT_PUBLIC_ACCOUNT=off:
// the sign-in link goes away and the paid plans point at the download page.
const accountEnabled = process.env.NEXT_PUBLIC_ACCOUNT !== 'off';

export const site = {
  name: 'Chita',
  // [TBD] register the domain (free on 2026-12-07). A deploy can override it.
  url: process.env.NEXT_PUBLIC_SITE_URL || 'https://getchita.com',
  title: 'Chita — A fast, local-first API client',
  description:
    'Send requests in under a second. Works offline with no account. Share workspaces, history and reviews with your team when you want to.',
  tagline: 'No telemetry. Your requests never touch our servers.',
  company: 'FLINK',
  companyUrl: 'https://flinksoft.com',
  /** Postal address; `null` leaves it out of the legal pages. */
  companyAddress: null as string | null,
  contactEmail: null as string | null, // e.g. 'hello@getchita.com'
  /** Where the legal pages send people while there is no contact address. */
  contactUrl: 'https://flinksoft.com',
  /** Shown as "Last updated" on the privacy policy and the terms. */
  legalUpdated: '14 December 2026',
  /** Country whose law governs the terms; `null` leaves the sentence out. */
  governingLaw: null as string | null,
  /** Sign in to the web account area (company, members, billing, trial). */
  signInUrl: (accountEnabled ? '/signin/' : null) as string | null,
  releaseNotesUrl: null as string | null,
  measuredOn: 'Measured on the installed app, Apple Silicon, December 2026.',
} as const;

// Installers are attached to GitHub Releases by .github/workflows/release.yml
// with fixed file names, so these links always point at the latest published
// release. Bump `version` when a release is published.
const latestDownload = 'https://github.com/kayaramazan/chita-releases/releases/latest/download';

export const release = {
  version: '0.5.1',
  /** Download size in MB; `null` hides it. */
  sizeMb: null as string | null,
  minMacos: '10.15',
  /** Direct download URLs. `null` keeps the button but points it nowhere yet. */
  urls: {
    macDmg: `${latestDownload}/Chita-mac-universal.dmg` as string | null,
    winExe: `${latestDownload}/Chita-Setup-x64.exe` as string | null,
    linuxAppImage: `${latestDownload}/Chita-linux-x86_64.AppImage` as string | null,
    linuxDeb: `${latestDownload}/Chita-linux-amd64.deb` as string | null,
  },
  /** The CLI is not published yet; `null` hides its section on the download page. */
  cliInstall: null as string | null,
} as const;

export const proof = [
  { value: '~0.6 s', label: 'to first window' },
  { value: '~140 MB', label: 'memory at idle' },
  { value: '0', label: 'telemetry events' },
] as const;

export const pillars = [
  {
    title: 'Fast.',
    body: "Cold start in well under a second. Five thousand saved requests don't change that. We hold every release to a performance budget and publish the numbers.",
  },
  {
    title: 'Local-first.',
    body: 'Everything lives in a database on your machine. No account, no cloud, no network needed to do your job. Sync is something you add, not something you owe us.',
  },
  {
    title: 'Private.',
    body: 'Requests go straight from your computer to your API. We never see URLs, bodies or responses. Secrets stay on your device, even in shared workspaces.',
  },
] as const;

export type FeatureIcon = 'send' | 'folder' | 'clock' | 'chain' | 'server' | 'code' | 'terminal' | 'widget' | 'agent';

export const features: ReadonlyArray<{ icon: FeatureIcon; title: string; body: string }> = [
  {
    icon: 'send',
    title: 'Requests and responses',
    body: 'REST, GraphQL, gRPC and WebSocket in one window. Searchable responses, a diff view, and code snippets for curl, fetch and more.',
  },
  {
    icon: 'folder',
    title: 'Collections and environments',
    body: 'Folders, inherited auth and headers, variables everywhere. Switch from dev to prod with one dropdown.',
  },
  {
    icon: 'clock',
    title: 'History',
    body: 'Every request you send is kept locally with its full response. Replay any of them with one click. History never leaves your machine.',
  },
  {
    icon: 'chain',
    title: 'Chains',
    body: 'Lay requests out on a board, pass values from one response into the next request, and run the flow end to end.',
  },
  {
    icon: 'agent',
    title: 'MCP server',
    body: 'Let Claude Code, Cursor or any MCP client build collections, send requests and run chains in your open window.',
  },
  {
    icon: 'server',
    title: 'Mock server',
    body: 'Turn any collection into a local mock server. Share the mock definitions with your team; each person runs their own.',
  },
  {
    icon: 'code',
    title: 'Scripts',
    body: 'Pre-request and post-response JavaScript for tokens, signatures and assertions.',
  },
  {
    icon: 'terminal',
    title: 'CLI',
    body: 'Send your saved requests from a terminal or CI, using the same collections and environments.',
  },
  {
    icon: 'widget',
    title: 'Quick Run widget',
    body: 'On macOS, pin a request to your desktop and fire it without opening the app.',
  },
];

// Animated demo sections on the home page (components/demo, content/demos.ts).
export const mcpSection = {
  eyebrow: 'MCP',
  title: "Your AI agent works in your app, not in someone else's cloud.",
  body: 'Chita runs an MCP server on your machine while it is open. Connect Claude Code, Cursor or VS Code, and your agent builds collections, sends requests and sets up chains in the window in front of you. Its changes sync like your own, and every call shows up in the activity log.',
  points: [
    'Listens on 127.0.0.1 only, while Chita is open',
    'Agents connect with a token only you can copy',
    'Sends requests with your environment, auth and scripts',
    'Free on every plan',
  ],
  worksWith:
    'Works with Claude Code, Cursor, VS Code and other MCP clients. Chita gives you a ready-to-paste snippet for each.',
} as const;

export const chainSection = {
  eyebrow: 'Chains',
  title: 'Chain requests. Pass values along. Run the whole flow.',
  body: 'Lay requests out on a board and connect them. Copy a value such as an id or a token from one response into the next request, then run the flow end to end with one click.',
  points: ['Stop at the first failure, or keep going', 'Change a request for one chain only', 'Works offline on every plan'],
} as const;

export const teamBlocks = [
  {
    title: 'Share a workspace, not your secrets.',
    body: "Owners, editors and viewers, down to the folder. Tokens and passwords stay on each person's device and are never synced.",
  },
  {
    title: 'See who changed what.',
    body: `Every request and folder keeps its history, up to ${PLANS.BUSINESS.changeHistoryDays} days depending on your plan. See who edited it and when, compare versions, and restore any of them.`,
  },
  {
    title: "Edits that don't collide.",
    body: 'Two people changing different fields of the same request both keep their work. When changes do overlap, the newer one wins and the older one is a click away.',
  },
  {
    title: 'Talk where the work is.',
    body: 'Comment on a request or folder, mention a teammate, and see who else has it open. Notifications arrive in the app, not in another inbox.',
  },
  {
    title: 'Fork, try, merge.',
    body: "Fork a collection, change it freely, and merge it back when it's ready.",
  },
  {
    title: 'Share beyond the team.',
    body: 'Send a link to any request or folder, or publish a collection as a read-only documentation page.',
  },
] as const;

export const companyPoints = [
  { title: 'Central member management', body: 'Add and remove people, set roles, and move them between teams.' },
  {
    title: 'One bill',
    body: 'Per-seat pricing, monthly or yearly. Change seats and plans in your account on the web; the app opens it for you.',
  },
  { title: 'Audit log', body: 'A record of every membership, role, plan and billing change.' },
] as const;

// ── Pricing ─────────────────────────────────────────────────────────────
// Every limit on the pricing page comes from PLANS (packages/shared/src/plans.ts,
// the table the server enforces), through the `@volt/shared/plans` subpath so
// the bundle gets the plan table only, not zod or the schemas. Prices are
// the ones approved on 2026-12-10 and must match the Polar products the
// backend sells (POLAR_PRODUCT_*): Pro $6 a month or $60 a year, Business $9
// per seat a month or $84 per seat a year. Yearly shows the monthly equivalent.

export const planLimits = {
  trialDays: PLAN_TRIAL_DAYS,
  graceDays: PLAN_GRACE_DAYS,
  free: PLANS.FREE,
  pro: PLANS.PRO,
  business: PLANS.BUSINESS,
} as const;

const F = planLimits.free;
/** Free includes a small team while FREE_TEAM is on (packages/shared/src/plans.ts). */
const freeTeam = F.teams > 0 && F.sharedWorkspaces;
/** Short lines for the home and pricing pages. */
export const freeTagline = freeTeam ? 'Free for individuals and small teams.' : 'Free for individuals.';
export const pricingLead = freeTeam
  ? `Free on your own, or with a team of up to ${F.seats}. Per-seat as your company grows.`
  : 'Free on your own. Per-seat when you bring a team.';
const P = planLimits.pro;
const B = planLimits.business;
/** 5000 → "5,000" without depending on the build machine's locale. */
const num = (v: number): string => String(v).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
/** A count of 0 renders as a dash. */
const count = (v: number): string | null => (v > 0 ? num(v) : null);
const yes = (v: boolean): string | null => (v ? 'Yes' : null);

export type BillingPeriod = 'monthly' | 'yearly';

export const pricing = {
  // Pro saves 17% yearly, Business 22%.
  yearlySaving: 'up to 22%',
  trialDays: planLimits.trialDays,
  plans: [
    {
      id: 'free',
      name: 'Free',
      audience: freeTeam ? 'For individuals and small teams.' : 'For individuals.',
      price: { monthly: '$0', yearly: '$0' },
      unit: { monthly: 'forever', yearly: 'forever' },
      cta: { label: 'Download', href: '/download/' },
      highlighted: false,
      points: [
        'Every core feature, fully offline',
        `${num(F.workspaces)} synced workspaces`,
        `${num(F.requestsPerWorkspace)} requests per workspace`,
        'Sync across your devices',
        ...(freeTeam ? [`One team of up to ${F.seats} people, with shared workspaces`] : []),
        `${F.changeHistoryDays} days of change history`,
        'Share links',
      ],
    },
    {
      id: 'pro',
      name: 'Pro',
      audience: 'For power users.',
      price: { monthly: '$6', yearly: '$5' },
      unit: { monthly: 'per month', yearly: 'per month, billed yearly' },
      cta: accountEnabled ? { label: `Start ${planLimits.trialDays}-day trial`, href: '/signup/?next=/account/billing/' } : { label: 'Download', href: '/download/' },
      highlighted: false,
      points: [
        'Everything in Free',
        `${num(P.workspaces)} synced workspaces`,
        `${num(P.requestsPerWorkspace)} requests per workspace`,
        `${num(P.chainBoardsPerWorkspace)} chains per workspace`,
        `${P.changeHistoryDays} days of change history`,
        'Published documentation pages',
      ],
    },
    {
      id: 'business',
      name: 'Business',
      audience: 'For companies.',
      price: { monthly: '$9', yearly: '$7' },
      unit: { monthly: 'per seat / month', yearly: 'per seat / month, billed yearly' },
      cta: accountEnabled ? { label: `Start ${planLimits.trialDays}-day trial`, href: '/signup/?plan=business' } : { label: 'Download', href: '/download/' },
      highlighted: true,
      points: [
        'Everything in Pro',
        `Up to ${num(B.teams)} teams, with shared workspaces and roles`,
        `${num(B.workspaces)} synced workspaces, ${num(B.requestsPerWorkspace)} requests each`,
        'Comments, mentions and presence',
        'Fork and merge',
        `${B.changeHistoryDays} days of change history`,
        'Company admin and central billing',
        'Audit log',
      ],
    },
  ],
  /** `null` renders as a dash. Columns: Free, Pro, Business. */
  comparison: [
    ['Seats', num(F.seats), num(P.seats), `As many as you buy (${num(B.trialSeats)} during the trial)`],
    ['Synced workspaces', num(F.workspaces), num(P.workspaces), num(B.workspaces)],
    ['Requests per workspace', num(F.requestsPerWorkspace), num(P.requestsPerWorkspace), num(B.requestsPerWorkspace)],
    ['Chains per workspace', num(F.chainBoardsPerWorkspace), num(P.chainBoardsPerWorkspace), num(B.chainBoardsPerWorkspace)],
    ['Mocks per collection', num(F.mocksPerCollection), num(P.mocksPerCollection), num(B.mocksPerCollection)],
    ['Change history', `${F.changeHistoryDays} days`, `${P.changeHistoryDays} days`, `${B.changeHistoryDays} days`],
    ['Sync across your devices', 'Yes', 'Yes', 'Yes'],
    ['Share links', 'Yes', 'Yes', 'Yes'],
    ['Published documentation pages', null, 'Yes', 'Yes'],
    ['Shared team workspaces', yes(F.sharedWorkspaces), yes(P.sharedWorkspaces), yes(B.sharedWorkspaces)],
    ['Teams', count(F.teams), count(P.teams), count(B.teams)],
    ['Roles and folder permissions', null, null, 'Yes'],
    ['Comments, mentions and presence', null, null, 'Yes'],
    ['Fork and merge', null, null, 'Yes'],
    ['Company admin and central billing', null, null, 'Yes'],
    ['Audit log', yes(F.auditLog), yes(P.auditLog), yes(B.auditLog)],
  ] as ReadonlyArray<readonly [string, string | null, string | null, string | null]>,
  faq: [
    {
      q: 'Do I need an account?',
      a: 'No. Chita works fully without one. You only need an account to sync or to join a team.',
    },
    ...(freeTeam
      ? [
          {
            q: 'Can a team use Chita for free?',
            a: `Yes. The Free plan includes one team of up to ${F.seats} people with shared workspaces, inside the Free limits (${num(F.workspaces)} synced workspaces, ${num(F.requestsPerWorkspace)} requests each). More people or teams, comments, folder permissions, and fork and merge need Business.`,
          },
        ]
      : []),
    {
      q: 'How does the trial work?',
      a: `${planLimits.trialDays} days of the full plan, no card needed. Start it from your account on the web; a Business trial includes ${num(B.trialSeats)} seats. One trial per account. If you don't buy, nothing is locked or deleted; you just can't grow past the Free limits.`,
    },
    {
      q: 'How does per-seat billing work?',
      a: 'You pay for each member of your company, and a pending invite holds a seat. Added seats are charged straight away, prorated for the rest of the period. Removed seats free up at once; the bill drops at your next renewal, with no refund for the current period.',
    },
    {
      q: 'What happens if I stop paying?',
      a: `Your paid limits stay for ${planLimits.graceDays} days. After that, synced workspaces over the Free limits become read-only until you pay again or trim them. Nothing is deleted. If you never paid, nothing becomes read-only; you just can't grow past the Free limits.`,
    },
    {
      q: 'Can I belong to more than one company?',
      a: 'No. An account belongs to one company at a time; your personal workspaces stay yours either way.',
    },
    {
      q: 'Can I switch between monthly and yearly?',
      a: 'Yes, in your account on the web. Monthly to yearly applies at once, prorated; yearly to monthly starts at your next renewal.',
    },
    {
      q: 'Where is my data stored?',
      a: 'On your computer. If you sync, a copy is stored on our servers, encrypted at rest. Secrets and request history are never uploaded.',
    },
    {
      q: 'Do you support single sign-on?',
      a: 'Not yet. Single sign-on, SCIM provisioning and domain restriction are on our roadmap for Business; tell us if your company needs them.',
    },
  ],
} as const;
