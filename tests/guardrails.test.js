import { describe, it, expect } from 'vitest';
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const file = join(root, 'tt-flex-balance.user.js');
const code = readFileSync(file, 'utf8');

describe('guardrails', () => {
  it('script parses (node --check)', () => {
    expect(() => execSync(`node --check ${JSON.stringify(file)}`)).not.toThrow();
  });

  it('contains no hardcoded user identity', () => {
    expect(/\buserId\s*[:=]\s*['"]?\d{3,}/.test(code)).toBe(false);
    expect(/['"]545['"]/.test(code)).toBe(false);
  });

  it('keeps the token in memory only (never written to localStorage)', () => {
    const setCalls = code.match(/localStorage\.setItem\([^;]*/g) || [];
    expect(setCalls.some((c) => /token/i.test(c))).toBe(false);
  });

  it('test-only export is guarded by process.env.VITEST', () => {
    expect(code.includes('process.env.VITEST')).toBe(true);
  });

  it('README documents install and ScriptCat', () => {
    const readme = readFileSync(join(root, 'README.md'), 'utf8');
    expect(readme).toContain('ScriptCat');
    expect(readme).toContain('tt-flex-balance.user.js');
    expect(readme.includes('—')).toBe(false); // no em-dashes per project convention
  });

  it('version in the userscript header matches package.json', () => {
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
    const m = code.match(/@version\s+([\d.]+)/);
    expect(m[1]).toBe(pkg.version);
  });
});
