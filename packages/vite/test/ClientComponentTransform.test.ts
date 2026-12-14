import { resolve } from 'node:path';
import { parseSync } from 'vite';
import { describe, expect, it } from 'vitest';
import {
  type ClientComponentModuleAst,
  type ClientComponentModuleLanguage,
  transformClientComponentModule,
} from '../src/ClientComponentTransform.js';

const root = resolve('project');
const moduleId = resolve(root, 'src/Counter.tsx');

const transform = (code: string) =>
  transformClientComponentModule(
    code,
    moduleId,
    root,
    (source, lang: ClientComponentModuleLanguage) =>
      parseSync(moduleId, source, { lang }).program as unknown as ClientComponentModuleAst
  );

describe('ClientComponentTransform', () => {
  it('replaces a client module with stable references for its default and named exports', () => {
    const result = transform(`
      "use client";

      import './side-effect';

      export default function Counter() {
        return null;
      }

      export const Icon = () => null;
    `);

    expect(result).not.toBeNull();
    expect(result?.code).toContain('rlv-client:src/Counter.tsx#default');
    expect(result?.code).toContain('rlv-client:src/Counter.tsx#Icon');
    expect(result?.code).toContain('as default');
    expect(result?.code).toContain('"Icon"');
    expect(result?.code).not.toContain('./side-effect');
    expect(result?.code).not.toContain('function Counter');
    expect(result?.code).not.toContain('/src/Counter.tsx#');
  });

  it('supports exports declared separately from their declarations', () => {
    const result = transform(`
      "use client";

      const Counter = () => null;
      const Icon = () => null;

      export { Counter as default, Icon };
    `);

    expect(result).not.toBeNull();
    expect(result?.code).toContain('rlv-client:src/Counter.tsx#default');
    expect(result?.code).toContain('rlv-client:src/Counter.tsx#Icon');
  });

  it('ignores type-only exports', () => {
    const result = transform(`
      "use client";

      export interface CounterProps {
        label: string;
      }

      export const Counter = () => null;
    `);

    expect(result).not.toBeNull();
    expect(result?.code).toContain('rlv-client:src/Counter.tsx#Counter');
    expect(result?.code).not.toContain('CounterProps');
  });

  it('does not transform modules without a directive prologue', () => {
    expect(
      transform(`
        const value = 1;
        "use client";
        export default function Counter() {
          return null;
        }
      `)
    ).toBeNull();
  });

  it('does not transform ordinary modules', () => {
    expect(
      transform(`
        export default function Counter() {
          return null;
        }
      `)
    ).toBeNull();
  });

  it('rejects wildcard exports', () => {
    expect(() =>
      transform(`
        "use client";
        export * from './components';
      `)
    ).toThrow('client modules cannot use export *');
  });

  it('rejects client modules without runtime exports', () => {
    expect(() =>
      transform(`
        "use client";
        export interface Props {
          label: string;
        }
      `)
    ).toThrow('must have at least one runtime export');
  });

  it('recognizes use client after another directive', () => {
    const result = transform(`
      "use strict";
      "use client";

      export default function Counter() {
        return null;
      }
    `);

    expect(result).not.toBeNull();
    expect(result?.code).toContain('rlv-client:src/Counter.tsx#default');
  });
});
