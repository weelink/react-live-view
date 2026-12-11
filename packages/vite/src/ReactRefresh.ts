import { createRequire } from 'node:module';
import type { OxcOptions, ResolvedConfig } from 'vite';
import { createFilter, transformWithOxc } from 'vite';

interface ReactRefreshRuntime {
  readonly injectIntoGlobalHook: (globalObject: typeof globalThis) => void;
  readonly register: (type: unknown, id: string) => void;
  readonly createSignatureFunctionForTransform: () => unknown;
  readonly performReactRefresh: () => unknown;
}

const require = createRequire(import.meta.url);
const refreshRuntime = require('react-refresh/runtime') as ReactRefreshRuntime;

let initialized = false;

/**
 * Installs the React Refresh DevTools hook before React renderers are created.
 *
 * @internal
 */
export const initializeReactRefresh = (): void => {
  if (initialized) {
    return;
  }

  refreshRuntime.injectIntoGlobalHook(globalThis);
  initialized = true;
};

/**
 * Applies pending React Refresh updates to registered renderers.
 *
 * @returns Whether React Refresh found and applied an update.
 * @internal
 */
export const performReactRefresh = (): boolean => {
  const result = refreshRuntime.performReactRefresh();

  return result !== null && result !== undefined;
};

/**
 * Transforms an SSR JSX module with React Refresh instrumentation.
 *
 * The generated registration helpers are appended as function declarations.
 * Their hoisting makes them available to the generated instrumentation without
 * shifting the source-map positions of the original transformed module.
 *
 * @param code The original module source.
 * @param id The Vite module identifier.
 * @param config The resolved Vite configuration.
 * @returns The transformed module, or `null` when the module is excluded.
 * @internal
 */
export const transformReactRefreshModule = async (
  code: string,
  id: string,
  config: ResolvedConfig
): Promise<{
  readonly code: string;
  readonly map: Awaited<ReturnType<typeof transformWithOxc>>['map'];
  readonly moduleType: 'js';
} | null> => {
  const cleanId = id.split('?')[0] ?? id;
  const normalizedId = cleanId.replaceAll('\\', '/');

  if (!/\.[jt]sx$/.test(cleanId) || normalizedId.includes('/node_modules/')) {
    return null;
  }

  const oxc = config.oxc;

  if (oxc === false) {
    throw new Error('React Live View Fast Refresh requires Vite Oxc transforms to be enabled.');
  }

  const transformFilter = createFilter(oxc.include ?? /\.(m?ts|[jt]sx)$/, oxc.exclude ?? /\.js$/);

  if (!transformFilter(id) && !transformFilter(cleanId)) {
    return null;
  }

  const refreshFilter =
    oxc.jsxRefreshInclude !== undefined || oxc.jsxRefreshExclude !== undefined
      ? createFilter(oxc.jsxRefreshInclude, oxc.jsxRefreshExclude)
      : undefined;

  if (refreshFilter !== undefined && !refreshFilter(id)) {
    return null;
  }

  const {
    include: _include,
    exclude: _exclude,
    jsxInject: _jsxInject,
    jsxRefreshInclude: _jsxRefreshInclude,
    jsxRefreshExclude: _jsxRefreshExclude,
    ...transformOptions
  } = oxc as OxcOptions;

  const jsxOptions =
    typeof transformOptions.jsx === 'object' && transformOptions.jsx !== null ? transformOptions.jsx : {};

  const result = await transformWithOxc(
    code,
    id,
    {
      ...transformOptions,
      jsx: {
        ...jsxOptions,
        refresh: true,
      },
    },
    undefined,
    config
  );

  const registrationPrefix = JSON.stringify(`${normalizedId} `);

  return {
    code: [
      result.code,
      '',
      `import RefreshRuntime from 'react-refresh/runtime';`,
      `function $RefreshReg$(type, id) { RefreshRuntime.register(type, ${registrationPrefix} + id); }`,
      'function $RefreshSig$() { return RefreshRuntime.createSignatureFunctionForTransform(); }',
    ].join('\n'),
    map: result.map,
    moduleType: 'js',
  };
};
