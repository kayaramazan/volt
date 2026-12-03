"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const vitest_1 = require("vitest");
const scrub_variables_1 = require("./scrub-variables");
(0, vitest_1.describe)('scrubVariables', () => {
    (0, vitest_1.it)('blanks secret values and keeps non-secret values', () => {
        const out = (0, scrub_variables_1.scrubVariables)([
            { key: 'token', value: 's3cr3t', secret: true, enabled: true },
            { key: 'host', value: 'example.com' },
            { key: 'flag', value: 'x', secret: false },
        ]);
        (0, vitest_1.expect)(out).toEqual([
            { key: 'token', value: '', secret: true, enabled: true },
            { key: 'host', value: 'example.com' },
            { key: 'flag', value: 'x', secret: false },
        ]);
    });
    (0, vitest_1.it)('drops localValue from every element', () => {
        const out = (0, scrub_variables_1.scrubVariables)([
            { key: 'a', value: 'shared', localValue: 'mine' },
            { key: 'b', value: 'p', secret: true, localValue: 'mine-too' },
        ]);
        (0, vitest_1.expect)(out).toEqual([
            { key: 'a', value: 'shared' },
            { key: 'b', value: '', secret: true },
        ]);
    });
    (0, vitest_1.it)('returns the same array when nothing needs scrubbing', () => {
        const input = [{ key: 'a', value: '1' }, { key: 's', value: '', secret: true }];
        (0, vitest_1.expect)((0, scrub_variables_1.scrubVariables)(input)).toBe(input);
    });
    (0, vitest_1.it)('does not mutate the input', () => {
        const input = [{ key: 's', value: 'plain', secret: true }];
        (0, scrub_variables_1.scrubVariables)(input);
        (0, vitest_1.expect)(input[0].value).toBe('plain');
    });
    (0, vitest_1.it)('passes through non-arrays and non-object elements', () => {
        (0, vitest_1.expect)((0, scrub_variables_1.scrubVariables)(undefined)).toBeUndefined();
        (0, vitest_1.expect)((0, scrub_variables_1.scrubVariables)(null)).toBeNull();
        (0, vitest_1.expect)((0, scrub_variables_1.scrubVariables)({ a: 1 })).toEqual({ a: 1 });
        (0, vitest_1.expect)((0, scrub_variables_1.scrubVariables)(['x', 1, null])).toEqual(['x', 1, null]);
    });
    (0, vitest_1.it)('treats any truthy secret flag as secret (misbehaving clients)', () => {
        const out = (0, scrub_variables_1.scrubVariables)([
            { key: 's', value: 'v', secret: 'true' },
            { key: 'n', value: 'v', secret: 1 },
            { key: 'f', value: 'v', secret: 'false' },
            { key: 'z', value: 'v', secret: 0 },
        ]);
        (0, vitest_1.expect)(out.map((v) => v.value)).toEqual(['', '', 'v', 'v']);
    });
});
//# sourceMappingURL=scrub-variables.test.js.map