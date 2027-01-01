// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// Records every module URL the process resolves, so a test can assert which modules a command
// loaded instead of timing it. Imported with `node --import`; the log path comes from RUU_LAZY_LOG.
import { register } from 'node:module';

register('./_backend_lazy_hooks.mjs', import.meta.url);
