"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.Validate422 = void 0;
const app_error_1 = require("../common/app.error");
/** Invalid collaboration input answers 422 (F5.md caps), unlike the 400 of older routes. */
class Validate422 {
    schema;
    constructor(schema) {
        this.schema = schema;
    }
    transform(value) {
        const r = this.schema.safeParse(value);
        if (!r.success)
            throw new app_error_1.AppError('VALIDATION_ERROR', 422, undefined, { details: r.error.issues });
        return r.data;
    }
}
exports.Validate422 = Validate422;
//# sourceMappingURL=validate422.pipe.js.map