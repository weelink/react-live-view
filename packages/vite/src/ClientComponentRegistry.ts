import type { ClientComponentExport } from './ClientComponentTransform.js';

/**
 * Generates a browser-side registry for discovered client components.
 *
 * Each module is referenced through a statically analyzable dynamic import,
 * allowing Vite to include it in a browser build.
 *
 * @param components Discovered client component exports.
 * @returns The source code of the virtual registry module.
 */
export const createClientComponentRegistrySource = (components: Iterable<ClientComponentExport>): string => {
  const modules = new Set<string>();

  for (const component of components) {
    modules.add(component.moduleId);
  }

  const moduleLoaders = [...modules]
    .sort()
    .map((moduleId) => `${JSON.stringify(moduleId)}: () => import(${JSON.stringify(`/${moduleId}`)})`);

  return [
    'const modules = {',
    ...moduleLoaders.map((loader) => `  ${loader},`),
    '};',
    '',
    'const isComponentType = (value) => {',
    "  if (typeof value === 'function') return true;",
    "  return typeof value === 'object' && value !== null && '$$typeof' in value && typeof value.$$typeof === 'symbol';",
    '};',
    '',
    'export const resolveClientComponent = async (componentId) => {',
    "  const prefix = 'rlv-client:';",
    '  if (!componentId.startsWith(prefix)) {',
    "    throw new Error('Invalid client component identifier: ' + componentId);",
    '  }',
    '',
    '  const identifier = componentId.slice(prefix.length);',
    "  const separator = identifier.lastIndexOf('#');",
    '  if (separator <= 0 || separator === identifier.length - 1) {',
    "    throw new Error('Invalid client component identifier: ' + componentId);",
    '  }',
    '',
    '  const moduleId = identifier.slice(0, separator);',
    '  const exportName = identifier.slice(separator + 1);',
    '  const loadModule = modules[moduleId];',
    '  if (loadModule === undefined) {',
    "    throw new Error('Unknown client component module: ' + moduleId);",
    '  }',
    '',
    '  const loadedModule = await loadModule();',
    '  const component = loadedModule[exportName];',
    '  if (!isComponentType(component)) {',
    "    throw new Error('Export ' + exportName + ' in ' + moduleId + ' is not a React component.');",
    '  }',
    '',
    '  return component;',
    '};',
  ].join('\n');
};
