// node --test document_pdf/tests/build-viewer.test.mjs
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {copyFileSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {brotliDecompressSync} from 'node:zlib';
import {viewerScript} from '../build-viewer.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const resource = 'PdfTools.Viewer.js.br';

test('only KernelHost embeds the viewer, including after incremental builds and source switches', t => {
  const work = mkdtempSync(join(tmpdir(), 'PDF tools '));
  t.after(() => rmSync(work, {recursive: true, force: true}));
  // A custom viewer directory must provide its own theme and icons. The
  // isolated build scripts cannot fall back to resources in the checkout.
  const projectDir = join(work, 'document_pdf');
  mkdirSync(projectDir);
  for (const file of ['PdfTools.targets', 'build-viewer.mjs']) {
    copyFileSync(join(root, file), join(projectDir, file));
  }

  // Exercise the actual targets without restoring packages or requiring a native SDK.
  function build(project, directory = join(root, 'viewer')) {
    const file = join(work, project + '.proj');
    writeFileSync(file, '<Project><Import Project="$(PdfTargets)"/><Target Name="AssignTargetPaths"/></Project>');
    return JSON.parse(execFileSync('dotnet', [
      'msbuild', file, '-t:AssignTargetPaths', '-getItem:Compile,EmbeddedResource',
      '-p:PdfTargets=' + join(projectDir, 'PdfTools.targets'), '-p:IntermediateOutputPath=obj/',
      '-p:PdfToolsViewerDirectory=' + directory,
    ], {encoding: 'utf8', stdio: 'pipe'})).Items;
  }

  const other = build('Browser.Kernel');
  assert.deepEqual(other.EmbeddedResource, []);
  assert.ok(other.Compile.every(item => !/PdfToolsProvider|PdfToolsManifest|PdfCommandHost/.test(item.Identity)));

  function check(directory) {
    const {Compile, EmbeddedResource} = build('Browser.Mac.KernelHost', directory);
    assert.equal(EmbeddedResource.length, 1);
    assert.equal(EmbeddedResource[0].LogicalName, resource);
    const file = EmbeddedResource[0].FullPath;
    const bytes = brotliDecompressSync(readFileSync(file));
    assert.ok(bytes.equals(Buffer.from(viewerScript(directory), 'utf8')), 'Wrong PDF viewer source');
    assert.ok(Compile.some(item => item.Identity.endsWith('PdfToolsProvider.cs')));
    const manifest = readFileSync(Compile.find(item => item.Identity.endsWith('PdfToolsManifest.g.cs')).FullPath, 'utf8');
    assert.ok(manifest.includes('uint Version = 1;'));
    assert.ok(manifest.includes('int Size = ' + bytes.length + ';'));
    assert.ok(manifest.includes('string Sha256 = "' + createHash('sha256').update(bytes).digest('hex') + '";'));
    return statSync(file, {bigint: true}).mtimeNs;
  }
  assert.equal(check(), check());

  const alternate = join(work, 'alternate source');
  mkdirSync(alternate);
  for (const name of readdirSync(join(root, 'viewer')).filter(name => name.endsWith('.js'))) {
    const source = readFileSync(join(root, 'viewer', name), 'utf8');
    const path = join(alternate, name);
    writeFileSync(path, source.replace(/\r?\n/g, '\r\n') + '\r\n// Alternate build\r\n');
    utimesSync(path, 1, 1);
  }
  check(alternate);
  check();
  check(alternate);
  rmSync(join(alternate, 'arupa_pdf_tools.js'));
  assert.throws(() => build('Browser.Mac.KernelHost', alternate), /arupa_pdf_tools\.js/);
});
