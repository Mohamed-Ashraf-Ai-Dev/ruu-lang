// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// The resolve hook behind tests/backend_lazy.test.js: append every resolved module URL to the log
// named by RUU_LAZY_LOG, then hand the result on unchanged.
import { appendFileSync } from 'node:fs';

export async function resolve(specifier, context, next) {
  const result = await next(specifier, context);
  const log = process.env.RUU_LAZY_LOG;
  if (log && result?.url) {
    try { appendFileSync(log, result.url + '\n'); } catch { /* the log is best effort */ }
  }
  return result;
}
