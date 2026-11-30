import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import ts from 'typescript';

const require = createRequire(import.meta.url);

// Load actual component handlers with browser/UI services supplied by the test.
export function loadComponent(relativePath, mocks) {
  const filename = new URL('../../' + relativePath, import.meta.url);
  const compiled = ts.transpileModule(readFileSync(filename, 'utf8'), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      jsx: ts.JsxEmit.React,
      esModuleInterop: true,
    },
  }).outputText;
  const module = { exports: {} };
  const componentStub = new Proxy({ __esModule: true }, {
    get(target, name) {
      return name in target ? target[name] : () => null;
    },
  });
  const testRequire = (name) => {
    if (name in mocks) return mocks[name];
    if (name === 'react') return require(name);
    if (name.endsWith('/i18n/uiText')) {
      const source = readFileSync(new URL('../../src/i18n/uiText.ts', import.meta.url), 'utf8');
      const compiled = ts.transpileModule(source, { compilerOptions: {
        module: ts.ModuleKind.CommonJS, esModuleInterop: true,
      } }).outputText;
      const translationModule = { exports: {} };
      new Function('require', 'module', 'exports', compiled)((dependency) =>
        dependency === './uiCatalog.json'
          ? JSON.parse(readFileSync(new URL('../../src/i18n/uiCatalog.json', import.meta.url), 'utf8'))
          : require(dependency), translationModule, translationModule.exports);
      return translationModule.exports;
    }
    return componentStub;
  };
  new Function('require', 'module', 'exports', compiled)(testRequire, module, module.exports);
  return module.exports;
}
