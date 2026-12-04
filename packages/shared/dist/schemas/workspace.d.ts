import { z } from 'zod';
export declare const Variable: z.ZodObject<{
    key: z.ZodString;
    value: z.ZodString;
    /** @deprecated Unused since F1-04 (secrets live in variable_local_values). */
    secretRef: z.ZodOptional<z.ZodNullable<z.ZodString>>;
    localValue: z.ZodOptional<z.ZodNullable<z.ZodString>>;
    enabled: z.ZodOptional<z.ZodBoolean>;
    secret: z.ZodOptional<z.ZodBoolean>;
}, "strip", z.ZodTypeAny, {
    value: string;
    key: string;
    enabled?: boolean | undefined;
    secretRef?: string | null | undefined;
    localValue?: string | null | undefined;
    secret?: boolean | undefined;
}, {
    value: string;
    key: string;
    enabled?: boolean | undefined;
    secretRef?: string | null | undefined;
    localValue?: string | null | undefined;
    secret?: boolean | undefined;
}>;
export type Variable = z.infer<typeof Variable>;
export declare const CreateTeamInput: z.ZodObject<{
    name: z.ZodString;
}, "strip", z.ZodTypeAny, {
    name: string;
}, {
    name: string;
}>;
/** Roles an invite may grant. OWNER is never granted by invite (F2-04b). */
export declare const InviteRole: z.ZodEnum<["EDITOR", "VIEWER"]>;
export type InviteRole = z.infer<typeof InviteRole>;
export declare const InviteTeamMemberInput: z.ZodObject<{
    teamId: z.ZodString;
    email: z.ZodString;
    role: z.ZodDefault<z.ZodEnum<["EDITOR", "VIEWER"]>>;
}, "strip", z.ZodTypeAny, {
    email: string;
    role: "EDITOR" | "VIEWER";
    teamId: string;
}, {
    email: string;
    teamId: string;
    role?: "EDITOR" | "VIEWER" | undefined;
}>;
/** `sent`: SMTP accepted it. `failed`: SMTP error or timeout, the invite still
 *  exists. `disabled`: no SMTP on this server, share `link` yourself. */
export declare const InviteMailResult: z.ZodEnum<["sent", "failed", "disabled"]>;
export type InviteMailResult = z.infer<typeof InviteMailResult>;
/** POST /teams/:id/invite and POST /teams/:id/invites/:inviteId/resend. */
export declare const InviteOutput: z.ZodObject<{
    id: z.ZodString;
    teamId: z.ZodString;
    email: z.ZodString;
    code: z.ZodString;
    role: z.ZodEnum<["EDITOR", "VIEWER"]>;
    expiresAt: z.ZodString;
    createdAt: z.ZodString;
    mail: z.ZodEnum<["sent", "failed", "disabled"]>;
    mailConfigured: z.ZodBoolean;
    /** `${PUBLIC_URL}/l#invite/<code>` — HTTPS, clickable in chat and mail. */
    link: z.ZodString;
}, "strip", z.ZodTypeAny, {
    link: string;
    code: string;
    email: string;
    id: string;
    role: "EDITOR" | "VIEWER";
    mailConfigured: boolean;
    createdAt: string;
    teamId: string;
    expiresAt: string;
    mail: "sent" | "failed" | "disabled";
}, {
    link: string;
    code: string;
    email: string;
    id: string;
    role: "EDITOR" | "VIEWER";
    mailConfigured: boolean;
    createdAt: string;
    teamId: string;
    expiresAt: string;
    mail: "sent" | "failed" | "disabled";
}>;
export type InviteOutput = z.infer<typeof InviteOutput>;
/** GET /teams/invite/:code — read-only, same checks as accept. */
export declare const InvitePreviewOutput: z.ZodObject<{
    teamName: z.ZodString;
    inviterName: z.ZodString;
    role: z.ZodEnum<["EDITOR", "VIEWER"]>;
    expiresAt: z.ZodString;
}, "strip", z.ZodTypeAny, {
    role: "EDITOR" | "VIEWER";
    expiresAt: string;
    teamName: string;
    inviterName: string;
}, {
    role: "EDITOR" | "VIEWER";
    expiresAt: string;
    teamName: string;
    inviterName: string;
}>;
export type InvitePreviewOutput = z.infer<typeof InvitePreviewOutput>;
export declare const AcceptInviteInput: z.ZodObject<{
    code: z.ZodString;
}, "strip", z.ZodTypeAny, {
    code: string;
}, {
    code: string;
}>;
export declare const UpdateMemberRoleInput: z.ZodObject<{
    teamId: z.ZodString;
    userId: z.ZodString;
    role: z.ZodEnum<["OWNER", "EDITOR", "VIEWER"]>;
}, "strip", z.ZodTypeAny, {
    role: "OWNER" | "EDITOR" | "VIEWER";
    teamId: string;
    userId: string;
}, {
    role: "OWNER" | "EDITOR" | "VIEWER";
    teamId: string;
    userId: string;
}>;
export declare const CreateWorkspaceInput: z.ZodObject<{
    name: z.ZodString;
    teamId: z.ZodOptional<z.ZodString>;
    id: z.ZodOptional<z.ZodString>;
}, "strip", z.ZodTypeAny, {
    name: string;
    id?: string | undefined;
    teamId?: string | undefined;
}, {
    name: string;
    id?: string | undefined;
    teamId?: string | undefined;
}>;
export declare const RenameWorkspaceInput: z.ZodObject<{
    id: z.ZodString;
    name: z.ZodString;
}, "strip", z.ZodTypeAny, {
    name: string;
    id: string;
}, {
    name: string;
    id: string;
}>;
export declare const WorkspaceRole: z.ZodNullable<z.ZodEnum<["OWNER", "EDITOR", "VIEWER"]>>;
export type WorkspaceRole = z.infer<typeof WorkspaceRole>;
export declare const Workspace: z.ZodObject<{
    id: z.ZodString;
    name: z.ZodString;
    ownerUserId: z.ZodNullable<z.ZodString>;
    ownerTeamId: z.ZodNullable<z.ZodString>;
    currentRevision: z.ZodEffects<z.ZodUnion<[z.ZodBigInt, z.ZodNumber, z.ZodString]>, string, string | number | bigint>;
    createdAt: z.ZodString;
    role: z.ZodOptional<z.ZodNullable<z.ZodEnum<["OWNER", "EDITOR", "VIEWER"]>>>;
    readOnly: z.ZodOptional<z.ZodLiteral<"plan">>;
    collab: z.ZodOptional<z.ZodBoolean>;
    share: z.ZodOptional<z.ZodObject<{
        publish: z.ZodBoolean;
        folderAcl: z.ZodBoolean;
        forks: z.ZodBoolean;
    }, "strip", z.ZodTypeAny, {
        publish: boolean;
        folderAcl: boolean;
        forks: boolean;
    }, {
        publish: boolean;
        folderAcl: boolean;
        forks: boolean;
    }>>;
}, "strip", z.ZodTypeAny, {
    name: string;
    id: string;
    createdAt: string;
    ownerUserId: string | null;
    ownerTeamId: string | null;
    currentRevision: string;
    role?: "OWNER" | "EDITOR" | "VIEWER" | null | undefined;
    readOnly?: "plan" | undefined;
    collab?: boolean | undefined;
    share?: {
        publish: boolean;
        folderAcl: boolean;
        forks: boolean;
    } | undefined;
}, {
    name: string;
    id: string;
    createdAt: string;
    ownerUserId: string | null;
    ownerTeamId: string | null;
    currentRevision: string | number | bigint;
    role?: "OWNER" | "EDITOR" | "VIEWER" | null | undefined;
    readOnly?: "plan" | undefined;
    collab?: boolean | undefined;
    share?: {
        publish: boolean;
        folderAcl: boolean;
        forks: boolean;
    } | undefined;
}>;
export declare const AccountPlanState: z.ZodEnum<["active", "trial", "grace", "restricted"]>;
export declare const AccountPlan: z.ZodObject<{
    plan: z.ZodString;
    state: z.ZodEnum<["active", "trial", "grace", "restricted"]>;
    graceUntil: z.ZodNullable<z.ZodString>;
    trialEndsAt: z.ZodOptional<z.ZodNullable<z.ZodString>>;
    endsAt: z.ZodOptional<z.ZodNullable<z.ZodString>>;
    /** Restricted with read-only overflow (ever paid); false = growth-only. Absent before UI round 1. */
    readOnlyOverflow: z.ZodOptional<z.ZodBoolean>;
}, "strip", z.ZodTypeAny, {
    state: "active" | "trial" | "grace" | "restricted";
    plan: string;
    graceUntil: string | null;
    trialEndsAt?: string | null | undefined;
    endsAt?: string | null | undefined;
    readOnlyOverflow?: boolean | undefined;
}, {
    state: "active" | "trial" | "grace" | "restricted";
    plan: string;
    graceUntil: string | null;
    trialEndsAt?: string | null | undefined;
    endsAt?: string | null | undefined;
    readOnlyOverflow?: boolean | undefined;
}>;
export type AccountPlan = z.infer<typeof AccountPlan>;
export declare const CompanyRole: z.ZodEnum<["OWNER", "ADMIN", "MEMBER"]>;
export type CompanyRole = z.infer<typeof CompanyRole>;
/** Top-level `account` of `GET /workspaces`. Absent from older servers. */
export declare const WorkspaceAccount: z.ZodObject<{
    personal: z.ZodObject<{
        plan: z.ZodString;
        state: z.ZodEnum<["active", "trial", "grace", "restricted"]>;
        graceUntil: z.ZodNullable<z.ZodString>;
        trialEndsAt: z.ZodOptional<z.ZodNullable<z.ZodString>>;
        endsAt: z.ZodOptional<z.ZodNullable<z.ZodString>>;
        /** Restricted with read-only overflow (ever paid); false = growth-only. Absent before UI round 1. */
        readOnlyOverflow: z.ZodOptional<z.ZodBoolean>;
    }, "strip", z.ZodTypeAny, {
        state: "active" | "trial" | "grace" | "restricted";
        plan: string;
        graceUntil: string | null;
        trialEndsAt?: string | null | undefined;
        endsAt?: string | null | undefined;
        readOnlyOverflow?: boolean | undefined;
    }, {
        state: "active" | "trial" | "grace" | "restricted";
        plan: string;
        graceUntil: string | null;
        trialEndsAt?: string | null | undefined;
        endsAt?: string | null | undefined;
        readOnlyOverflow?: boolean | undefined;
    }>;
    company: z.ZodOptional<z.ZodObject<{
        plan: z.ZodString;
        state: z.ZodEnum<["active", "trial", "grace", "restricted"]>;
        graceUntil: z.ZodNullable<z.ZodString>;
        trialEndsAt: z.ZodOptional<z.ZodNullable<z.ZodString>>;
        endsAt: z.ZodOptional<z.ZodNullable<z.ZodString>>;
        /** Restricted with read-only overflow (ever paid); false = growth-only. Absent before UI round 1. */
        readOnlyOverflow: z.ZodOptional<z.ZodBoolean>;
    } & {
        id: z.ZodString;
        name: z.ZodString;
        role: z.ZodEnum<["OWNER", "ADMIN", "MEMBER"]>;
    }, "strip", z.ZodTypeAny, {
        state: "active" | "trial" | "grace" | "restricted";
        plan: string;
        graceUntil: string | null;
        name: string;
        id: string;
        role: "OWNER" | "ADMIN" | "MEMBER";
        trialEndsAt?: string | null | undefined;
        endsAt?: string | null | undefined;
        readOnlyOverflow?: boolean | undefined;
    }, {
        state: "active" | "trial" | "grace" | "restricted";
        plan: string;
        graceUntil: string | null;
        name: string;
        id: string;
        role: "OWNER" | "ADMIN" | "MEMBER";
        trialEndsAt?: string | null | undefined;
        endsAt?: string | null | undefined;
        readOnlyOverflow?: boolean | undefined;
    }>>;
}, "strip", z.ZodTypeAny, {
    personal: {
        state: "active" | "trial" | "grace" | "restricted";
        plan: string;
        graceUntil: string | null;
        trialEndsAt?: string | null | undefined;
        endsAt?: string | null | undefined;
        readOnlyOverflow?: boolean | undefined;
    };
    company?: {
        state: "active" | "trial" | "grace" | "restricted";
        plan: string;
        graceUntil: string | null;
        name: string;
        id: string;
        role: "OWNER" | "ADMIN" | "MEMBER";
        trialEndsAt?: string | null | undefined;
        endsAt?: string | null | undefined;
        readOnlyOverflow?: boolean | undefined;
    } | undefined;
}, {
    personal: {
        state: "active" | "trial" | "grace" | "restricted";
        plan: string;
        graceUntil: string | null;
        trialEndsAt?: string | null | undefined;
        endsAt?: string | null | undefined;
        readOnlyOverflow?: boolean | undefined;
    };
    company?: {
        state: "active" | "trial" | "grace" | "restricted";
        plan: string;
        graceUntil: string | null;
        name: string;
        id: string;
        role: "OWNER" | "ADMIN" | "MEMBER";
        trialEndsAt?: string | null | undefined;
        endsAt?: string | null | undefined;
        readOnlyOverflow?: boolean | undefined;
    } | undefined;
}>;
export type WorkspaceAccount = z.infer<typeof WorkspaceAccount>;
export declare const MockDefinition: z.ZodObject<{
    id: z.ZodString;
    name: z.ZodDefault<z.ZodString>;
    /** HTTP method to match. Use '*' to match any method. */
    method: z.ZodDefault<z.ZodString>;
    /** Path pattern. `:name` segments match a single non-slash segment;
     *  `*` matches the rest of the path. Anchored to the start of the URL.
     *  Example: `/users/:id` matches `/users/123` but not `/users/123/posts`. */
    pathPattern: z.ZodDefault<z.ZodString>;
    enabled: z.ZodDefault<z.ZodBoolean>;
    status: z.ZodDefault<z.ZodNumber>;
    headers: z.ZodDefault<z.ZodArray<z.ZodObject<{
        key: z.ZodString;
        value: z.ZodString;
    }, "strip", z.ZodTypeAny, {
        value: string;
        key: string;
    }, {
        value: string;
        key: string;
    }>, "many">>;
    contentType: z.ZodDefault<z.ZodString>;
    body: z.ZodDefault<z.ZodString>;
    /** Artificial latency before sending the response. */
    delayMs: z.ZodDefault<z.ZodNumber>;
}, "strip", z.ZodTypeAny, {
    status: number;
    name: string;
    id: string;
    enabled: boolean;
    method: string;
    headers: {
        value: string;
        key: string;
    }[];
    body: string;
    pathPattern: string;
    contentType: string;
    delayMs: number;
}, {
    id: string;
    status?: number | undefined;
    name?: string | undefined;
    enabled?: boolean | undefined;
    method?: string | undefined;
    headers?: {
        value: string;
        key: string;
    }[] | undefined;
    body?: string | undefined;
    pathPattern?: string | undefined;
    contentType?: string | undefined;
    delayMs?: number | undefined;
}>;
export type MockDefinition = z.infer<typeof MockDefinition>;
export declare const MOCKS_MAX_PER_COLLECTION = 100;
export declare const MOCK_BODY_MAX_BYTES: number;
export declare const MOCKS_MAX_BYTES: number;
/** Error code prefix main raises when a mocks edit would grow past the caps. */
export declare const MOCKS_TOO_LARGE = "MOCKS_TOO_LARGE";
/** Why a collection's mock list cannot sync (count, body or total size), or null. */
export declare function mocksCapError(mocks: ReadonlyArray<unknown>): string | null;
/** Wire `mocks` of a collection upsert, caps included (server 400, main check before queuing). */
export declare const CollectionMocks: z.ZodEffects<z.ZodArray<z.ZodObject<{
    id: z.ZodString;
    name: z.ZodDefault<z.ZodString>;
    /** HTTP method to match. Use '*' to match any method. */
    method: z.ZodDefault<z.ZodString>;
    /** Path pattern. `:name` segments match a single non-slash segment;
     *  `*` matches the rest of the path. Anchored to the start of the URL.
     *  Example: `/users/:id` matches `/users/123` but not `/users/123/posts`. */
    pathPattern: z.ZodDefault<z.ZodString>;
    enabled: z.ZodDefault<z.ZodBoolean>;
    status: z.ZodDefault<z.ZodNumber>;
    headers: z.ZodDefault<z.ZodArray<z.ZodObject<{
        key: z.ZodString;
        value: z.ZodString;
    }, "strip", z.ZodTypeAny, {
        value: string;
        key: string;
    }, {
        value: string;
        key: string;
    }>, "many">>;
    contentType: z.ZodDefault<z.ZodString>;
    body: z.ZodDefault<z.ZodString>;
    /** Artificial latency before sending the response. */
    delayMs: z.ZodDefault<z.ZodNumber>;
}, "strip", z.ZodTypeAny, {
    status: number;
    name: string;
    id: string;
    enabled: boolean;
    method: string;
    headers: {
        value: string;
        key: string;
    }[];
    body: string;
    pathPattern: string;
    contentType: string;
    delayMs: number;
}, {
    id: string;
    status?: number | undefined;
    name?: string | undefined;
    enabled?: boolean | undefined;
    method?: string | undefined;
    headers?: {
        value: string;
        key: string;
    }[] | undefined;
    body?: string | undefined;
    pathPattern?: string | undefined;
    contentType?: string | undefined;
    delayMs?: number | undefined;
}>, "many">, {
    status: number;
    name: string;
    id: string;
    enabled: boolean;
    method: string;
    headers: {
        value: string;
        key: string;
    }[];
    body: string;
    pathPattern: string;
    contentType: string;
    delayMs: number;
}[], {
    id: string;
    status?: number | undefined;
    name?: string | undefined;
    enabled?: boolean | undefined;
    method?: string | undefined;
    headers?: {
        value: string;
        key: string;
    }[] | undefined;
    body?: string | undefined;
    pathPattern?: string | undefined;
    contentType?: string | undefined;
    delayMs?: number | undefined;
}[]>;
export declare const Collection: z.ZodObject<{
    id: z.ZodString;
    workspaceId: z.ZodString;
    parentId: z.ZodNullable<z.ZodString>;
    name: z.ZodString;
    description: z.ZodDefault<z.ZodString>;
    sortOrder: z.ZodDefault<z.ZodNumber>;
    variables: z.ZodDefault<z.ZodArray<z.ZodObject<{
        key: z.ZodString;
        value: z.ZodString;
        /** @deprecated Unused since F1-04 (secrets live in variable_local_values). */
        secretRef: z.ZodOptional<z.ZodNullable<z.ZodString>>;
        localValue: z.ZodOptional<z.ZodNullable<z.ZodString>>;
        enabled: z.ZodOptional<z.ZodBoolean>;
        secret: z.ZodOptional<z.ZodBoolean>;
    }, "strip", z.ZodTypeAny, {
        value: string;
        key: string;
        enabled?: boolean | undefined;
        secretRef?: string | null | undefined;
        localValue?: string | null | undefined;
        secret?: boolean | undefined;
    }, {
        value: string;
        key: string;
        enabled?: boolean | undefined;
        secretRef?: string | null | undefined;
        localValue?: string | null | undefined;
        secret?: boolean | undefined;
    }>, "many">>;
    mocks: z.ZodDefault<z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        name: z.ZodDefault<z.ZodString>;
        /** HTTP method to match. Use '*' to match any method. */
        method: z.ZodDefault<z.ZodString>;
        /** Path pattern. `:name` segments match a single non-slash segment;
         *  `*` matches the rest of the path. Anchored to the start of the URL.
         *  Example: `/users/:id` matches `/users/123` but not `/users/123/posts`. */
        pathPattern: z.ZodDefault<z.ZodString>;
        enabled: z.ZodDefault<z.ZodBoolean>;
        status: z.ZodDefault<z.ZodNumber>;
        headers: z.ZodDefault<z.ZodArray<z.ZodObject<{
            key: z.ZodString;
            value: z.ZodString;
        }, "strip", z.ZodTypeAny, {
            value: string;
            key: string;
        }, {
            value: string;
            key: string;
        }>, "many">>;
        contentType: z.ZodDefault<z.ZodString>;
        body: z.ZodDefault<z.ZodString>;
        /** Artificial latency before sending the response. */
        delayMs: z.ZodDefault<z.ZodNumber>;
    }, "strip", z.ZodTypeAny, {
        status: number;
        name: string;
        id: string;
        enabled: boolean;
        method: string;
        headers: {
            value: string;
            key: string;
        }[];
        body: string;
        pathPattern: string;
        contentType: string;
        delayMs: number;
    }, {
        id: string;
        status?: number | undefined;
        name?: string | undefined;
        enabled?: boolean | undefined;
        method?: string | undefined;
        headers?: {
            value: string;
            key: string;
        }[] | undefined;
        body?: string | undefined;
        pathPattern?: string | undefined;
        contentType?: string | undefined;
        delayMs?: number | undefined;
    }>, "many">>;
    auth: z.ZodDefault<z.ZodDiscriminatedUnion<"type", [z.ZodObject<{
        type: z.ZodLiteral<"inherit">;
    }, "strip", z.ZodTypeAny, {
        type: "inherit";
    }, {
        type: "inherit";
    }>, z.ZodObject<{
        type: z.ZodLiteral<"none">;
    }, "strip", z.ZodTypeAny, {
        type: "none";
    }, {
        type: "none";
    }>, z.ZodObject<{
        type: z.ZodLiteral<"bearer">;
        token: z.ZodString;
    }, "strip", z.ZodTypeAny, {
        type: "bearer";
        token: string;
    }, {
        type: "bearer";
        token: string;
    }>, z.ZodObject<{
        type: z.ZodLiteral<"basic">;
        username: z.ZodString;
        password: z.ZodString;
    }, "strip", z.ZodTypeAny, {
        password: string;
        type: "basic";
        username: string;
    }, {
        password: string;
        type: "basic";
        username: string;
    }>, z.ZodObject<{
        type: z.ZodLiteral<"apiKey">;
        key: z.ZodString;
        value: z.ZodString;
        placement: z.ZodEnum<["header", "query"]>;
    }, "strip", z.ZodTypeAny, {
        value: string;
        type: "apiKey";
        key: string;
        placement: "header" | "query";
    }, {
        value: string;
        type: "apiKey";
        key: string;
        placement: "header" | "query";
    }>, z.ZodObject<{
        type: z.ZodLiteral<"oauth2">;
        grant: z.ZodEnum<["client_credentials", "password", "authorization_code"]>;
        tokenUrl: z.ZodDefault<z.ZodString>;
        authUrl: z.ZodOptional<z.ZodString>;
        redirectUri: z.ZodOptional<z.ZodString>;
        clientId: z.ZodDefault<z.ZodString>;
        clientSecret: z.ZodDefault<z.ZodString>;
        scope: z.ZodOptional<z.ZodString>;
        username: z.ZodOptional<z.ZodString>;
        password: z.ZodOptional<z.ZodString>;
        headerPrefix: z.ZodDefault<z.ZodString>;
        tokenCacheKey: z.ZodDefault<z.ZodString>;
    }, "strip", z.ZodTypeAny, {
        type: "oauth2";
        grant: "password" | "client_credentials" | "authorization_code";
        tokenUrl: string;
        clientId: string;
        clientSecret: string;
        headerPrefix: string;
        tokenCacheKey: string;
        password?: string | undefined;
        username?: string | undefined;
        authUrl?: string | undefined;
        redirectUri?: string | undefined;
        scope?: string | undefined;
    }, {
        type: "oauth2";
        grant: "password" | "client_credentials" | "authorization_code";
        password?: string | undefined;
        username?: string | undefined;
        tokenUrl?: string | undefined;
        authUrl?: string | undefined;
        redirectUri?: string | undefined;
        clientId?: string | undefined;
        clientSecret?: string | undefined;
        scope?: string | undefined;
        headerPrefix?: string | undefined;
        tokenCacheKey?: string | undefined;
    }>]>>;
    headers: z.ZodDefault<z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        key: z.ZodString;
        value: z.ZodString;
        enabled: z.ZodDefault<z.ZodBoolean>;
        description: z.ZodOptional<z.ZodString>;
    }, "strip", z.ZodTypeAny, {
        value: string;
        id: string;
        key: string;
        enabled: boolean;
        description?: string | undefined;
    }, {
        value: string;
        id: string;
        key: string;
        enabled?: boolean | undefined;
        description?: string | undefined;
    }>, "many">>;
    revision: z.ZodOptional<z.ZodString>;
}, "strip", z.ZodTypeAny, {
    name: string;
    id: string;
    workspaceId: string;
    description: string;
    variables: {
        value: string;
        key: string;
        enabled?: boolean | undefined;
        secretRef?: string | null | undefined;
        localValue?: string | null | undefined;
        secret?: boolean | undefined;
    }[];
    headers: {
        value: string;
        id: string;
        key: string;
        enabled: boolean;
        description?: string | undefined;
    }[];
    auth: {
        type: "none";
    } | {
        type: "bearer";
        token: string;
    } | {
        password: string;
        type: "basic";
        username: string;
    } | {
        value: string;
        type: "apiKey";
        key: string;
        placement: "header" | "query";
    } | {
        type: "oauth2";
        grant: "password" | "client_credentials" | "authorization_code";
        tokenUrl: string;
        clientId: string;
        clientSecret: string;
        headerPrefix: string;
        tokenCacheKey: string;
        password?: string | undefined;
        username?: string | undefined;
        authUrl?: string | undefined;
        redirectUri?: string | undefined;
        scope?: string | undefined;
    } | {
        type: "inherit";
    };
    sortOrder: number;
    parentId: string | null;
    mocks: {
        status: number;
        name: string;
        id: string;
        enabled: boolean;
        method: string;
        headers: {
            value: string;
            key: string;
        }[];
        body: string;
        pathPattern: string;
        contentType: string;
        delayMs: number;
    }[];
    revision?: string | undefined;
}, {
    name: string;
    id: string;
    workspaceId: string;
    parentId: string | null;
    description?: string | undefined;
    variables?: {
        value: string;
        key: string;
        enabled?: boolean | undefined;
        secretRef?: string | null | undefined;
        localValue?: string | null | undefined;
        secret?: boolean | undefined;
    }[] | undefined;
    headers?: {
        value: string;
        id: string;
        key: string;
        enabled?: boolean | undefined;
        description?: string | undefined;
    }[] | undefined;
    auth?: {
        type: "none";
    } | {
        type: "bearer";
        token: string;
    } | {
        password: string;
        type: "basic";
        username: string;
    } | {
        value: string;
        type: "apiKey";
        key: string;
        placement: "header" | "query";
    } | {
        type: "oauth2";
        grant: "password" | "client_credentials" | "authorization_code";
        password?: string | undefined;
        username?: string | undefined;
        tokenUrl?: string | undefined;
        authUrl?: string | undefined;
        redirectUri?: string | undefined;
        clientId?: string | undefined;
        clientSecret?: string | undefined;
        scope?: string | undefined;
        headerPrefix?: string | undefined;
        tokenCacheKey?: string | undefined;
    } | {
        type: "inherit";
    } | undefined;
    sortOrder?: number | undefined;
    revision?: string | undefined;
    mocks?: {
        id: string;
        status?: number | undefined;
        name?: string | undefined;
        enabled?: boolean | undefined;
        method?: string | undefined;
        headers?: {
            value: string;
            key: string;
        }[] | undefined;
        body?: string | undefined;
        pathPattern?: string | undefined;
        contentType?: string | undefined;
        delayMs?: number | undefined;
    }[] | undefined;
}>;
export type Collection = z.infer<typeof Collection>;
export declare const Environment: z.ZodObject<{
    id: z.ZodString;
    workspaceId: z.ZodString;
    name: z.ZodString;
    sortOrder: z.ZodDefault<z.ZodNumber>;
    variables: z.ZodDefault<z.ZodArray<z.ZodObject<{
        key: z.ZodString;
        value: z.ZodString;
        /** @deprecated Unused since F1-04 (secrets live in variable_local_values). */
        secretRef: z.ZodOptional<z.ZodNullable<z.ZodString>>;
        localValue: z.ZodOptional<z.ZodNullable<z.ZodString>>;
        enabled: z.ZodOptional<z.ZodBoolean>;
        secret: z.ZodOptional<z.ZodBoolean>;
    }, "strip", z.ZodTypeAny, {
        value: string;
        key: string;
        enabled?: boolean | undefined;
        secretRef?: string | null | undefined;
        localValue?: string | null | undefined;
        secret?: boolean | undefined;
    }, {
        value: string;
        key: string;
        enabled?: boolean | undefined;
        secretRef?: string | null | undefined;
        localValue?: string | null | undefined;
        secret?: boolean | undefined;
    }>, "many">>;
    revision: z.ZodOptional<z.ZodString>;
}, "strip", z.ZodTypeAny, {
    name: string;
    id: string;
    workspaceId: string;
    variables: {
        value: string;
        key: string;
        enabled?: boolean | undefined;
        secretRef?: string | null | undefined;
        localValue?: string | null | undefined;
        secret?: boolean | undefined;
    }[];
    sortOrder: number;
    revision?: string | undefined;
}, {
    name: string;
    id: string;
    workspaceId: string;
    variables?: {
        value: string;
        key: string;
        enabled?: boolean | undefined;
        secretRef?: string | null | undefined;
        localValue?: string | null | undefined;
        secret?: boolean | undefined;
    }[] | undefined;
    sortOrder?: number | undefined;
    revision?: string | undefined;
}>;
export type Environment = z.infer<typeof Environment>;
