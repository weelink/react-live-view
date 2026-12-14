import { isAbsolute, relative, sep } from 'node:path';

interface AstNode {
  readonly type: string;
  readonly [key: string]: unknown;
}

/** Minimal AST shape required to inspect a client component module. */
export interface ClientComponentModuleAst {
  readonly body: readonly AstNode[];
}

/** Parser language selected from the module extension. */
export type ClientComponentModuleLanguage = 'js' | 'jsx' | 'ts' | 'tsx';

/** Metadata identifying one exported client component. */
export interface ClientComponentExport {
  /** Stable project-relative component identifier. */
  readonly componentId: string;

  /** Project-relative source module path. */
  readonly moduleId: string;

  /** Name of the component's module export. */
  readonly exportName: string;
}

type ClientComponentModuleParser = (code: string, language: ClientComponentModuleLanguage) => ClientComponentModuleAst;

interface ClientComponentTransformResult {
  readonly code: string;
  readonly map: null;
  readonly moduleType: 'js';
}

type ClientComponentExportCollector = (component: ClientComponentExport) => void;

const getNode = (value: unknown): AstNode | undefined =>
  typeof value === 'object' && value !== null && 'type' in value && typeof value.type === 'string'
    ? (value as AstNode)
    : undefined;

const getArray = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : []);

const getString = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined);

const getExportName = (value: unknown): string | undefined => {
  const node = getNode(value);

  if (node?.type === 'Identifier') {
    return getString(node.name);
  }

  if (node?.type === 'Literal') {
    return getString(node.value);
  }

  return undefined;
};

const collectBindingNames = (pattern: unknown): readonly string[] => {
  const node = getNode(pattern);

  if (node === undefined) {
    return [];
  }

  if (node.type === 'Identifier') {
    const name = getString(node.name);
    return name === undefined ? [] : [name];
  }

  if (node.type === 'RestElement') {
    return collectBindingNames(node.argument);
  }

  if (node.type === 'AssignmentPattern') {
    return collectBindingNames(node.left);
  }

  if (node.type === 'ArrayPattern') {
    return getArray(node.elements).flatMap(collectBindingNames);
  }

  if (node.type === 'ObjectPattern') {
    return getArray(node.properties).flatMap((property) => {
      const propertyNode = getNode(property);

      if (propertyNode?.type === 'RestElement') {
        return collectBindingNames(propertyNode.argument);
      }

      return collectBindingNames(propertyNode?.value);
    });
  }

  return [];
};

const isTypeOnlyDeclaration = (node: AstNode): boolean =>
  node.declare === true ||
  node.type === 'TSInterfaceDeclaration' ||
  node.type === 'TSTypeAliasDeclaration' ||
  node.type === 'TSDeclareFunction' ||
  node.type === 'TSImportEqualsDeclaration';

const collectDeclarationExports = (declaration: AstNode): readonly string[] => {
  if (isTypeOnlyDeclaration(declaration)) {
    return [];
  }

  if (declaration.type === 'VariableDeclaration') {
    return getArray(declaration.declarations).flatMap((item) => {
      const variable = getNode(item);
      return collectBindingNames(variable?.id);
    });
  }

  const name = getExportName(declaration.id);

  return name === undefined ? [] : [name];
};

const collectExportNames = (program: ClientComponentModuleAst): readonly string[] => {
  const names = new Set<string>();

  for (const statement of program.body) {
    if (statement.type === 'ExportDefaultDeclaration') {
      names.add('default');
      continue;
    }

    if (statement.type === 'ExportAllDeclaration') {
      throw new Error('React Live View client modules cannot use export *. Export client components explicitly.');
    }

    if (statement.type !== 'ExportNamedDeclaration' || statement.exportKind === 'type') {
      continue;
    }

    const declaration = getNode(statement.declaration);

    if (declaration !== undefined) {
      for (const name of collectDeclarationExports(declaration)) {
        names.add(name);
      }

      continue;
    }

    for (const specifier of getArray(statement.specifiers)) {
      const exportSpecifier = getNode(specifier);

      if (exportSpecifier === undefined || exportSpecifier.exportKind === 'type') {
        continue;
      }

      const name = getExportName(exportSpecifier.exported);

      if (name !== undefined) {
        names.add(name);
      }
    }
  }

  if (names.size === 0) {
    throw new Error('A React Live View client module must have at least one runtime export.');
  }

  return [...names];
};

const hasUseClientDirective = (program: ClientComponentModuleAst): boolean => {
  for (const statement of program.body) {
    if (statement.type !== 'ExpressionStatement') {
      return false;
    }

    const expression = getNode(statement.expression);

    if (expression?.type !== 'Literal' || typeof expression.value !== 'string') {
      return false;
    }

    if (expression.value === 'use client') {
      return true;
    }
  }

  return false;
};

const getLanguage = (id: string): ClientComponentModuleLanguage | undefined => {
  const extension = id.slice(id.lastIndexOf('.') + 1).toLowerCase();

  switch (extension) {
    case 'js':
    case 'mjs':
    case 'cjs':
      return 'js';
    case 'jsx':
      return 'jsx';
    case 'ts':
    case 'mts':
    case 'cts':
      return 'ts';
    case 'tsx':
      return 'tsx';
    default:
      return undefined;
  }
};

/**
 * Replaces a `"use client"` module with server-side component references.
 *
 * The original module is not evaluated in the SSR environment. Component
 * references use stable, project-relative identifiers that are independent
 * of the development server URL and can be resolved through a production
 * manifest.
 *
 * When provided, `collectExport` receives metadata for each runtime export.
 *
 * @param code Original module source.
 * @param id Vite module identifier.
 * @param root Absolute Vite project root.
 * @param parse Parses the source using the language selected for the module.
 * @param collectExport Receives metadata for each discovered client component.
 * @returns The proxy module, or `null` for ordinary modules.
 * @internal
 */
export const transformClientComponentModule = (
  code: string,
  id: string,
  root: string,
  parse: ClientComponentModuleParser,
  collectExport?: ClientComponentExportCollector
): ClientComponentTransformResult | null => {
  const cleanId = id.split('?')[0] ?? id;
  const language = getLanguage(cleanId);

  if (language === undefined || /\.d\.[cm]?ts$/i.test(cleanId) || !isAbsolute(cleanId)) {
    return null;
  }

  const relativePath = relative(root, cleanId);

  if (isAbsolute(relativePath) || relativePath === '..' || relativePath.startsWith(`..${sep}`)) {
    return null;
  }

  const program = parse(code, language);

  if (!hasUseClientDirective(program)) {
    return null;
  }

  const exportNames = collectExportNames(program);
  const moduleId = relativePath.split(sep).join('/');

  for (const exportName of exportNames) {
    collectExport?.({
      componentId: `rlv-client:${moduleId}#${exportName}`,
      moduleId,
      exportName,
    });
  }

  const declarations = exportNames.map((name, index) => {
    const localName = `__rlvClientComponent${index}`;
    const componentId = `rlv-client:${moduleId}#${name}`;

    return `const ${localName} = createClientComponentReference(${JSON.stringify(componentId)});`;
  });

  const exports = exportNames.map((name, index) => {
    const localName = `__rlvClientComponent${index}`;
    const exportedName = name === 'default' ? 'default' : JSON.stringify(name);

    return `${localName} as ${exportedName}`;
  });

  return {
    code: [
      `import { createClientComponentReference } from '@react-live-view/runtime/internal/ClientComponentReference';`,
      ...declarations,
      `export { ${exports.join(', ')} };`,
    ].join('\n'),
    map: null,
    moduleType: 'js',
  };
};
