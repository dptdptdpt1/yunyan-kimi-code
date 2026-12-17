import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, existsSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { parse, stringify } from 'yaml';

const requireE2E = createRequire(new URL('../../../tests/e2e/package.json', import.meta.url));
const { _electron, expect } = requireE2E('@playwright/test');
const exec = promisify(execFile);
assert.equal(process.env.GITHUB_ACTIONS, 'true', 'Run only on a disposable GitHub Actions runner');
assert.ok(['darwin', 'win32'].includes(process.platform), 'A native desktop runner is required');
const [baselineDir, candidateDir, evidenceDir] = process.argv.slice(2).map((path) => resolve(path));
assert.ok(baselineDir && candidateDir && evidenceDir, 'Provide baseline, candidate and evidence directories');
await mkdir(evidenceDir, { recursive: true });
const mac = process.platform === 'darwin';
const manifestName = mac ? `latest-mac-${process.arch}.yml` : 'latest.yml';
const baseline = parse(await readFile(join(baselineDir, manifestName), 'utf8'));
const candidate = parse(await readFile(join(candidateDir, manifestName), 'utf8'));
assert.notEqual(candidate.version, baseline.version, 'Acceptance requires two different real package versions');
const releaseBase = 'https://gitcode.com/m0_66925868/yunyan-kimi-code/releases/download/';
const manifest = {
  ...candidate,
  path: `${releaseBase}v${candidate.version}/${basename(candidate.path)}`,
  files: candidate.files.map((file) => ({ ...file, url: `${releaseBase}v${candidate.version}/${basename(file.url)}` })),
};
const report = {
  platform: process.platform,
  arch: process.arch,
  baseline: baseline.version,
  candidate: candidate.version,
  transport: 'Production GitCode requests redirected to staged, unchanged release artifacts before publication',
  downloads: [],
  passed: false,
};
const root = await mkdtemp(join(tmpdir(), 'yunyan-upgrade-'));
const installed = join(root, 'installed');
await mkdir(installed);
const logFile = join(homedir(), '.kimi-code', 'logs', 'kimi-code-desktop.log');
let application;
let page;
let restartedPid;
let server;

async function sha256(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

async function stopPid(pid) {
  if (process.platform === 'win32') await exec('taskkill', ['/PID', String(pid), '/T', '/F']);
  else process.kill(pid, 'SIGTERM');
  await expect.poll(() => {
    try { process.kill(pid, 0); return true; }
    catch (error) { if (error.code === 'ESRCH') return false; throw error; }
  }, { timeout: 30_000, message: `Process ${pid} must exit` }).toBe(false);
}

async function serve(request, response) {
  const name = basename(new URL(request.url, 'http://localhost').pathname);
  if (name === 'latest.yml' || name === 'latest-mac.yml') {
    response.writeHead(200, { 'Content-Type': 'text/yaml' });
    response.end(stringify(manifest));
    return;
  }
  if (/^changelog\.(zh|en)\.md$/.test(name)) {
    response.end('Download the update, then click Restart to update.');
    return;
  }
  const file = join(candidateDir, name);
  if (!candidate.files.some((entry) => name === basename(entry.url) || name === `${basename(entry.url)}.blockmap`)) {
    response.writeHead(404);
    response.end('Not a candidate release asset');
    return;
  }
  const { size } = await stat(file);
  let start = 0;
  let end = size - 1;
  if (request.headers.range) {
    const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range);
    assert.ok(range, `Unsupported range: ${request.headers.range}`);
    start = Number(range[1]);
    end = range[2] ? Number(range[2]) : end;
    assert.ok(start <= end && end < size, 'Valid artifact byte range');
  }
  report.downloads.push({ name, start, end, method: request.method });
  response.writeHead(request.headers.range ? 206 : 200, {
    'Content-Type': 'application/octet-stream',
    'Content-Length': end - start + 1,
    'Accept-Ranges': 'bytes',
    ...(request.headers.range ? { 'Content-Range': `bytes ${start}-${end}/${size}` } : {}),
  });
  if (request.method === 'HEAD') response.end();
  else createReadStream(file, { start, end }).on('error', (error) => response.destroy(error)).pipe(response);
}

async function launch(executablePath) {
  application = await _electron.launch({ executablePath, args: ['--lang=en-US'], timeout: 120_000 });
  application.process().stderr.on('data', (data) => process.stderr.write(data));
  const isMainWindow = (window) => window.url().startsWith('app://renderer/') && !/browser-overlay|browser-control|screenshot|capture-host/.test(window.url());
  await expect.poll(() => application.windows().find(isMainWindow)?.url(), {
    timeout: 120_000,
    message: 'Packaged main window must load',
  }).toBeTruthy();
  page = application.windows().find(isMainWindow);
  await page.waitForFunction(() => typeof window.kimiDesktop?.getUpdateStatus === 'function', undefined, { timeout: 60_000 });
  return application.evaluate(({ app, nativeTheme }) => ({
    version: app.getVersion(),
    packaged: app.isPackaged,
    userData: app.getPath('userData'),
    theme: nativeTheme.themeSource,
    pid: process.pid,
  }));
}

try {
  const suffix = mac ? `-mac-${process.arch}.zip` : '-win-x64.exe';
  const baselineInstaller = join(baselineDir, `YunyanWork-${baseline.version}${suffix}`);
  let executable;
  let installedAsar;
  let candidateAsar;
  if (mac) {
    await exec('/usr/bin/ditto', ['-x', '-k', baselineInstaller, installed], { timeout: 120_000 });
    executable = join(installed, 'Yunyan Work.app', 'Contents', 'MacOS', 'Yunyan Work');
    installedAsar = join(installed, 'Yunyan Work.app', 'Contents', 'Resources', 'app.asar');
    candidateAsar = join(candidateDir, process.arch === 'arm64' ? 'mac-arm64' : 'mac', 'Yunyan Work.app', 'Contents', 'Resources', 'app.asar');
  } else {
    await exec(baselineInstaller, ['/S', `/D=${installed}`], { timeout: 180_000 });
    executable = join(installed, 'Yunyan Work.exe');
    installedAsar = join(installed, 'resources', 'app.asar');
    candidateAsar = join(candidateDir, 'win-unpacked', 'resources', 'app.asar');
  }
  report.baselineAsar = await sha256(installedAsar);
  report.candidateAsar = await sha256(candidateAsar);
  assert.notEqual(report.baselineAsar, report.candidateAsar);
  server = createServer((request, response) => {
    void serve(request, response).catch((error) => { console.error(error); response.destroy(error); });
  });
  await new Promise((resolveListen, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolveListen);
  });
  const origin = `http://127.0.0.1:${server.address().port}`;
  const before = await launch(executable);
  report.before = before;
  assert.equal(before.version, baseline.version);
  assert.equal(before.packaged, true);
  await application.evaluate(({ session }, { releaseBase, origin }) => {
    const redirect = (details, callback) => callback({ redirectURL: `${origin}/${new URL(details.url).pathname.split('/').pop()}` });
    const filter = { urls: [`${releaseBase}*`] };
    session.fromPartition('electron-updater', { cache: false }).webRequest.onBeforeRequest(filter, redirect);
    session.defaultSession.webRequest.onBeforeRequest(filter, redirect);
  }, { releaseBase, origin });
  const welcome = page.getByRole('dialog', { name: 'Welcome to Kimi Code', exact: true });
  await welcome.getByRole('button', { name: 'Moon dark', exact: true }).click({ timeout: 60_000 });
  await welcome.getByRole('button', { name: 'Skip', exact: true }).click();
  await expect(welcome).toBeHidden();
  const uiState = join(before.userData, 'ui-state.json');
  await expect.poll(async () => JSON.parse(await readFile(uiState, 'utf8')), { timeout: 30_000 }).toMatchObject({ onboarded: true, colorScheme: 'dark' });
  const marker = randomUUID();
  const markerPath = join(before.userData, 'upgrade-acceptance-data.txt');
  await writeFile(markerPath, marker);
  await page.evaluate(() => {
    window.acceptanceStatuses = [];
    window.kimiDesktop.onUpdateStatus((status) => window.acceptanceStatuses.push(status));
  });
  const checked = await page.evaluate(() => window.kimiDesktop.checkForUpdates());
  assert.equal(checked.outcome, 'available', JSON.stringify(checked));
  await page.locator('.upd-pill').click({ timeout: 30_000 });
  const updateDialog = page.getByRole('dialog').filter({ has: page.locator('.upd-foot') });
  const updateButton = updateDialog.getByRole('button', { name: /^(Update|更新)$/ });
  await expect(updateButton).toBeVisible();
  await page.screenshot({ path: join(evidenceDir, '01-update-available.png') });
  await updateButton.click();
  await expect.poll(async () => {
    const status = await page.evaluate(() => window.kimiDesktop.getUpdateStatus());
    assert.notEqual(status.state, 'error', JSON.stringify(status));
    return status.state;
  }, { timeout: 240_000, message: 'Download, checksum and prepare the real update package' }).toBe('downloaded');
  report.statuses = await page.evaluate(() => window.acceptanceStatuses);
  const restart = updateDialog.getByRole('button', { name: /^(Restart to update|重启更新)$/ });
  await expect(restart).toBeVisible();
  assert.ok(report.statuses.some((status) => status.state === 'downloading'));
  assert.ok(report.statuses.some((status) => status.state === 'downloaded' && status.version === candidate.version));
  assert.equal(await sha256(installedAsar), report.baselineAsar, 'The installed version must not change before Restart to update');
  assert.equal(await application.evaluate(({ app }) => app.getVersion()), baseline.version);
  await page.screenshot({ path: join(evidenceDir, '02-restart-to-update.png') });
  const closed = application.waitForEvent('close', { timeout: 120_000 });
  await restart.click();
  await closed;
  application = undefined;
  page = undefined;
  await expect.poll(async () => {
    const log = await readFile(logFile, 'utf8');
    const launchLine = log.split('\n').find((line) => line.includes(`[launch] version=${candidate.version} `));
    const pid = Number(launchLine?.match(/\[m(\d+)\]/)?.[1]);
    if (!pid) return false;
    assert.notEqual(pid, before.pid);
    restartedPid = pid;
    return log.includes(`[m${pid}] [startup] window-created`);
  }, { timeout: 180_000, message: 'The installed candidate must automatically restart and create its window' }).toBe(true);
  report.automaticRestartPid = restartedPid;
  assert.equal(await sha256(installedAsar), report.candidateAsar, 'The exact candidate application must replace the baseline');
  if (mac) await exec('/usr/bin/codesign', ['--verify', '--deep', '--strict', join(installed, 'Yunyan Work.app')]);
  await stopPid(restartedPid);
  restartedPid = undefined;
  const after = await launch(executable);
  report.after = after;
  assert.equal(after.version, candidate.version);
  assert.equal(after.packaged, true);
  assert.equal(after.userData, before.userData);
  assert.equal(after.theme, 'dark');
  assert.equal(await readFile(markerPath, 'utf8'), marker);
  assert.equal(JSON.parse(await readFile(uiState, 'utf8')).onboarded, true);
  await expect(page.locator('body')).toContainText('Chat', { timeout: 60_000 });
  await expect(page.locator('.wizard')).toBeHidden();
  await application.evaluate(({ session }, base) => {
    globalThis.liveUpdateRequests = [];
    session.fromPartition('electron-updater', { cache: false }).webRequest.onBeforeRequest({ urls: [`${base}desktop-updates/*`] }, (details, callback) => {
      globalThis.liveUpdateRequests.push(details.url);
      callback({});
    });
  }, releaseBase);
  const liveCheck = await page.evaluate(() => window.kimiDesktop.checkForUpdates());
  const liveRequests = await application.evaluate(() => globalThis.liveUpdateRequests);
  report.publishedChannelCheck = { result: liveCheck, requests: liveRequests, transport: 'Real GitCode HTTPS without redirection' };
  assert.equal(liveCheck.outcome, 'latest', JSON.stringify(liveCheck));
  assert.ok(liveRequests.length > 0, 'The packaged candidate must request the live GitCode channel');
  for (const request of liveRequests) {
    assert.equal(request, `${releaseBase}desktop-updates/${mac ? 'latest-mac.yml' : 'latest.yml'}`);
  }
  await page.screenshot({ path: join(evidenceDir, '03-updated-application.png') });
  assert.ok(report.downloads.some((download) => download.name === `YunyanWork-${candidate.version}${suffix}`));
  report.passed = true;
} catch (error) {
  report.error = error.stack ?? String(error);
  if (page && !page.isClosed()) {
    await page.screenshot({ path: join(evidenceDir, 'failure.png') }).catch((failure) => console.error(failure));
    await writeFile(join(evidenceDir, 'failure-dom.txt'), await page.locator('body').innerText().catch(String));
  }
  throw error;
} finally {
  await writeFile(join(evidenceDir, 'acceptance.json'), `${JSON.stringify(report, null, 2)}\n`);
  if (existsSync(logFile)) await copyFile(logFile, join(evidenceDir, 'desktop.log'));
  if (mac) {
    for (const entry of await readdir(installed)) {
      const path = join(installed, entry, 'install.log');
      if (entry.startsWith('.yunyan-update-') && existsSync(path)) await copyFile(path, join(evidenceDir, `${entry.slice(1)}.log`));
    }
  }
  if (application) await application.close();
  if (restartedPid) await stopPid(restartedPid);
  if (server) { server.closeAllConnections(); await new Promise((done) => server.close(done)); }
}
