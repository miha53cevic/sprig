// The app's build, as Electron Forge hooks: `bun run app` runs it from the checkout, `bun run
// app:dist` packs it into release/Sprig-darwin-arm64 (no installer, unsigned: builds for your own
// machines). Forge runs under Bun (--bun), since the hooks bundle with Bun.build.

import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FuseV1Options, FuseVersion } from '@electron/fuses';
import { FusesPlugin } from '@electron-forge/plugin-fuses';
import type { ForgeConfig } from '@electron-forge/shared-types';
import { bundlePage } from './scripts/bundle.ts';

const root = dirname(fileURLToPath(import.meta.url));
const dist = join(root, 'dist');
const src = join(root, 'src');
/** What goes into the app: package.json and dist's files, no node_modules. */
const APP_FILES = /^(|\/package\.json|\/dist|\/dist\/[^/]+\.(mjs|cjs|js|css|html))$/;

async function buildApp(): Promise<void> {
  rmSync(dist, { recursive: true, force: true });
  mkdirSync(dist, { recursive: true });
  const node = { target: 'node' as const, external: ['electron'], throw: true };
  await Bun.build({
    ...node,
    entrypoints: [join(src, 'main', 'index.ts')],
    format: 'esm',
    naming: 'main.mjs',
    outdir: dist,
  });
  // a sandboxed preload is CommonJS
  await Bun.build({
    ...node,
    entrypoints: [join(src, 'main', 'preload.ts')],
    format: 'cjs',
    naming: 'preload.cjs',
    outdir: dist,
  });
  const { script, css } = await bundlePage(join(src, 'app', 'main.tsx'));
  writeFileSync(join(dist, 'app.js'), script);
  writeFileSync(join(dist, 'app.css'), css);
  cpSync(join(src, 'app', 'app.html'), join(dist, 'app.html'));
}

const config: ForgeConfig = {
  outDir: 'release',
  packagerConfig: {
    name: 'Sprig',
    appBundleId: 'dev.sprig.app',
    appCategoryType: 'public.app-category.developer-tools',
    icon: 'src/icons/icon',
    asar: true,
    prune: false,
    ignore: (path) => !APP_FILES.test(path),
  },
  makers: [],
  hooks: { generateAssets: buildApp },
  plugins: [
    new FusesPlugin({
      version: FuseVersion.V1,
      [FuseV1Options.RunAsNode]: false,
      [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
      [FuseV1Options.EnableNodeCliInspectArguments]: false,
      [FuseV1Options.OnlyLoadAppFromAsar]: true,
      [FuseV1Options.EnableCookieEncryption]: false,
    }),
  ],
};

export default config;
