// bun run app:smoke: runs the app through its scripted tour (src/main/smoke.ts) on a fixture
// repository (test/fixtures/smokeRepo.ts), with its own settings and data, and prints the report.
// The pictures land in dist/smoke. It opens the app's window on screen.

import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { api } from '@electron-forge/core';
import { makeSmokeRepo } from '../test/fixtures/smokeRepo.ts';

const root = resolve(import.meta.dirname, '..');
const fixture = makeSmokeRepo();
const home = mkdtempSync(join(tmpdir(), 'sprig-smoke-home-'));
const data = mkdtempSync(join(tmpdir(), 'sprig-smoke-data-'));
const shots = mkdtempSync(join(tmpdir(), 'sprig-smoke-'));
Object.assign(process.env, {
  SPRIG_SMOKE: fixture.repo,
  SPRIG_SMOKE_OUT: shots,
  SPRIG_HOME: home,
  SPRIG_APP_DATA: data,
});
delete process.env.ELECTRON_RUN_AS_NODE;

let ok = false;
try {
  const app = await api.start({ dir: root, interactive: false });
  await new Promise((done) => app.on('close', done));
  const reportFile = join(shots, 'report.json');
  if (!existsSync(reportFile)) throw new Error("the app left no report: it didn't start");
  const report = JSON.parse(readFileSync(reportFile, 'utf8'));
  console.log(JSON.stringify(report, null, 2));
  ok = report.ok;
} finally {
  const out = join(root, 'dist', 'smoke');
  rmSync(out, { recursive: true, force: true });
  cpSync(shots, out, { recursive: true });
  for (const dir of [home, data, shots]) rmSync(dir, { recursive: true, force: true });
  fixture.cleanup();
}
process.exit(ok ? 0 : 1);
