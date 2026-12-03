import { z } from 'zod';
export declare const RegisterInput: z.ZodObject<{
    email: z.ZodString;
    name: z.ZodString;
    password: z.ZodString;
}, "strip", z.ZodTypeAny, {
    email: string;
    name: string;
    password: string;
}, {
    email: string;
    name: string;
    password: string;
}>;
export type RegisterInput = z.infer<typeof RegisterInput>;
export declare const LoginInput: z.ZodObject<{
    email: z.ZodString;
    password: z.ZodString;
    device: z.ZodOptional<z.ZodObject<{
        label: z.ZodString;
        platform: z.ZodEnum<["macos", "windows", "linux"]>;
        appVersion: z.ZodString;
    }, "strip", z.ZodTypeAny, {
        label: string;
        platform: "macos" | "windows" | "linux";
        appVersion: string;
    }, {
        label: string;
        platform: "macos" | "windows" | "linux";
        appVersion: string;
    }>>;
    client: z.ZodOptional<z.ZodEnum<["desktop", "web"]>>;
}, "strip", z.ZodTypeAny, {
    email: string;
    password: string;
    device?: {
        label: string;
        platform: "macos" | "windows" | "linux";
        appVersion: string;
    } | undefined;
    client?: "desktop" | "web" | undefined;
}, {
    email: string;
    password: string;
    device?: {
        label: string;
        platform: "macos" | "windows" | "linux";
        appVersion: string;
    } | undefined;
    client?: "desktop" | "web" | undefined;
}>;
export type LoginInput = z.infer<typeof LoginInput>;
export declare const WebHandoffInput: z.ZodObject<{
    to: z.ZodOptional<z.ZodString>;
}, "strip", z.ZodTypeAny, {
    to?: string | undefined;
}, {
    to?: string | undefined;
}>;
export type WebHandoffInput = z.infer<typeof WebHandoffInput>;
export declare const WebHandoffExchangeInput: z.ZodObject<{
    token: z.ZodString;
}, "strip", z.ZodTypeAny, {
    token: string;
}, {
    token: string;
}>;
export type WebHandoffExchangeInput = z.infer<typeof WebHandoffExchangeInput>;
export declare const ChangePasswordInput: z.ZodObject<{
    currentPassword: z.ZodString;
    newPassword: z.ZodString;
}, "strip", z.ZodTypeAny, {
    currentPassword: string;
    newPassword: string;
}, {
    currentPassword: string;
    newPassword: string;
}>;
export type ChangePasswordInput = z.infer<typeof ChangePasswordInput>;
export declare const LoginOutput: z.ZodObject<{
    sessionId: z.ZodString;
    user: z.ZodObject<{
        id: z.ZodString;
        email: z.ZodString;
        name: z.ZodString;
    }, "strip", z.ZodTypeAny, {
        email: string;
        name: string;
        id: string;
    }, {
        email: string;
        name: string;
        id: string;
    }>;
    device: z.ZodOptional<z.ZodObject<{
        id: z.ZodString;
        label: z.ZodString;
    }, "strip", z.ZodTypeAny, {
        label: string;
        id: string;
    }, {
        label: string;
        id: string;
    }>>;
}, "strip", z.ZodTypeAny, {
    sessionId: string;
    user: {
        email: string;
        name: string;
        id: string;
    };
    device?: {
        label: string;
        id: string;
    } | undefined;
}, {
    sessionId: string;
    user: {
        email: string;
        name: string;
        id: string;
    };
    device?: {
        label: string;
        id: string;
    } | undefined;
}>;
export type LoginOutput = z.infer<typeof LoginOutput>;
export declare const TeamSummary: z.ZodObject<{
    id: z.ZodString;
    name: z.ZodString;
    role: z.ZodEnum<["OWNER", "EDITOR", "VIEWER"]>;
}, "strip", z.ZodTypeAny, {
    name: string;
    id: string;
    role: "OWNER" | "EDITOR" | "VIEWER";
}, {
    name: string;
    id: string;
    role: "OWNER" | "EDITOR" | "VIEWER";
}>;
export declare const DeviceSummary: z.ZodObject<{
    id: z.ZodString;
    label: z.ZodString;
    platform: z.ZodEnum<["macos", "windows", "linux", "web"]>;
    appVersion: z.ZodString;
    lastSeenAt: z.ZodString;
    current: z.ZodBoolean;
}, "strip", z.ZodTypeAny, {
    label: string;
    platform: "macos" | "windows" | "linux" | "web";
    appVersion: string;
    id: string;
    lastSeenAt: string;
    current: boolean;
}, {
    label: string;
    platform: "macos" | "windows" | "linux" | "web";
    appVersion: string;
    id: string;
    lastSeenAt: string;
    current: boolean;
}>;
export declare const MeOutput: z.ZodObject<{
    id: z.ZodString;
    email: z.ZodString;
    name: z.ZodString;
    teams: z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        name: z.ZodString;
        role: z.ZodEnum<["OWNER", "EDITOR", "VIEWER"]>;
    }, "strip", z.ZodTypeAny, {
        name: string;
        id: string;
        role: "OWNER" | "EDITOR" | "VIEWER";
    }, {
        name: string;
        id: string;
        role: "OWNER" | "EDITOR" | "VIEWER";
    }>, "many">;
    devices: z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        label: z.ZodString;
        platform: z.ZodEnum<["macos", "windows", "linux", "web"]>;
        appVersion: z.ZodString;
        lastSeenAt: z.ZodString;
        current: z.ZodBoolean;
    }, "strip", z.ZodTypeAny, {
        label: string;
        platform: "macos" | "windows" | "linux" | "web";
        appVersion: string;
        id: string;
        lastSeenAt: string;
        current: boolean;
    }, {
        label: string;
        platform: "macos" | "windows" | "linux" | "web";
        appVersion: string;
        id: string;
        lastSeenAt: string;
        current: boolean;
    }>, "many">;
    emailVerified: z.ZodOptional<z.ZodBoolean>;
    mailConfigured: z.ZodOptional<z.ZodBoolean>;
}, "strip", z.ZodTypeAny, {
    teams: {
        name: string;
        id: string;
        role: "OWNER" | "EDITOR" | "VIEWER";
    }[];
    email: string;
    name: string;
    id: string;
    devices: {
        label: string;
        platform: "macos" | "windows" | "linux" | "web";
        appVersion: string;
        id: string;
        lastSeenAt: string;
        current: boolean;
    }[];
    emailVerified?: boolean | undefined;
    mailConfigured?: boolean | undefined;
}, {
    teams: {
        name: string;
        id: string;
        role: "OWNER" | "EDITOR" | "VIEWER";
    }[];
    email: string;
    name: string;
    id: string;
    devices: {
        label: string;
        platform: "macos" | "windows" | "linux" | "web";
        appVersion: string;
        id: string;
        lastSeenAt: string;
        current: boolean;
    }[];
    emailVerified?: boolean | undefined;
    mailConfigured?: boolean | undefined;
}>;
export type MeOutput = z.infer<typeof MeOutput>;
/** Raw reset / verification token: 32 random bytes, base64url (43 chars). */
export declare const AUTH_TOKEN_PATTERN: RegExp;
export declare const AuthToken: z.ZodString;
export declare const ForgotPasswordInput: z.ZodObject<{
    email: z.ZodString;
}, "strip", z.ZodTypeAny, {
    email: string;
}, {
    email: string;
}>;
export type ForgotPasswordInput = z.infer<typeof ForgotPasswordInput>;
/** Always returned, whether or not the account exists. */
export declare const ForgotPasswordOutput: z.ZodObject<{
    mailConfigured: z.ZodBoolean;
}, "strip", z.ZodTypeAny, {
    mailConfigured: boolean;
}, {
    mailConfigured: boolean;
}>;
export type ForgotPasswordOutput = z.infer<typeof ForgotPasswordOutput>;
export declare const ResetPasswordInput: z.ZodObject<{
    token: z.ZodString;
    password: z.ZodString;
}, "strip", z.ZodTypeAny, {
    password: string;
    token: string;
}, {
    password: string;
    token: string;
}>;
export type ResetPasswordInput = z.infer<typeof ResetPasswordInput>;
/** The account's email, so the client can prefill sign-in and drop its own
 *  session when it belongs to the same user. */
export declare const ResetPasswordOutput: z.ZodObject<{
    email: z.ZodString;
}, "strip", z.ZodTypeAny, {
    email: string;
}, {
    email: string;
}>;
export type ResetPasswordOutput = z.infer<typeof ResetPasswordOutput>;
export declare const VerifyEmailInput: z.ZodObject<{
    token: z.ZodString;
}, "strip", z.ZodTypeAny, {
    token: string;
}, {
    token: string;
}>;
export type VerifyEmailInput = z.infer<typeof VerifyEmailInput>;
