// The app draws the logo from src/shared/logo.ts: the icon files must still be that drawing.

import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LOGO } from '../src/shared/logo.ts';

for (const file of ['src/icons/icon.svg', 'docs/logo.svg']) {
  test(`${file} is the logo the app draws`, () => {
    const svg = readFileSync(join(import.meta.dirname, '..', file), 'utf8');
    for (const part of Object.values(LOGO)) expect(svg).toContain(part);
  });
}
