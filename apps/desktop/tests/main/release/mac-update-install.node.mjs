import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { watch } from 'node:fs';
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { prepareMacUpdate, launchMacUpdate, takeMacUpdateFailure } from '../../../src/main/release/mac-update-install.ts';

const exec = promisify(execFile);
const installerModule = new URL('../../../src/main/release/mac-update-install.ts', import.meta.url).href;

async function fixture(t) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'yunyan-update-test-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  const marker = join(root, 'opened-version.txt');
  const target = join(root, 'Installed App.app');
  const source = join(root, 'download', 'New App.app');
  const resultFile = join(root, 'user-data', 'update-result.txt');
  for (const [app, version] of [[target, '1.0.0'], [source, '2.0.0']]) {
    const contents = join(app, 'Contents');
    await mkdir(join(contents, 'MacOS'), { recursive: true });
    await mkdir(join(contents, 'Resources'));
    await writeFile(join(contents, 'Resources', 'version.txt'), version);
    await writeFile(join(contents, 'Info.plist'), `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>com.yunyan.work.desktop</string>
<key>CFBundleName</key><string>Update Test Fixture</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleExecutable</key><string>fixture</string>
<key>CFBundleShortVersionString</key><string>${version}</string>
<key>CFBundleVersion</key><string>${version}</string>
<key>LSUIElement</key><true/>
</dict></plist>`);
    const program = join(root, `main-${version}.c`);
    await writeFile(program, `#include <stdio.h>\nint main(void) { FILE *f = fopen(${JSON.stringify(marker)}, "w"); if (!f) return 1; fputs("${version}", f); return fclose(f); }\n`);
    await exec('/usr/bin/xcrun', ['clang', program, '-o', join(contents, 'MacOS', 'fixture')]);
    await exec('/usr/bin/codesign', ['--force', '--sign', '-', app]);
  }
  const archive = join(root, 'update.zip');
  await exec('/usr/bin/ditto', ['-c', '-k', '--keepParent', source, archive]);
  const sha512 = createHash('sha512').update(await readFile(archive)).digest('base64');
  const input = { archive, sha512, version: '2.0.0', arch: process.arch, target, resultFile };
  return { root, marker, target, source, input };
}

function waitForContents(directory, path, expected) {
  let watcher;
  let timer;
  let settled = false;
  const promise = new Promise((resolve, reject) => {
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      watcher?.close();
      if (error) reject(error instanceof Error ? error : new Error(String(error))); else resolve(value);
    };
    const inspect = async () => {
      try {
        const text = await readFile(path, 'utf8');
        if (text === expected) finish(null, text);
      } catch (error) {
        if (error.code !== 'ENOENT') finish(error);
      }
    };
    watcher = watch(directory, { recursive: true }, () => { void inspect(); });
    timer = setTimeout(() => finish(new Error(`No expected update result at ${path}`)), 20_000);
    void inspect();
  });
  return { promise, cancel: () => { clearTimeout(timer); watcher?.close(); } };
}

async function handoff(t, plan) {
  const child = spawn(process.execPath, ['--input-type=module', '-e', `
import { launchMacUpdate } from ${JSON.stringify(installerModule)};
import { once } from 'node:events';
await launchMacUpdate(JSON.parse(process.argv[1]));
process.stdout.write('READY\\n');
await once(process.stdin, 'data');
process.exit(0);
`, JSON.stringify(plan)], { stdio: ['pipe', 'pipe', 'pipe'] });
  let errors = '';
  child.stderr.on('data', data => { errors += data; });
  const exited = once(child, 'exit');
  t.after(() => { if (child.exitCode === null) child.kill(); });
  await Promise.race([
    once(child.stdout, 'data').then(([data]) => assert.equal(data.toString(), 'READY\n')),
    exited.then(([code]) => { throw new Error(`Installer parent exited ${code}: ${errors}`); }),
  ]);
  return async () => {
    child.stdin.end('quit');
    assert.equal((await exited)[0], 0, errors);
  };
}

await test('validates a real ad-hoc archive and installs only after its parent exits', { timeout: 30_000 }, async t => {
  const { root, marker, input, target } = await fixture(t);
  const plan = await prepareMacUpdate(input);
  const oldVersion = join(target, 'Contents', 'Resources', 'version.txt');
  assert.equal(await readFile(oldVersion, 'utf8'), '1.0.0');
  const finish = await handoff(t, plan);
  assert.equal(await readFile(oldVersion, 'utf8'), '1.0.0');
  const opened = waitForContents(root, marker, '2.0.0');
  t.after(opened.cancel);
  await finish();
  await opened.promise;
  assert.equal(await readFile(oldVersion, 'utf8'), '2.0.0');
  assert.equal(await readFile(join(plan.directory, 'previous.app', 'Contents', 'Resources', 'version.txt'), 'utf8'), '1.0.0');
  assert.equal(await takeMacUpdateFailure(input.resultFile), null);
});

await test('rejects a corrupt download, wrong version or architecture before touching the installed app', { timeout: 30_000 }, async t => {
  const { input, target } = await fixture(t);
  await assert.rejects(prepareMacUpdate({ ...input, sha512: 'invalid' }), /checksum mismatch/);
  await assert.rejects(prepareMacUpdate({ ...input, version: '3.0.0' }), /version mismatch/);
  await assert.rejects(prepareMacUpdate({ ...input, arch: process.arch === 'arm64' ? 'x64' : 'arm64' }), /architecture mismatch/);
  const plan = await prepareMacUpdate(input);
  await writeFile(join(plan.candidate, 'Contents', 'Resources', 'version.txt'), 'tampered');
  await assert.rejects(launchMacUpdate(plan), /codesign/);
  assert.equal(await readFile(join(target, 'Contents', 'Resources', 'version.txt'), 'utf8'), '1.0.0');
});

await test('reopens the old app and reports an update changed after handoff', { timeout: 30_000 }, async t => {
  const { root, marker, input, target } = await fixture(t);
  const plan = await prepareMacUpdate(input);
  const finish = await handoff(t, plan);
  await writeFile(join(plan.candidate, 'Contents', 'Resources', 'version.txt'), 'tampered');
  const opened = waitForContents(root, marker, '1.0.0');
  t.after(opened.cancel);
  await finish();
  await opened.promise;
  assert.equal(await readFile(join(target, 'Contents', 'Resources', 'version.txt'), 'utf8'), '1.0.0');
  assert.match(await takeMacUpdateFailure(input.resultFile), /Update installation failed/);
  assert.equal(await takeMacUpdateFailure(input.resultFile), null);
});

await test('restores and reopens the old app even when replacement and diagnostic persistence both fail', { timeout: 30_000 }, async t => {
  const { root, marker, input, target } = await fixture(t);
  const plan = await prepareMacUpdate(input);
  const finish = await handoff(t, plan);
  await chmod(dirname(plan.candidate), 0o500);
  try {
    await rm(dirname(input.resultFile), { recursive: true });
    const opened = waitForContents(root, marker, '1.0.0');
    t.after(opened.cancel);
    await finish();
    await opened.promise;
    assert.equal(await readFile(join(target, 'Contents', 'Resources', 'version.txt'), 'utf8'), '1.0.0');
    assert.match(await readFile(join(plan.directory, 'install.log'), 'utf8'), /Cannot persist update failure/);
  } finally {
    await chmod(dirname(plan.candidate), 0o700);
  }
});
