import { z } from 'zod';
/** Board wire JSON cap (a board always fits a 1 MB push chunk, alone if needed). */
export declare const CHAIN_BOARD_MAX_BYTES: number;
export declare const CHAIN_BOARD_MAX_NODES = 300;
/** Live (not deleted) boards per workspace; enforced in main (create, restore) and on the server (push). */
export declare const CHAIN_BOARDS_MAX_PER_WORKSPACE = 200;
export declare const CHAIN_NAME_MAX = 200;
/** UI-NAV-01: longest group ("folder") name of a chain. */
export declare const CHAIN_FOLDER_MAX = 100;
/** Error code prefixes main raises on chain writes (renderer matches on them). */
export declare const CHAIN_ERRORS: {
    readonly stale: "CHAIN_STALE";
    readonly tooLarge: "CHAIN_BOARD_TOO_LARGE";
    readonly limit: "CHAIN_LIMIT";
    readonly notFound: "CHAIN_NOT_FOUND";
};
export declare const ChainExtractRule: z.ZodObject<{
    id: z.ZodString;
    /** Dot/bracket JSON path into the response body. */
    path: z.ZodString;
    /** Global variable the value is written to. */
    variable: z.ZodString;
}, "strip", z.ZodTypeAny, {
    path: string;
    id: string;
    variable: string;
}, {
    path: string;
    id: string;
    variable: string;
}>;
/** A params / headers row, same shape the request editor stores. */
export declare const ChainOverrideRow: z.ZodObject<{
    id: z.ZodString;
    key: z.ZodString;
    value: z.ZodString;
    enabled: z.ZodOptional<z.ZodBoolean>;
    description: z.ZodOptional<z.ZodString>;
    kind: z.ZodOptional<z.ZodEnum<["text", "file"]>>;
}, "strip", z.ZodTypeAny, {
    value: string;
    id: string;
    key: string;
    enabled?: boolean | undefined;
    description?: string | undefined;
    kind?: "text" | "file" | undefined;
}, {
    value: string;
    id: string;
    key: string;
    enabled?: boolean | undefined;
    description?: string | undefined;
    kind?: "text" | "file" | undefined;
}>;
/** Chain-only data for one node; a missing field uses the saved request. */
export declare const ChainNodeOverrides: z.ZodObject<{
    queryParams: z.ZodOptional<z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        key: z.ZodString;
        value: z.ZodString;
        enabled: z.ZodOptional<z.ZodBoolean>;
        description: z.ZodOptional<z.ZodString>;
        kind: z.ZodOptional<z.ZodEnum<["text", "file"]>>;
    }, "strip", z.ZodTypeAny, {
        value: string;
        id: string;
        key: string;
        enabled?: boolean | undefined;
        description?: string | undefined;
        kind?: "text" | "file" | undefined;
    }, {
        value: string;
        id: string;
        key: string;
        enabled?: boolean | undefined;
        description?: string | undefined;
        kind?: "text" | "file" | undefined;
    }>, "many">>;
    headers: z.ZodOptional<z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        key: z.ZodString;
        value: z.ZodString;
        enabled: z.ZodOptional<z.ZodBoolean>;
        description: z.ZodOptional<z.ZodString>;
        kind: z.ZodOptional<z.ZodEnum<["text", "file"]>>;
    }, "strip", z.ZodTypeAny, {
        value: string;
        id: string;
        key: string;
        enabled?: boolean | undefined;
        description?: string | undefined;
        kind?: "text" | "file" | undefined;
    }, {
        value: string;
        id: string;
        key: string;
        enabled?: boolean | undefined;
        description?: string | undefined;
        kind?: "text" | "file" | undefined;
    }>, "many">>;
    /** Same shape as a saved request's body. */
    body: z.ZodOptional<z.ZodObject<{
        type: z.ZodString;
    }, "passthrough", z.ZodTypeAny, z.objectOutputType<{
        type: z.ZodString;
    }, z.ZodTypeAny, "passthrough">, z.objectInputType<{
        type: z.ZodString;
    }, z.ZodTypeAny, "passthrough">>>;
}, "strip", z.ZodTypeAny, {
    headers?: {
        value: string;
        id: string;
        key: string;
        enabled?: boolean | undefined;
        description?: string | undefined;
        kind?: "text" | "file" | undefined;
    }[] | undefined;
    queryParams?: {
        value: string;
        id: string;
        key: string;
        enabled?: boolean | undefined;
        description?: string | undefined;
        kind?: "text" | "file" | undefined;
    }[] | undefined;
    body?: z.objectOutputType<{
        type: z.ZodString;
    }, z.ZodTypeAny, "passthrough"> | undefined;
}, {
    headers?: {
        value: string;
        id: string;
        key: string;
        enabled?: boolean | undefined;
        description?: string | undefined;
        kind?: "text" | "file" | undefined;
    }[] | undefined;
    queryParams?: {
        value: string;
        id: string;
        key: string;
        enabled?: boolean | undefined;
        description?: string | undefined;
        kind?: "text" | "file" | undefined;
    }[] | undefined;
    body?: z.objectInputType<{
        type: z.ZodString;
    }, z.ZodTypeAny, "passthrough"> | undefined;
}>;
export declare const ChainNodeSchema: z.ZodObject<{
    id: z.ZodString;
    requestId: z.ZodString;
    x: z.ZodNumber;
    y: z.ZodNumber;
    extracts: z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        /** Dot/bracket JSON path into the response body. */
        path: z.ZodString;
        /** Global variable the value is written to. */
        variable: z.ZodString;
    }, "strip", z.ZodTypeAny, {
        path: string;
        id: string;
        variable: string;
    }, {
        path: string;
        id: string;
        variable: string;
    }>, "many">;
    overrides: z.ZodOptional<z.ZodObject<{
        queryParams: z.ZodOptional<z.ZodArray<z.ZodObject<{
            id: z.ZodString;
            key: z.ZodString;
            value: z.ZodString;
            enabled: z.ZodOptional<z.ZodBoolean>;
            description: z.ZodOptional<z.ZodString>;
            kind: z.ZodOptional<z.ZodEnum<["text", "file"]>>;
        }, "strip", z.ZodTypeAny, {
            value: string;
            id: string;
            key: string;
            enabled?: boolean | undefined;
            description?: string | undefined;
            kind?: "text" | "file" | undefined;
        }, {
            value: string;
            id: string;
            key: string;
            enabled?: boolean | undefined;
            description?: string | undefined;
            kind?: "text" | "file" | undefined;
        }>, "many">>;
        headers: z.ZodOptional<z.ZodArray<z.ZodObject<{
            id: z.ZodString;
            key: z.ZodString;
            value: z.ZodString;
            enabled: z.ZodOptional<z.ZodBoolean>;
            description: z.ZodOptional<z.ZodString>;
            kind: z.ZodOptional<z.ZodEnum<["text", "file"]>>;
        }, "strip", z.ZodTypeAny, {
            value: string;
            id: string;
            key: string;
            enabled?: boolean | undefined;
            description?: string | undefined;
            kind?: "text" | "file" | undefined;
        }, {
            value: string;
            id: string;
            key: string;
            enabled?: boolean | undefined;
            description?: string | undefined;
            kind?: "text" | "file" | undefined;
        }>, "many">>;
        /** Same shape as a saved request's body. */
        body: z.ZodOptional<z.ZodObject<{
            type: z.ZodString;
        }, "passthrough", z.ZodTypeAny, z.objectOutputType<{
            type: z.ZodString;
        }, z.ZodTypeAny, "passthrough">, z.objectInputType<{
            type: z.ZodString;
        }, z.ZodTypeAny, "passthrough">>>;
    }, "strip", z.ZodTypeAny, {
        headers?: {
            value: string;
            id: string;
            key: string;
            enabled?: boolean | undefined;
            description?: string | undefined;
            kind?: "text" | "file" | undefined;
        }[] | undefined;
        queryParams?: {
            value: string;
            id: string;
            key: string;
            enabled?: boolean | undefined;
            description?: string | undefined;
            kind?: "text" | "file" | undefined;
        }[] | undefined;
        body?: z.objectOutputType<{
            type: z.ZodString;
        }, z.ZodTypeAny, "passthrough"> | undefined;
    }, {
        headers?: {
            value: string;
            id: string;
            key: string;
            enabled?: boolean | undefined;
            description?: string | undefined;
            kind?: "text" | "file" | undefined;
        }[] | undefined;
        queryParams?: {
            value: string;
            id: string;
            key: string;
            enabled?: boolean | undefined;
            description?: string | undefined;
            kind?: "text" | "file" | undefined;
        }[] | undefined;
        body?: z.objectInputType<{
            type: z.ZodString;
        }, z.ZodTypeAny, "passthrough"> | undefined;
    }>>;
}, "strip", z.ZodTypeAny, {
    id: string;
    requestId: string;
    x: number;
    y: number;
    extracts: {
        path: string;
        id: string;
        variable: string;
    }[];
    overrides?: {
        headers?: {
            value: string;
            id: string;
            key: string;
            enabled?: boolean | undefined;
            description?: string | undefined;
            kind?: "text" | "file" | undefined;
        }[] | undefined;
        queryParams?: {
            value: string;
            id: string;
            key: string;
            enabled?: boolean | undefined;
            description?: string | undefined;
            kind?: "text" | "file" | undefined;
        }[] | undefined;
        body?: z.objectOutputType<{
            type: z.ZodString;
        }, z.ZodTypeAny, "passthrough"> | undefined;
    } | undefined;
}, {
    id: string;
    requestId: string;
    x: number;
    y: number;
    extracts: {
        path: string;
        id: string;
        variable: string;
    }[];
    overrides?: {
        headers?: {
            value: string;
            id: string;
            key: string;
            enabled?: boolean | undefined;
            description?: string | undefined;
            kind?: "text" | "file" | undefined;
        }[] | undefined;
        queryParams?: {
            value: string;
            id: string;
            key: string;
            enabled?: boolean | undefined;
            description?: string | undefined;
            kind?: "text" | "file" | undefined;
        }[] | undefined;
        body?: z.objectInputType<{
            type: z.ZodString;
        }, z.ZodTypeAny, "passthrough"> | undefined;
    } | undefined;
}>;
export declare const ChainEdgeSchema: z.ZodObject<{
    id: z.ZodString;
    source: z.ZodString;
    target: z.ZodString;
}, "strip", z.ZodTypeAny, {
    id: string;
    source: string;
    target: string;
}, {
    id: string;
    source: string;
    target: string;
}>;
/**
 * Board shape without the caps. Only main's legacy hand-over uses it on its
 * own: a pre-F3-02 board over the caps is kept as a local copy, never synced.
 * Boards of builds older than the run settings lack the two flags: they
 * default to true (the old store's defaults).
 */
export declare const ChainBoardShape: z.ZodObject<{
    nodes: z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        requestId: z.ZodString;
        x: z.ZodNumber;
        y: z.ZodNumber;
        extracts: z.ZodArray<z.ZodObject<{
            id: z.ZodString;
            /** Dot/bracket JSON path into the response body. */
            path: z.ZodString;
            /** Global variable the value is written to. */
            variable: z.ZodString;
        }, "strip", z.ZodTypeAny, {
            path: string;
            id: string;
            variable: string;
        }, {
            path: string;
            id: string;
            variable: string;
        }>, "many">;
        overrides: z.ZodOptional<z.ZodObject<{
            queryParams: z.ZodOptional<z.ZodArray<z.ZodObject<{
                id: z.ZodString;
                key: z.ZodString;
                value: z.ZodString;
                enabled: z.ZodOptional<z.ZodBoolean>;
                description: z.ZodOptional<z.ZodString>;
                kind: z.ZodOptional<z.ZodEnum<["text", "file"]>>;
            }, "strip", z.ZodTypeAny, {
                value: string;
                id: string;
                key: string;
                enabled?: boolean | undefined;
                description?: string | undefined;
                kind?: "text" | "file" | undefined;
            }, {
                value: string;
                id: string;
                key: string;
                enabled?: boolean | undefined;
                description?: string | undefined;
                kind?: "text" | "file" | undefined;
            }>, "many">>;
            headers: z.ZodOptional<z.ZodArray<z.ZodObject<{
                id: z.ZodString;
                key: z.ZodString;
                value: z.ZodString;
                enabled: z.ZodOptional<z.ZodBoolean>;
                description: z.ZodOptional<z.ZodString>;
                kind: z.ZodOptional<z.ZodEnum<["text", "file"]>>;
            }, "strip", z.ZodTypeAny, {
                value: string;
                id: string;
                key: string;
                enabled?: boolean | undefined;
                description?: string | undefined;
                kind?: "text" | "file" | undefined;
            }, {
                value: string;
                id: string;
                key: string;
                enabled?: boolean | undefined;
                description?: string | undefined;
                kind?: "text" | "file" | undefined;
            }>, "many">>;
            /** Same shape as a saved request's body. */
            body: z.ZodOptional<z.ZodObject<{
                type: z.ZodString;
            }, "passthrough", z.ZodTypeAny, z.objectOutputType<{
                type: z.ZodString;
            }, z.ZodTypeAny, "passthrough">, z.objectInputType<{
                type: z.ZodString;
            }, z.ZodTypeAny, "passthrough">>>;
        }, "strip", z.ZodTypeAny, {
            headers?: {
                value: string;
                id: string;
                key: string;
                enabled?: boolean | undefined;
                description?: string | undefined;
                kind?: "text" | "file" | undefined;
            }[] | undefined;
            queryParams?: {
                value: string;
                id: string;
                key: string;
                enabled?: boolean | undefined;
                description?: string | undefined;
                kind?: "text" | "file" | undefined;
            }[] | undefined;
            body?: z.objectOutputType<{
                type: z.ZodString;
            }, z.ZodTypeAny, "passthrough"> | undefined;
        }, {
            headers?: {
                value: string;
                id: string;
                key: string;
                enabled?: boolean | undefined;
                description?: string | undefined;
                kind?: "text" | "file" | undefined;
            }[] | undefined;
            queryParams?: {
                value: string;
                id: string;
                key: string;
                enabled?: boolean | undefined;
                description?: string | undefined;
                kind?: "text" | "file" | undefined;
            }[] | undefined;
            body?: z.objectInputType<{
                type: z.ZodString;
            }, z.ZodTypeAny, "passthrough"> | undefined;
        }>>;
    }, "strip", z.ZodTypeAny, {
        id: string;
        requestId: string;
        x: number;
        y: number;
        extracts: {
            path: string;
            id: string;
            variable: string;
        }[];
        overrides?: {
            headers?: {
                value: string;
                id: string;
                key: string;
                enabled?: boolean | undefined;
                description?: string | undefined;
                kind?: "text" | "file" | undefined;
            }[] | undefined;
            queryParams?: {
                value: string;
                id: string;
                key: string;
                enabled?: boolean | undefined;
                description?: string | undefined;
                kind?: "text" | "file" | undefined;
            }[] | undefined;
            body?: z.objectOutputType<{
                type: z.ZodString;
            }, z.ZodTypeAny, "passthrough"> | undefined;
        } | undefined;
    }, {
        id: string;
        requestId: string;
        x: number;
        y: number;
        extracts: {
            path: string;
            id: string;
            variable: string;
        }[];
        overrides?: {
            headers?: {
                value: string;
                id: string;
                key: string;
                enabled?: boolean | undefined;
                description?: string | undefined;
                kind?: "text" | "file" | undefined;
            }[] | undefined;
            queryParams?: {
                value: string;
                id: string;
                key: string;
                enabled?: boolean | undefined;
                description?: string | undefined;
                kind?: "text" | "file" | undefined;
            }[] | undefined;
            body?: z.objectInputType<{
                type: z.ZodString;
            }, z.ZodTypeAny, "passthrough"> | undefined;
        } | undefined;
    }>, "many">;
    edges: z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        source: z.ZodString;
        target: z.ZodString;
    }, "strip", z.ZodTypeAny, {
        id: string;
        source: string;
        target: string;
    }, {
        id: string;
        source: string;
        target: string;
    }>, "many">;
    stopOnFailure: z.ZodDefault<z.ZodBoolean>;
    failOnHttpError: z.ZodDefault<z.ZodBoolean>;
}, "strip", z.ZodTypeAny, {
    nodes: {
        id: string;
        requestId: string;
        x: number;
        y: number;
        extracts: {
            path: string;
            id: string;
            variable: string;
        }[];
        overrides?: {
            headers?: {
                value: string;
                id: string;
                key: string;
                enabled?: boolean | undefined;
                description?: string | undefined;
                kind?: "text" | "file" | undefined;
            }[] | undefined;
            queryParams?: {
                value: string;
                id: string;
                key: string;
                enabled?: boolean | undefined;
                description?: string | undefined;
                kind?: "text" | "file" | undefined;
            }[] | undefined;
            body?: z.objectOutputType<{
                type: z.ZodString;
            }, z.ZodTypeAny, "passthrough"> | undefined;
        } | undefined;
    }[];
    edges: {
        id: string;
        source: string;
        target: string;
    }[];
    stopOnFailure: boolean;
    failOnHttpError: boolean;
}, {
    nodes: {
        id: string;
        requestId: string;
        x: number;
        y: number;
        extracts: {
            path: string;
            id: string;
            variable: string;
        }[];
        overrides?: {
            headers?: {
                value: string;
                id: string;
                key: string;
                enabled?: boolean | undefined;
                description?: string | undefined;
                kind?: "text" | "file" | undefined;
            }[] | undefined;
            queryParams?: {
                value: string;
                id: string;
                key: string;
                enabled?: boolean | undefined;
                description?: string | undefined;
                kind?: "text" | "file" | undefined;
            }[] | undefined;
            body?: z.objectInputType<{
                type: z.ZodString;
            }, z.ZodTypeAny, "passthrough"> | undefined;
        } | undefined;
    }[];
    edges: {
        id: string;
        source: string;
        target: string;
    }[];
    stopOnFailure?: boolean | undefined;
    failOnHttpError?: boolean | undefined;
}>;
/** The synced board: graph + run settings (no viewport). */
export declare const ChainBoardData: z.ZodEffects<z.ZodObject<{
    stopOnFailure: z.ZodDefault<z.ZodBoolean>;
    failOnHttpError: z.ZodDefault<z.ZodBoolean>;
} & {
    nodes: z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        requestId: z.ZodString;
        x: z.ZodNumber;
        y: z.ZodNumber;
        extracts: z.ZodArray<z.ZodObject<{
            id: z.ZodString;
            /** Dot/bracket JSON path into the response body. */
            path: z.ZodString;
            /** Global variable the value is written to. */
            variable: z.ZodString;
        }, "strip", z.ZodTypeAny, {
            path: string;
            id: string;
            variable: string;
        }, {
            path: string;
            id: string;
            variable: string;
        }>, "many">;
        overrides: z.ZodOptional<z.ZodObject<{
            queryParams: z.ZodOptional<z.ZodArray<z.ZodObject<{
                id: z.ZodString;
                key: z.ZodString;
                value: z.ZodString;
                enabled: z.ZodOptional<z.ZodBoolean>;
                description: z.ZodOptional<z.ZodString>;
                kind: z.ZodOptional<z.ZodEnum<["text", "file"]>>;
            }, "strip", z.ZodTypeAny, {
                value: string;
                id: string;
                key: string;
                enabled?: boolean | undefined;
                description?: string | undefined;
                kind?: "text" | "file" | undefined;
            }, {
                value: string;
                id: string;
                key: string;
                enabled?: boolean | undefined;
                description?: string | undefined;
                kind?: "text" | "file" | undefined;
            }>, "many">>;
            headers: z.ZodOptional<z.ZodArray<z.ZodObject<{
                id: z.ZodString;
                key: z.ZodString;
                value: z.ZodString;
                enabled: z.ZodOptional<z.ZodBoolean>;
                description: z.ZodOptional<z.ZodString>;
                kind: z.ZodOptional<z.ZodEnum<["text", "file"]>>;
            }, "strip", z.ZodTypeAny, {
                value: string;
                id: string;
                key: string;
                enabled?: boolean | undefined;
                description?: string | undefined;
                kind?: "text" | "file" | undefined;
            }, {
                value: string;
                id: string;
                key: string;
                enabled?: boolean | undefined;
                description?: string | undefined;
                kind?: "text" | "file" | undefined;
            }>, "many">>;
            /** Same shape as a saved request's body. */
            body: z.ZodOptional<z.ZodObject<{
                type: z.ZodString;
            }, "passthrough", z.ZodTypeAny, z.objectOutputType<{
                type: z.ZodString;
            }, z.ZodTypeAny, "passthrough">, z.objectInputType<{
                type: z.ZodString;
            }, z.ZodTypeAny, "passthrough">>>;
        }, "strip", z.ZodTypeAny, {
            headers?: {
                value: string;
                id: string;
                key: string;
                enabled?: boolean | undefined;
                description?: string | undefined;
                kind?: "text" | "file" | undefined;
            }[] | undefined;
            queryParams?: {
                value: string;
                id: string;
                key: string;
                enabled?: boolean | undefined;
                description?: string | undefined;
                kind?: "text" | "file" | undefined;
            }[] | undefined;
            body?: z.objectOutputType<{
                type: z.ZodString;
            }, z.ZodTypeAny, "passthrough"> | undefined;
        }, {
            headers?: {
                value: string;
                id: string;
                key: string;
                enabled?: boolean | undefined;
                description?: string | undefined;
                kind?: "text" | "file" | undefined;
            }[] | undefined;
            queryParams?: {
                value: string;
                id: string;
                key: string;
                enabled?: boolean | undefined;
                description?: string | undefined;
                kind?: "text" | "file" | undefined;
            }[] | undefined;
            body?: z.objectInputType<{
                type: z.ZodString;
            }, z.ZodTypeAny, "passthrough"> | undefined;
        }>>;
    }, "strip", z.ZodTypeAny, {
        id: string;
        requestId: string;
        x: number;
        y: number;
        extracts: {
            path: string;
            id: string;
            variable: string;
        }[];
        overrides?: {
            headers?: {
                value: string;
                id: string;
                key: string;
                enabled?: boolean | undefined;
                description?: string | undefined;
                kind?: "text" | "file" | undefined;
            }[] | undefined;
            queryParams?: {
                value: string;
                id: string;
                key: string;
                enabled?: boolean | undefined;
                description?: string | undefined;
                kind?: "text" | "file" | undefined;
            }[] | undefined;
            body?: z.objectOutputType<{
                type: z.ZodString;
            }, z.ZodTypeAny, "passthrough"> | undefined;
        } | undefined;
    }, {
        id: string;
        requestId: string;
        x: number;
        y: number;
        extracts: {
            path: string;
            id: string;
            variable: string;
        }[];
        overrides?: {
            headers?: {
                value: string;
                id: string;
                key: string;
                enabled?: boolean | undefined;
                description?: string | undefined;
                kind?: "text" | "file" | undefined;
            }[] | undefined;
            queryParams?: {
                value: string;
                id: string;
                key: string;
                enabled?: boolean | undefined;
                description?: string | undefined;
                kind?: "text" | "file" | undefined;
            }[] | undefined;
            body?: z.objectInputType<{
                type: z.ZodString;
            }, z.ZodTypeAny, "passthrough"> | undefined;
        } | undefined;
    }>, "many">;
    edges: z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        source: z.ZodString;
        target: z.ZodString;
    }, "strip", z.ZodTypeAny, {
        id: string;
        source: string;
        target: string;
    }, {
        id: string;
        source: string;
        target: string;
    }>, "many">;
}, "strip", z.ZodTypeAny, {
    nodes: {
        id: string;
        requestId: string;
        x: number;
        y: number;
        extracts: {
            path: string;
            id: string;
            variable: string;
        }[];
        overrides?: {
            headers?: {
                value: string;
                id: string;
                key: string;
                enabled?: boolean | undefined;
                description?: string | undefined;
                kind?: "text" | "file" | undefined;
            }[] | undefined;
            queryParams?: {
                value: string;
                id: string;
                key: string;
                enabled?: boolean | undefined;
                description?: string | undefined;
                kind?: "text" | "file" | undefined;
            }[] | undefined;
            body?: z.objectOutputType<{
                type: z.ZodString;
            }, z.ZodTypeAny, "passthrough"> | undefined;
        } | undefined;
    }[];
    edges: {
        id: string;
        source: string;
        target: string;
    }[];
    stopOnFailure: boolean;
    failOnHttpError: boolean;
}, {
    nodes: {
        id: string;
        requestId: string;
        x: number;
        y: number;
        extracts: {
            path: string;
            id: string;
            variable: string;
        }[];
        overrides?: {
            headers?: {
                value: string;
                id: string;
                key: string;
                enabled?: boolean | undefined;
                description?: string | undefined;
                kind?: "text" | "file" | undefined;
            }[] | undefined;
            queryParams?: {
                value: string;
                id: string;
                key: string;
                enabled?: boolean | undefined;
                description?: string | undefined;
                kind?: "text" | "file" | undefined;
            }[] | undefined;
            body?: z.objectInputType<{
                type: z.ZodString;
            }, z.ZodTypeAny, "passthrough"> | undefined;
        } | undefined;
    }[];
    edges: {
        id: string;
        source: string;
        target: string;
    }[];
    stopOnFailure?: boolean | undefined;
    failOnHttpError?: boolean | undefined;
}>, {
    nodes: {
        id: string;
        requestId: string;
        x: number;
        y: number;
        extracts: {
            path: string;
            id: string;
            variable: string;
        }[];
        overrides?: {
            headers?: {
                value: string;
                id: string;
                key: string;
                enabled?: boolean | undefined;
                description?: string | undefined;
                kind?: "text" | "file" | undefined;
            }[] | undefined;
            queryParams?: {
                value: string;
                id: string;
                key: string;
                enabled?: boolean | undefined;
                description?: string | undefined;
                kind?: "text" | "file" | undefined;
            }[] | undefined;
            body?: z.objectOutputType<{
                type: z.ZodString;
            }, z.ZodTypeAny, "passthrough"> | undefined;
        } | undefined;
    }[];
    edges: {
        id: string;
        source: string;
        target: string;
    }[];
    stopOnFailure: boolean;
    failOnHttpError: boolean;
}, {
    nodes: {
        id: string;
        requestId: string;
        x: number;
        y: number;
        extracts: {
            path: string;
            id: string;
            variable: string;
        }[];
        overrides?: {
            headers?: {
                value: string;
                id: string;
                key: string;
                enabled?: boolean | undefined;
                description?: string | undefined;
                kind?: "text" | "file" | undefined;
            }[] | undefined;
            queryParams?: {
                value: string;
                id: string;
                key: string;
                enabled?: boolean | undefined;
                description?: string | undefined;
                kind?: "text" | "file" | undefined;
            }[] | undefined;
            body?: z.objectInputType<{
                type: z.ZodString;
            }, z.ZodTypeAny, "passthrough"> | undefined;
        } | undefined;
    }[];
    edges: {
        id: string;
        source: string;
        target: string;
    }[];
    stopOnFailure?: boolean | undefined;
    failOnHttpError?: boolean | undefined;
}>;
export type ChainBoardData = z.infer<typeof ChainBoardData>;
/** Local-only pan/zoom of a board. */
export declare const ChainViewport: z.ZodObject<{
    x: z.ZodNumber;
    y: z.ZodNumber;
    zoom: z.ZodNumber;
}, "strip", z.ZodTypeAny, {
    x: number;
    y: number;
    zoom: number;
}, {
    x: number;
    y: number;
    zoom: number;
}>;
export type ChainViewport = z.infer<typeof ChainViewport>;
export declare const ChainName: z.ZodString;
/** One-level group name (no nesting). Groups are implicit: they exist while a live chain has the name. */
export declare const ChainFolder: z.ZodString;
/**
 * Wire payload of a `chain_board` upsert: `{ id, name, board, folder }`. Absent
 * fields keep the stored value (server `toData`); `folder: null` clears it.
 */
export declare const ChainBoardWire: z.ZodObject<{
    id: z.ZodOptional<z.ZodString>;
    name: z.ZodOptional<z.ZodString>;
    board: z.ZodOptional<z.ZodEffects<z.ZodObject<{
        stopOnFailure: z.ZodDefault<z.ZodBoolean>;
        failOnHttpError: z.ZodDefault<z.ZodBoolean>;
    } & {
        nodes: z.ZodArray<z.ZodObject<{
            id: z.ZodString;
            requestId: z.ZodString;
            x: z.ZodNumber;
            y: z.ZodNumber;
            extracts: z.ZodArray<z.ZodObject<{
                id: z.ZodString;
                /** Dot/bracket JSON path into the response body. */
                path: z.ZodString;
                /** Global variable the value is written to. */
                variable: z.ZodString;
            }, "strip", z.ZodTypeAny, {
                path: string;
                id: string;
                variable: string;
            }, {
                path: string;
                id: string;
                variable: string;
            }>, "many">;
            overrides: z.ZodOptional<z.ZodObject<{
                queryParams: z.ZodOptional<z.ZodArray<z.ZodObject<{
                    id: z.ZodString;
                    key: z.ZodString;
                    value: z.ZodString;
                    enabled: z.ZodOptional<z.ZodBoolean>;
                    description: z.ZodOptional<z.ZodString>;
                    kind: z.ZodOptional<z.ZodEnum<["text", "file"]>>;
                }, "strip", z.ZodTypeAny, {
                    value: string;
                    id: string;
                    key: string;
                    enabled?: boolean | undefined;
                    description?: string | undefined;
                    kind?: "text" | "file" | undefined;
                }, {
                    value: string;
                    id: string;
                    key: string;
                    enabled?: boolean | undefined;
                    description?: string | undefined;
                    kind?: "text" | "file" | undefined;
                }>, "many">>;
                headers: z.ZodOptional<z.ZodArray<z.ZodObject<{
                    id: z.ZodString;
                    key: z.ZodString;
                    value: z.ZodString;
                    enabled: z.ZodOptional<z.ZodBoolean>;
                    description: z.ZodOptional<z.ZodString>;
                    kind: z.ZodOptional<z.ZodEnum<["text", "file"]>>;
                }, "strip", z.ZodTypeAny, {
                    value: string;
                    id: string;
                    key: string;
                    enabled?: boolean | undefined;
                    description?: string | undefined;
                    kind?: "text" | "file" | undefined;
                }, {
                    value: string;
                    id: string;
                    key: string;
                    enabled?: boolean | undefined;
                    description?: string | undefined;
                    kind?: "text" | "file" | undefined;
                }>, "many">>;
                /** Same shape as a saved request's body. */
                body: z.ZodOptional<z.ZodObject<{
                    type: z.ZodString;
                }, "passthrough", z.ZodTypeAny, z.objectOutputType<{
                    type: z.ZodString;
                }, z.ZodTypeAny, "passthrough">, z.objectInputType<{
                    type: z.ZodString;
                }, z.ZodTypeAny, "passthrough">>>;
            }, "strip", z.ZodTypeAny, {
                headers?: {
                    value: string;
                    id: string;
                    key: string;
                    enabled?: boolean | undefined;
                    description?: string | undefined;
                    kind?: "text" | "file" | undefined;
                }[] | undefined;
                queryParams?: {
                    value: string;
                    id: string;
                    key: string;
                    enabled?: boolean | undefined;
                    description?: string | undefined;
                    kind?: "text" | "file" | undefined;
                }[] | undefined;
                body?: z.objectOutputType<{
                    type: z.ZodString;
                }, z.ZodTypeAny, "passthrough"> | undefined;
            }, {
                headers?: {
                    value: string;
                    id: string;
                    key: string;
                    enabled?: boolean | undefined;
                    description?: string | undefined;
                    kind?: "text" | "file" | undefined;
                }[] | undefined;
                queryParams?: {
                    value: string;
                    id: string;
                    key: string;
                    enabled?: boolean | undefined;
                    description?: string | undefined;
                    kind?: "text" | "file" | undefined;
                }[] | undefined;
                body?: z.objectInputType<{
                    type: z.ZodString;
                }, z.ZodTypeAny, "passthrough"> | undefined;
            }>>;
        }, "strip", z.ZodTypeAny, {
            id: string;
            requestId: string;
            x: number;
            y: number;
            extracts: {
                path: string;
                id: string;
                variable: string;
            }[];
            overrides?: {
                headers?: {
                    value: string;
                    id: string;
                    key: string;
                    enabled?: boolean | undefined;
                    description?: string | undefined;
                    kind?: "text" | "file" | undefined;
                }[] | undefined;
                queryParams?: {
                    value: string;
                    id: string;
                    key: string;
                    enabled?: boolean | undefined;
                    description?: string | undefined;
                    kind?: "text" | "file" | undefined;
                }[] | undefined;
                body?: z.objectOutputType<{
                    type: z.ZodString;
                }, z.ZodTypeAny, "passthrough"> | undefined;
            } | undefined;
        }, {
            id: string;
            requestId: string;
            x: number;
            y: number;
            extracts: {
                path: string;
                id: string;
                variable: string;
            }[];
            overrides?: {
                headers?: {
                    value: string;
                    id: string;
                    key: string;
                    enabled?: boolean | undefined;
                    description?: string | undefined;
                    kind?: "text" | "file" | undefined;
                }[] | undefined;
                queryParams?: {
                    value: string;
                    id: string;
                    key: string;
                    enabled?: boolean | undefined;
                    description?: string | undefined;
                    kind?: "text" | "file" | undefined;
                }[] | undefined;
                body?: z.objectInputType<{
                    type: z.ZodString;
                }, z.ZodTypeAny, "passthrough"> | undefined;
            } | undefined;
        }>, "many">;
        edges: z.ZodArray<z.ZodObject<{
            id: z.ZodString;
            source: z.ZodString;
            target: z.ZodString;
        }, "strip", z.ZodTypeAny, {
            id: string;
            source: string;
            target: string;
        }, {
            id: string;
            source: string;
            target: string;
        }>, "many">;
    }, "strip", z.ZodTypeAny, {
        nodes: {
            id: string;
            requestId: string;
            x: number;
            y: number;
            extracts: {
                path: string;
                id: string;
                variable: string;
            }[];
            overrides?: {
                headers?: {
                    value: string;
                    id: string;
                    key: string;
                    enabled?: boolean | undefined;
                    description?: string | undefined;
                    kind?: "text" | "file" | undefined;
                }[] | undefined;
                queryParams?: {
                    value: string;
                    id: string;
                    key: string;
                    enabled?: boolean | undefined;
                    description?: string | undefined;
                    kind?: "text" | "file" | undefined;
                }[] | undefined;
                body?: z.objectOutputType<{
                    type: z.ZodString;
                }, z.ZodTypeAny, "passthrough"> | undefined;
            } | undefined;
        }[];
        edges: {
            id: string;
            source: string;
            target: string;
        }[];
        stopOnFailure: boolean;
        failOnHttpError: boolean;
    }, {
        nodes: {
            id: string;
            requestId: string;
            x: number;
            y: number;
            extracts: {
                path: string;
                id: string;
                variable: string;
            }[];
            overrides?: {
                headers?: {
                    value: string;
                    id: string;
                    key: string;
                    enabled?: boolean | undefined;
                    description?: string | undefined;
                    kind?: "text" | "file" | undefined;
                }[] | undefined;
                queryParams?: {
                    value: string;
                    id: string;
                    key: string;
                    enabled?: boolean | undefined;
                    description?: string | undefined;
                    kind?: "text" | "file" | undefined;
                }[] | undefined;
                body?: z.objectInputType<{
                    type: z.ZodString;
                }, z.ZodTypeAny, "passthrough"> | undefined;
            } | undefined;
        }[];
        edges: {
            id: string;
            source: string;
            target: string;
        }[];
        stopOnFailure?: boolean | undefined;
        failOnHttpError?: boolean | undefined;
    }>, {
        nodes: {
            id: string;
            requestId: string;
            x: number;
            y: number;
            extracts: {
                path: string;
                id: string;
                variable: string;
            }[];
            overrides?: {
                headers?: {
                    value: string;
                    id: string;
                    key: string;
                    enabled?: boolean | undefined;
                    description?: string | undefined;
                    kind?: "text" | "file" | undefined;
                }[] | undefined;
                queryParams?: {
                    value: string;
                    id: string;
                    key: string;
                    enabled?: boolean | undefined;
                    description?: string | undefined;
                    kind?: "text" | "file" | undefined;
                }[] | undefined;
                body?: z.objectOutputType<{
                    type: z.ZodString;
                }, z.ZodTypeAny, "passthrough"> | undefined;
            } | undefined;
        }[];
        edges: {
            id: string;
            source: string;
            target: string;
        }[];
        stopOnFailure: boolean;
        failOnHttpError: boolean;
    }, {
        nodes: {
            id: string;
            requestId: string;
            x: number;
            y: number;
            extracts: {
                path: string;
                id: string;
                variable: string;
            }[];
            overrides?: {
                headers?: {
                    value: string;
                    id: string;
                    key: string;
                    enabled?: boolean | undefined;
                    description?: string | undefined;
                    kind?: "text" | "file" | undefined;
                }[] | undefined;
                queryParams?: {
                    value: string;
                    id: string;
                    key: string;
                    enabled?: boolean | undefined;
                    description?: string | undefined;
                    kind?: "text" | "file" | undefined;
                }[] | undefined;
                body?: z.objectInputType<{
                    type: z.ZodString;
                }, z.ZodTypeAny, "passthrough"> | undefined;
            } | undefined;
        }[];
        edges: {
            id: string;
            source: string;
            target: string;
        }[];
        stopOnFailure?: boolean | undefined;
        failOnHttpError?: boolean | undefined;
    }>>;
    folder: z.ZodOptional<z.ZodNullable<z.ZodString>>;
}, "strip", z.ZodTypeAny, {
    name?: string | undefined;
    id?: string | undefined;
    board?: {
        nodes: {
            id: string;
            requestId: string;
            x: number;
            y: number;
            extracts: {
                path: string;
                id: string;
                variable: string;
            }[];
            overrides?: {
                headers?: {
                    value: string;
                    id: string;
                    key: string;
                    enabled?: boolean | undefined;
                    description?: string | undefined;
                    kind?: "text" | "file" | undefined;
                }[] | undefined;
                queryParams?: {
                    value: string;
                    id: string;
                    key: string;
                    enabled?: boolean | undefined;
                    description?: string | undefined;
                    kind?: "text" | "file" | undefined;
                }[] | undefined;
                body?: z.objectOutputType<{
                    type: z.ZodString;
                }, z.ZodTypeAny, "passthrough"> | undefined;
            } | undefined;
        }[];
        edges: {
            id: string;
            source: string;
            target: string;
        }[];
        stopOnFailure: boolean;
        failOnHttpError: boolean;
    } | undefined;
    folder?: string | null | undefined;
}, {
    name?: string | undefined;
    id?: string | undefined;
    board?: {
        nodes: {
            id: string;
            requestId: string;
            x: number;
            y: number;
            extracts: {
                path: string;
                id: string;
                variable: string;
            }[];
            overrides?: {
                headers?: {
                    value: string;
                    id: string;
                    key: string;
                    enabled?: boolean | undefined;
                    description?: string | undefined;
                    kind?: "text" | "file" | undefined;
                }[] | undefined;
                queryParams?: {
                    value: string;
                    id: string;
                    key: string;
                    enabled?: boolean | undefined;
                    description?: string | undefined;
                    kind?: "text" | "file" | undefined;
                }[] | undefined;
                body?: z.objectInputType<{
                    type: z.ZodString;
                }, z.ZodTypeAny, "passthrough"> | undefined;
            } | undefined;
        }[];
        edges: {
            id: string;
            source: string;
            target: string;
        }[];
        stopOnFailure?: boolean | undefined;
        failOnHttpError?: boolean | undefined;
    } | undefined;
    folder?: string | null | undefined;
}>;
export type ChainBoardWire = z.infer<typeof ChainBoardWire>;
/** What `chain:list` returns per board (summaries only, never the graph). */
export declare const ChainSummarySchema: z.ZodObject<{
    id: z.ZodString;
    workspaceId: z.ZodString;
    name: z.ZodString;
    updatedAt: z.ZodNumber;
    nodeCount: z.ZodNumber;
    edgeCount: z.ZodNumber;
    /** Group name; null or absent = ungrouped. */
    folder: z.ZodOptional<z.ZodNullable<z.ZodString>>;
    /** Kept on this device only (over the caps, or refused by the server's 200 cap); not synced. */
    localOnly: z.ZodOptional<z.ZodBoolean>;
}, "strip", z.ZodTypeAny, {
    name: string;
    id: string;
    workspaceId: string;
    updatedAt: number;
    nodeCount: number;
    edgeCount: number;
    folder?: string | null | undefined;
    localOnly?: boolean | undefined;
}, {
    name: string;
    id: string;
    workspaceId: string;
    updatedAt: number;
    nodeCount: number;
    edgeCount: number;
    folder?: string | null | undefined;
    localOnly?: boolean | undefined;
}>;
export type ChainSummary = z.infer<typeof ChainSummarySchema>;
/**
 * One chain of the pre-F3-02 renderer store (localStorage
 * `volt:chain-boards`), as handed to `chain:importLegacy`. Validated per
 * chain in main; an invalid chain is skipped, never half-written.
 */
export declare const LegacyChainSchema: z.ZodObject<{
    id: z.ZodString;
    workspaceId: z.ZodString;
    /** Repaired in main (a number becomes text, anything else a default name). */
    name: z.ZodUnknown;
    createdAt: z.ZodOptional<z.ZodNumber>;
    updatedAt: z.ZodOptional<z.ZodNumber>;
    board: z.ZodUnknown;
}, "strip", z.ZodTypeAny, {
    id: string;
    workspaceId: string;
    name?: unknown;
    updatedAt?: number | undefined;
    createdAt?: number | undefined;
    board?: unknown;
}, {
    id: string;
    workspaceId: string;
    name?: unknown;
    updatedAt?: number | undefined;
    createdAt?: number | undefined;
    board?: unknown;
}>;
export type LegacyChain = z.infer<typeof LegacyChainSchema>;
