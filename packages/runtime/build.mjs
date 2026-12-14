import { execFileSync } from 'node:child_process';
import { rm } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { build } from 'esbuild';

const packageRoot = dirname(fileURLToPath(import.meta.url));
const distDirectory = resolve(packageRoot, 'dist');
const typescriptCli = resolve(packageRoot, 'node_modules/typescript/bin/tsc');

// Start with a clean output directory.
await rm(distDirectory, {
  recursive: true,
  force: true,
});

// Generate TypeScript declarations.
execFileSync(process.execPath, [typescriptCli, '-p', 'tsconfig.json', '--emitDeclarationOnly'], {
  cwd: packageRoot,
  stdio: 'inherit',
});

// Bundle the runtime entrypoints as ESM.
// React and React DOM remain external peer dependencies.
// react-reconciler is bundled into the runtime.

const commonOptions = {
  absWorkingDir: packageRoot,
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'es2022',
  sourcemap: true,
  external: ['react', 'react-dom', 'effect'],
  logLevel: 'info',
};

// Server runtime: supports CommonJS dependencies through Node's ESM interop.
await build({
  ...commonOptions,
  entryPoints: ['src/index.ts', 'src/internal/ClientComponentReference.ts'],
  outbase: 'src',
  outdir: 'dist',
  banner: {
    js: ['import { createRequire } from "node:module";', 'const require = createRequire(import.meta.url);'].join('\n'),
  },
});

// Browser client: no Node.js interop.
await build({
  ...commonOptions,
  entryPoints: ['src/client/index.ts'],
  outbase: 'src',
  outdir: 'dist',
});
