// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// Every refusal from the package manager is a PackageError: one code, a message written for
// the person who ran the command, and the notes that make it actionable (which requirement
// asked for what, which files were tried, what to run next).
export class PackageError extends Error {
  constructor(code, message, notes = []) {
    super(message);
    this.name = 'PackageError';
    this.code = code;
    this.notes = notes;
  }
}

export function renderPackageError(e) {
  return [`error[${e.code}]: ${e.message}`, ...(e.notes ?? []).map((n) => `  ${n}`)].join('\n');
}
