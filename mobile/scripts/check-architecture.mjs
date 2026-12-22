import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const root = fileURLToPath(new URL('../', import.meta.url));
const config = ts.getParsedCommandLineOfConfigFile(join(root, 'tsconfig.json'), {}, {
  ...ts.sys, onUnRecoverableConfigFileDiagnostic: (error) => { throw new Error(error.messageText); },
});
const entryPoints = new Set(['app/workout/_layout.tsx']);
const presentationPackages = new Set(['react', 'react-native', 'react-native-safe-area-context',
  'expo-router', 'expo-status-bar', 'expo-network', 'expo-web-browser', 'expo-font',
  'expo-blur', 'expo-glass-effect', 'react-native-svg']);
const uiPackages = new Set(['react', 'react-dom', 'react-native', 'react-native-web',
  'react-native-safe-area-context', 'expo-router', 'expo-status-bar', 'expo-font',
  'expo-blur', 'expo-glass-effect', 'react-native-svg']);
const fixtures = new Set(['tests/storage/contract.ts', 'tests/storage/history-contract.ts', 'tests/storage/pilot-contract.ts', 'tests/storage/driver.ts',
  'tests/storage/driver.native.ts', 'tests/sync/contract.ts', 'tests/sync/fake-transport.ts', 'tests/sync/tab-fixture.ts']);

function layer(path) {
  if (path.startsWith('tests/harness/')) return 'TestHarness';
  if (entryPoints.has(path) || path.startsWith('src/composition/')) return 'Composition';
  if (path.startsWith('src/domain/')) return 'Domain';
  if (path.startsWith('src/platform/') || path.startsWith('src/data/api/')) return 'Infrastructure';
  if (path.startsWith('src/data/') || path.startsWith('src/sync/')) return 'Application';
  if (path.startsWith('src/features/') || path.startsWith('app/')) return 'Presentation';
  if (fixtures.has(path)) return 'DevFixture';
}

// A topological order for cross-layer edges, including type-only edges. No
// directed cycle involving multiple layers is possible under these rules.
const allowed = {
  TestHarness: new Set(['Domain', 'Application', 'Infrastructure', 'Presentation', 'Composition', 'DevFixture', 'TestHarness']),
  Domain: new Set(['Domain']),
  Application: new Set(['Domain', 'Application']),
  Infrastructure: new Set(['Domain', 'Application', 'Infrastructure']),
  Presentation: new Set(['Domain', 'Application', 'Presentation']),
  DevFixture: new Set(['Domain', 'Application', 'Infrastructure', 'DevFixture']),
  Composition: new Set(['Domain', 'Application', 'Infrastructure', 'Presentation', 'Composition']),
};
const suffixes = [['.web', ''], ['.ios', '.native', ''], ['.android', '.native', '']];
const extensions = /\.[cm]?[jt]sx?$/;

function* files(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* files(path);
    else if (extensions.test(path)) yield path;
  }
}

function* dependencies(source) {
  function* visit(node) {
    let target;
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) target = node.moduleSpecifier;
    else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) target = node.argument.literal;
    else if (ts.isExternalModuleReference(node)) target = node.expression;
    else if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword
      || (ts.isIdentifier(node.expression) && node.expression.text === 'require'))) {
      target = node.arguments[0] ?? node;
    }
    if (target) yield [ts.isStringLiteralLike(target) ? target.text : undefined, target.getStart(source)];
    const children = [];
    ts.forEachChild(node, (child) => { children.push(child); });
    for (const child of children) yield* visit(child);
  }
  yield* visit(source);
  for (const ref of source.referencedFiles) yield [ref.fileName.startsWith('.') ? ref.fileName : `./${ref.fileName}`, ref.pos];
  for (const ref of source.typeReferenceDirectives) yield [ref.fileName, ref.pos];
}

const errors = new Set();
let count = 0;
for (const file of [...files(join(root, 'app')), ...files(join(root, 'src')), ...files(join(root, 'tests/harness')), ...[...fixtures].map((path) => join(root, path))]) {
  count++;
  const from = relative(root, file);
  const sourceLayer = layer(from);
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
  for (const [target, pos] of dependencies(source)) {
    const line = source.getLineAndCharacterOfPosition(pos).line + 1;
    const error = (message) => errors.add(`${from}:${line}: ${message}`);
    if (target === undefined) { error('non-literal import or require cannot be checked'); continue; }
    // Bundled font files and the first-launch photograph are assets, with no code dependency edge.
    if (from === 'app/_layout.tsx' && target.startsWith('../assets/fonts/') && target.endsWith('.ttf')
        && existsSync(join(dirname(file), target))) continue;
    if (from === 'src/features/workout-mvp/first-launch.tsx' && target === '../../../assets/first-launch.webp'
        && existsSync(join(dirname(file), target))) continue;
    for (const moduleSuffixes of suffixes) {
      const resolved = ts.resolveModuleName(target, file, { ...config.options, moduleSuffixes }, ts.sys).resolvedModule;
      if (resolved && !resolved.isExternalLibraryImport) {
        const to = relative(root, resolved.resolvedFileName);
        const targetLayer = layer(to);
        if (!allowed[sourceLayer]?.has(targetLayer)) error(`${sourceLayer} → ${targetLayer ?? 'unclassified'}: ${to}`);
      } else if (target.startsWith('.') || target.startsWith('/')) {
        error(`unresolved local module: ${target}`);
      } else {
        const pkg = target.split('/').slice(0, target.startsWith('@') ? 2 : 1).join('/');
        if (!(sourceLayer === 'TestHarness' || sourceLayer === 'Composition' || (sourceLayer === 'Infrastructure' && !uiPackages.has(pkg))
            || (sourceLayer === 'DevFixture' && pkg === 'expo-sqlite')
            || (sourceLayer === 'Presentation' && presentationPackages.has(pkg)))) {
          error(`${sourceLayer} cannot import external module: ${target}`);
        }
      }
    }
  }
  if (!sourceLayer) errors.add(`${from}: unclassified module`);
}
if (errors.size) {
  console.error([...errors].sort().join('\n'));
  process.exitCode = 1;
} else {
  console.log(`Architecture OK: ${count} modules, Expo Web/iOS/Android resolution`);
}
