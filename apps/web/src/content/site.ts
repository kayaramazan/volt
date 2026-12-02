// Everything that is still a placeholder lives in this file. A value in
// [BRACKETS] is shown on the site as-is until it is replaced here; `null`
// hides the element that depends on it. Copy comes from
// docs/07-website-content.md.

export const site = {
  name: 'Volt',
  url: 'https://volt.dev', // [TBD] final domain
  title: 'Volt — A fast, local-first API client',
  description:
    'Send requests in under a second. Works offline with no account. Share workspaces, history and reviews with your team when you want to.',
  tagline: 'No telemetry. Your requests never touch our servers.',
  company: '[YOUR COMPANY]',
  companyAddress: '[ADDRESS]',
  contactEmail: null as string | null, // e.g. 'hello@volt.dev'
  /** The web account area (sign in, company, billing) is not built yet. */
  signInUrl: null as string | null,
  releaseNotesUrl: null as string | null,
  measuredOn: 'Measured on the installed app, Apple Silicon, December 2026.',
} as const;

export const release = {
  version: '[VERSION]',
  sizeMb: '[SIZE]',
  minMacos: '[VERSION]',
  /** Direct download URLs. `null` keeps the button but points it nowhere yet. */
  urls: {
    macDmg: null as string | null,
    winExe: null as string | null,
    linuxAppImage: null as string | null,
    linuxDeb: null as string | null,
  },
  cliInstall: '[CLI INSTALL COMMAND]',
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

export type FeatureIcon = 'send' | 'folder' | 'clock' | 'chain' | 'server' | 'code' | 'terminal' | 'widget';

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

export const teamBlocks = [
  {
    title: 'Share a workspace, not your secrets.',
    body: "Owners, editors and viewers, down to the folder. Tokens and passwords stay on each person's device and are never synced.",
  },
  {
    title: 'See who changed what.',
    body: 'Every request and folder keeps 90 days of history. See who edited it and when, compare versions, and restore any of them.',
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
  { title: 'One bill', body: 'Per-seat pricing, monthly or yearly. Change seats and plans from inside the app.' },
  {
    title: 'Single sign-on',
    body: 'Sign in with your identity provider, provision users with SCIM, and restrict sign-up to your domain.',
  },
  { title: 'Audit log', body: 'A record of every membership, role, plan and billing change.' },
] as const;

// ── Pricing ─────────────────────────────────────────────────────────────
// Prices and limits are placeholders from the roadmap (phase 8).

export type BillingPeriod = 'monthly' | 'yearly';

export const pricing = {
  yearlySaving: '[X]%',
  trialDays: 7,
  plans: [
    {
      id: 'free',
      name: 'Free',
      audience: 'For individuals.',
      price: { monthly: '$0', yearly: '$0' },
      unit: { monthly: 'forever', yearly: 'forever' },
      cta: { label: 'Download', href: '/download/' },
      highlighted: false,
      points: [
        'Every core feature, fully offline',
        '3 synced workspaces',
        '500 requests per workspace',
        'Sync across your devices',
        '7 days of change history',
        'Share links',
      ],
    },
    {
      id: 'pro',
      name: 'Pro',
      audience: 'For power users.',
      price: { monthly: '$[MONTHLY PRICE]', yearly: '$[YEARLY PRICE]' },
      unit: { monthly: 'per month', yearly: 'per month, billed yearly' },
      cta: { label: 'Start 7-day trial', href: '/download/' },
      highlighted: false,
      points: [
        'Everything in Free',
        '20 synced workspaces',
        '5,000 requests per workspace',
        '200 chains per workspace',
        '30 days of change history',
        'Published documentation pages',
      ],
    },
    {
      id: 'business',
      name: 'Business',
      audience: 'For companies.',
      price: { monthly: '$[MONTHLY PRICE]', yearly: '$[YEARLY PRICE]' },
      unit: { monthly: 'per seat / month', yearly: 'per seat / month, billed yearly' },
      cta: { label: 'Start 7-day trial', href: '/download/' },
      highlighted: true,
      points: [
        'Everything in Pro',
        'Shared team workspaces with roles',
        'Comments, mentions and presence',
        'Fork and merge',
        '90 days of change history',
        'Company admin and central billing',
        'SSO, SCIM and audit log',
      ],
    },
  ],
  /** `null` renders as a dash. Columns: Free, Pro, Business. */
  comparison: [
    ['Seats', '1', '1', 'As many as you buy'],
    ['Synced workspaces', '3', '20', '100'],
    ['Requests per workspace', '500', '5,000', '20,000'],
    ['Chains per workspace', '10', '200', '200'],
    ['Mocks per collection', '20', '100', '100'],
    ['Change history', '7 days', '30 days', '90 days'],
    ['Sync across your devices', 'Yes', 'Yes', 'Yes'],
    ['Share links', 'Yes', 'Yes', 'Yes'],
    ['Published documentation pages', null, 'Yes', 'Yes'],
    ['Shared team workspaces', null, null, 'Yes'],
    ['Teams', null, null, '10'],
    ['Roles and folder permissions', null, null, 'Yes'],
    ['Comments, mentions and presence', null, null, 'Yes'],
    ['Fork and merge', null, null, 'Yes'],
    ['Company admin and central billing', null, null, 'Yes'],
    ['SSO, SCIM, domain restriction', null, null, 'Yes'],
    ['Audit log', null, null, 'Yes'],
  ] as ReadonlyArray<readonly [string, string | null, string | null, string | null]>,
  faq: [
    {
      q: 'Do I need an account?',
      a: 'No. Volt works fully without one. You only need an account to sync or to join a team.',
    },
    {
      q: 'How does the trial work?',
      a: 'Seven days of the full plan. No charge until it ends; cancel any time before.',
    },
    {
      q: 'How does per-seat billing work?',
      a: 'You pay for each member of your company. Add or remove seats at any time.',
    },
    {
      q: 'What happens if I stop paying?',
      a: 'Your data stays on your devices. Synced workspaces over the Free limits become read-only until you upgrade or trim them. Nothing is deleted.',
    },
    {
      q: 'Can I belong to more than one company?',
      a: 'No. An account belongs to one company at a time; your personal workspaces stay yours either way.',
    },
    { q: 'Can I switch between monthly and yearly?', a: 'Yes, from the billing screen in the app.' },
    {
      q: 'Where is my data stored?',
      a: 'On your computer. If you sync, a copy is stored on our servers, encrypted at rest. Secrets and request history are never uploaded.',
    },
    {
      q: 'Do you support single sign-on?',
      a: 'Yes, on Business: OIDC sign-in, SCIM provisioning and domain restriction.',
    },
  ],
} as const;
