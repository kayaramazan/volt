"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.sourceKeyOf = exports.forkIdOf = void 0;
exports.uuidV5 = uuidV5;
const node_crypto_1 = require("node:crypto");
/** RFC 4122 UUIDv5 of `name` in the namespace `namespace` (a UUID string). */
function uuidV5(name, namespace) {
    const ns = Buffer.from(namespace.replace(/-/g, ''), 'hex');
    const h = (0, node_crypto_1.createHash)('sha1').update(ns).update(name, 'utf8').digest();
    h[6] = (h[6] & 0x0f) | 0x50;
    h[8] = (h[8] & 0x3f) | 0x80;
    const x = h.subarray(0, 16).toString('hex');
    return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20, 32)}`;
}
/** Id of the fork-side copy of a source row (F6-03: UUIDv5(forkId, sourceId)). */
const forkIdOf = (forkId, sourceRowId) => uuidV5(sourceRowId, forkId);
exports.forkIdOf = forkIdOf;
/** Pair key of a row that exists only on the fork side (derived, so a retry gives the same id). */
const sourceKeyOf = (forkId, forkRowId) => uuidV5(`rev:${forkRowId}`, forkId);
exports.sourceKeyOf = sourceKeyOf;
//# sourceMappingURL=fork-ids.js.map