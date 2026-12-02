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
    secretRef?: string | null | undefined;
    localValue?: string | null | undefined;
    enabled?: boolean | undefined;
    secret?: boolean | undefined;
}, {
    value: string;
    key: string;
    secretRef?: string | null | undefined;
    localValue?: string | null | undefined;
    enabled?: boolean | undefined;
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
    email: string;
    code: string;
    id: string;
    role: "EDITOR" | "VIEWER";
    mailConfigured: boolean;
    teamId: string;
    expiresAt: string;
    createdAt: string;
    mail: "sent" | "failed" | "disabled";
    link: string;
}, {
    email: string;
    code: string;
    id: string;
    role: "EDITOR" | "VIEWER";
    mailConfigured: boolean;
    teamId: string;
    expiresAt: string;
    createdAt: string;
    mail: "sent" | "failed" | "disabled";
    link: string;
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
}, "strip", z.ZodTypeAny, {
    name: string;
    id: string;
    createdAt: string;
    ownerUserId: string | null;
    ownerTeamId: string | null;
    currentRevision: string;
    role?: "OWNER" | "EDITOR" | "VIEWER" | null | undefined;
}, {
    name: string;
    id: string;
    createdAt: string;
    ownerUserId: string | null;
    ownerTeamId: string | null;
    currentRevision: string | number | bigint;
    role?: "OWNER" | "EDITOR" | "VIEWER" | null | undefined;
}>;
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
    name: string;
    status: number;
    id: string;
    enabled: boolean;
    method: string;
    pathPattern: string;
    headers: {
        value: string;
        key: string;
    }[];
    contentType: string;
    body: string;
    delayMs: number;
}, {
    id: string;
    name?: string | undefined;
    status?: number | undefined;
    enabled?: boolean | undefined;
    method?: string | undefined;
    pathPattern?: string | undefined;
    headers?: {
        value: string;
        key: string;
    }[] | undefined;
    contentType?: string | undefined;
    body?: string | undefined;
    delayMs?: number | undefined;
}>;
export type MockDefinition = z.infer<typeof MockDefinition>;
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
        secretRef?: string | null | undefined;
        localValue?: string | null | undefined;
        enabled?: boolean | undefined;
        secret?: boolean | undefined;
    }, {
        value: string;
        key: string;
        secretRef?: string | null | undefined;
        localValue?: string | null | undefined;
        enabled?: boolean | undefined;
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
        name: string;
        status: number;
        id: string;
        enabled: boolean;
        method: string;
        pathPattern: string;
        headers: {
            value: string;
            key: string;
        }[];
        contentType: string;
        body: string;
        delayMs: number;
    }, {
        id: string;
        name?: string | undefined;
        status?: number | undefined;
        enabled?: boolean | undefined;
        method?: string | undefined;
        pathPattern?: string | undefined;
        headers?: {
            value: string;
            key: string;
        }[] | undefined;
        contentType?: string | undefined;
        body?: string | undefined;
        delayMs?: number | undefined;
    }>, "many">>;
    revision: z.ZodOptional<z.ZodString>;
}, "strip", z.ZodTypeAny, {
    name: string;
    id: string;
    workspaceId: string;
    parentId: string | null;
    description: string;
    sortOrder: number;
    variables: {
        value: string;
        key: string;
        secretRef?: string | null | undefined;
        localValue?: string | null | undefined;
        enabled?: boolean | undefined;
        secret?: boolean | undefined;
    }[];
    mocks: {
        name: string;
        status: number;
        id: string;
        enabled: boolean;
        method: string;
        pathPattern: string;
        headers: {
            value: string;
            key: string;
        }[];
        contentType: string;
        body: string;
        delayMs: number;
    }[];
    revision?: string | undefined;
}, {
    name: string;
    id: string;
    workspaceId: string;
    parentId: string | null;
    description?: string | undefined;
    sortOrder?: number | undefined;
    variables?: {
        value: string;
        key: string;
        secretRef?: string | null | undefined;
        localValue?: string | null | undefined;
        enabled?: boolean | undefined;
        secret?: boolean | undefined;
    }[] | undefined;
    mocks?: {
        id: string;
        name?: string | undefined;
        status?: number | undefined;
        enabled?: boolean | undefined;
        method?: string | undefined;
        pathPattern?: string | undefined;
        headers?: {
            value: string;
            key: string;
        }[] | undefined;
        contentType?: string | undefined;
        body?: string | undefined;
        delayMs?: number | undefined;
    }[] | undefined;
    revision?: string | undefined;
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
        secretRef?: string | null | undefined;
        localValue?: string | null | undefined;
        enabled?: boolean | undefined;
        secret?: boolean | undefined;
    }, {
        value: string;
        key: string;
        secretRef?: string | null | undefined;
        localValue?: string | null | undefined;
        enabled?: boolean | undefined;
        secret?: boolean | undefined;
    }>, "many">>;
    revision: z.ZodOptional<z.ZodString>;
}, "strip", z.ZodTypeAny, {
    name: string;
    id: string;
    workspaceId: string;
    sortOrder: number;
    variables: {
        value: string;
        key: string;
        secretRef?: string | null | undefined;
        localValue?: string | null | undefined;
        enabled?: boolean | undefined;
        secret?: boolean | undefined;
    }[];
    revision?: string | undefined;
}, {
    name: string;
    id: string;
    workspaceId: string;
    sortOrder?: number | undefined;
    variables?: {
        value: string;
        key: string;
        secretRef?: string | null | undefined;
        localValue?: string | null | undefined;
        enabled?: boolean | undefined;
        secret?: boolean | undefined;
    }[] | undefined;
    revision?: string | undefined;
}>;
export type Environment = z.infer<typeof Environment>;
