import { cp, mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createBuilder } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import reactLiveView from '../src/index.js';

const sourceFixtureRoot = fileURLToPath(new URL('./fixtures/basic/', import.meta.url));
const testRoot = fileURLToPath(new URL('./', import.meta.url));

let fixtureRoot: string;
let outputRoot: string;

const readFilesRecursively = async (directory: string): Promise<readonly string[]> => {
  const entries = await readdir(directory, { withFileTypes: true });

  const files = await Promise.all(
    entries.map(async (entry) => {
      const path = resolve(directory, entry.name);

      return entry.isDirectory() ? readFilesRecursively(path) : [path];
    })
  );

  return files.flat();
};

describe('React Live View production build', () => {
  beforeAll(async () => {
    fixtureRoot = await mkdtemp(join(testRoot, '.tmp-production-build-'));
    await cp(sourceFixtureRoot, fixtureRoot, { recursive: true });

    outputRoot = resolve(fixtureRoot, 'dist');
    await rm(outputRoot, { recursive: true, force: true });
  });

  afterAll(async () => {
    if (fixtureRoot !== undefined) {
      await rm(fixtureRoot, { recursive: true, force: true });
    }
  });

  it('builds the server and browser bundles with the discovered client components', async () => {
    const builder = await createBuilder({
      configFile: false,
      root: fixtureRoot,
      logLevel: 'silent',
      ssr: { external: ['@react-live-view/runtime'] },
      plugins: [
        reactLiveView({
          entry: './AppWithClientComponents.tsx',
        }),
      ],
    });

    await builder.buildApp();

    const serverFiles = await readFilesRecursively(resolve(outputRoot, 'server'));
    const clientFiles = await readFilesRecursively(resolve(outputRoot, 'client'));

    const serverJavaScript = await Promise.all(
      serverFiles.filter((file) => file.endsWith('.js')).map((file) => readFile(file, 'utf8'))
    );

    const clientJavaScript = await Promise.all(
      clientFiles.filter((file) => file.endsWith('.js')).map((file) => readFile(file, 'utf8'))
    );

    expect(serverJavaScript.length).toBeGreaterThan(0);
    expect(clientJavaScript.length).toBeGreaterThan(0);

    const serverBundle = serverJavaScript.join('\n');
    const clientBundle = clientJavaScript.join('\n');

    expect(serverBundle).toContain('rlv-client:ClientComponents.tsx#default');
    expect(serverBundle).toContain('rlv-client:ClientComponents.tsx#ClientBadge');

    expect(clientBundle).toContain('loaded-in-browser');
    expect(clientBundle).toContain('ClientBadge');

    const manifest = JSON.parse(await readFile(resolve(outputRoot, 'client/.vite/manifest.json'), 'utf8')) as Record<
      string,
      { readonly file: string; readonly isEntry?: boolean; readonly isDynamicEntry?: boolean }
    >;

    expect(Object.values(manifest).some((entry) => entry.isEntry === true)).toBe(true);
    expect(Object.values(manifest).some((entry) => entry.isDynamicEntry === true)).toBe(true);
  });
});
