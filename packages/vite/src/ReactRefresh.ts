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

let refreshRuntime: ReactRefreshRuntime | undefined;

const getRefreshRuntime = (): ReactRefreshRuntime => {
  refreshRuntime ??= require('react-refresh/runtime') as ReactRefreshRuntime;
  return refreshRuntime;
};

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

  getRefreshRuntime().injectIntoGlobalHook(globalThis);
  initialized = true;
};

/**
 * Applies pending React Refresh updates to registered renderers.
 *
 * @returns Whether React Refresh found and applied an update.
 * @internal
 */
export const performReactRefresh = (): boolean => {
  const result = getRefreshRuntime().performReactRefresh();

  return result !== null && result !== undefined;
};
4;

type RefreshModuleMode = 'ssr' | 'client';

type RefreshTransformResult = {
  readonly code: string;
  readonly map: Awaited<ReturnType<typeof transformWithOxc>>['map'];
  readonly moduleType: 'js';
};

/**
 * Transforms a JSX module with React Refresh instrumentation.
 *
 * Client modules additionally register their exports as an HMR boundary and
 * validate subsequent updates before scheduling a React Refresh.
 *
 * @param code The original module source.
 * @param id The Vite module identifier.
 * @param config The resolved Vite configuration.
 * @param mode Whether the module executes in the SSR or browser environment.
 * @returns The transformed module, or `null` when the module is excluded.
 * @internal
 */
const transformRefreshModule = async (
  code: string,
  id: string,
  config: ResolvedConfig,
  mode: RefreshModuleMode
): Promise<RefreshTransformResult | null> => {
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

  const registrationHelpers = [
    `import RefreshRuntime from 'react-refresh/runtime';`,
    'function $RefreshReg$(type, id) {',
    `  RefreshRuntime.register(type, ${registrationPrefix} + id);`,
    '}',
    'function $RefreshSig$() { return RefreshRuntime.createSignatureFunctionForTransform(); }',
  ];

  if (mode === 'ssr') {
    console.log('[rlv:refresh-transform]', mode, id);

    return {
      code: [result.code, '', ...registrationHelpers].join('\n'),
      map: result.map,
      moduleType: 'js',
    };
  }

  const moduleId = JSON.stringify(normalizedId);

  const hmrBoundary = [
    `import * as __rlvCurrentExports from ${JSON.stringify(id)};`,
    '',
    'const __rlvIsLikelyComponentType = (type) => {',
    '  if (typeof type === "function") {',
    '    if (type.prototype?.isReactComponent) return true;',
    '    const name = type.displayName || type.name;',
    '    return typeof name === "string" && /^[A-Z]/.test(name);',
    '  }',
    '  return typeof type === "object" && type !== null && typeof type.$$typeof === "symbol";',
    '};',
    '',
    'const __rlvRegisterExports = (exports) => {',
    '  for (const key of Object.keys(exports)) {',
    '    if (key === "__esModule") continue;',
    '    const value = exports[key];',
    '    if (__rlvIsLikelyComponentType(value)) {',
    `      RefreshRuntime.register(value, ${moduleId} + " export " + key);`,
    '    }',
    '  }',
    '};',
    '',
    'const __rlvValidateBoundary = (previousExports, nextExports) => {',
    '  for (const key of Object.keys(previousExports)) {',
    '    if (key !== "__esModule" && !(key in nextExports)) return "Could not Fast Refresh (export removed)";',
    '  }',
    '  for (const key of Object.keys(nextExports)) {',
    '    if (key !== "__esModule" && !(key in previousExports)) return "Could not Fast Refresh (new export)";',
    '  }',
    '  let hasExports = false;',
    '  for (const key of Object.keys(nextExports)) {',
    '    if (key === "__esModule") continue;',
    '    hasExports = true;',
    '    const value = nextExports[key];',
    '    if (!__rlvIsLikelyComponentType(value) && previousExports[key] !== value) {',
    // biome-ignore lint/suspicious/noTemplateCurlyInString: This is a false positive
    '      return `Could not Fast Refresh ("${key}" export is incompatible)`;',
    '    }',
    '  }',
    '  return hasExports ? undefined : "Could not Fast Refresh (module has no exports)";',
    '};',
    '',

    'if (import.meta.hot) {',
    '  const __rlvPreviousExports = Object.assign({}, __rlvCurrentExports);',
    '  __rlvRegisterExports(__rlvPreviousExports);',
    '  import.meta.hot.accept((nextExports) => {',
    '    if (!nextExports) return;',
    '    const invalidateMessage = __rlvValidateBoundary(__rlvPreviousExports, nextExports);',
    '    if (invalidateMessage) {',
    '      import.meta.hot.invalidate(invalidateMessage);',
    '      return;',
    '    }',
    '    queueMicrotask(() => {',
    '      console.log("[rlv:refresh-perform]", RefreshRuntime.performReactRefresh());',
    '    });',
    '  });',
    '}',
  ];

  console.log('[rlv:refresh-transform]', mode, id);

  return {
    code: [result.code, '', ...registrationHelpers, '', ...hmrBoundary].join('\n'),
    map: result.map,
    moduleType: 'js',
  };
};

/**
 * Transforms an SSR JSX module with React Refresh instrumentation.
 *
 * @param code The original module source.
 * @param id The Vite module identifier.
 * @param config The resolved Vite configuration.
 * @returns The transformed module, or `null` when the module is excluded.
 * @internal
 */
export const transformReactRefreshModule = (
  code: string,
  id: string,
  config: ResolvedConfig
): Promise<RefreshTransformResult | null> => transformRefreshModule(code, id, config, 'ssr');

/**
 * Transforms a browser JSX module with React Refresh instrumentation and HMR
 * boundary validation.
 *
 * @param code The original module source.
 * @param id The Vite module identifier.
 * @param config The resolved Vite configuration.
 * @returns The transformed module, or `null` when the module is excluded.
 * @internal
 */
export const transformClientReactRefreshModule = (
  code: string,
  id: string,
  config: ResolvedConfig
): Promise<RefreshTransformResult | null> => transformRefreshModule(code, id, config, 'client');
