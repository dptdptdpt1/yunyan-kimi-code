import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { parse, stringify } from 'yaml';
import { MIRROR_CHANNEL, VERIFY_ATTEMPTS, checkMirrorTransfer, prepareMirror, publishMirror, verifyMirrorConnection } from './mirror-yunyan-release.mjs';

const commit = 'a'.repeat(40);
const hash = (data, algorithm, encoding) => createHash(algorithm).update(data).digest(encoding);

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'yunyan-mirror-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const contents = new Map();
  const files = [];
  for (const arch of ['arm64', 'x64']) {
    for (const ext of ['zip', 'dmg']) {
      const name = `YunyanWork-1.6.0-mac-${arch}.${ext}`;
      const data = Buffer.from(`${arch} ${ext} fixture`);
      contents.set(name, data);
      files.push({ url: name, sha512: hash(data, 'sha512', 'base64'), size: data.length });
    }
  }
  contents.set('latest-mac.yml', Buffer.from(stringify({
    version: '1.6.0', files, path: files[0].url, sha512: files[0].sha512, minimumSystemVersion: '22.0.0',
  })));
  const windowsName = 'YunyanWork-1.6.0-win-x64.exe';
  const windowsData = Buffer.from('Windows installer fixture');
  contents.set(windowsName, windowsData);
  const windowsFile = { url: windowsName, sha512: hash(windowsData, 'sha512', 'base64'), size: windowsData.length };
  contents.set('latest.yml', Buffer.from(stringify({ version: '1.6.0', files: [windowsFile], path: windowsName, sha512: windowsFile.sha512 })));
  contents.set('Windows-Bash-Sources.tar', Buffer.from('corresponding sources fixture'));
  contents.set('changelog.zh.md', Buffer.from('更新说明'));
  contents.set('changelog.en.md', Buffer.from('Release notes'));
  contents.set('release-history.json', Buffer.from('{"versions":[]}'));
  const assets = [];
  for (const [name, data] of contents) {
    await writeFile(join(directory, name), data);
    assets.push({ name, size: data.length, digest: `sha256:${hash(data, 'sha256', 'hex')}` });
  }
  const release = { tag_name: 'v1.6.0', draft: false, prerelease: false, assets };
  return { directory, release, contents };
}

function transport({ failUpload, corruptDownload, flakyDownload, oldVersion, windowsVersion, existingAsset, wrongCommit, transferCheck } = {}) {
  const calls = [];
  let flakyFailures = flakyDownload?.failures ?? 0;
  const uploaded = new Map();
  const json = (data) => Response.json(data);
  const request = async (input, options = {}) => {
    const url = new URL(input);
    const path = decodeURIComponent(url.pathname);
    const method = options.method ?? 'GET';
    calls.push({ path, method, headers: options.headers, body: options.body });
    if (url.hostname === 'api.gitcode.com') {
      assert.equal(options.headers.Authorization, 'Bearer test-token');
      if (path.endsWith(`/releases/tags/${MIRROR_CHANNEL}`)) {
        if (transferCheck) return json({ assets: [...uploaded.keys()].map((key) => ({ name: key.split('/').at(-1), id: 91 })) });
        return oldVersion || windowsVersion ? json({ assets: [
          ...(oldVersion ? [{ name: 'latest-mac.yml', id: 12 }] : []),
          ...(windowsVersion ? [{ name: 'latest.yml', id: 13 }] : []),
        ] }) : new Response(null, { status: 404 });
      }
      if (path.endsWith('/releases/tags/v1.6.0')) {
        return existingAsset || wrongCommit ? json({ target_commitish: wrongCommit ? 'b'.repeat(40) : commit, assets: existingAsset ? [{ name: existingAsset }] : [] }) : new Response(null, { status: 404 });
      }
      if (path.endsWith('/upload_url')) {
        const tag = path.split('/').at(-2);
        const name = url.searchParams.get('file_name');
        return json({ url: `https://upload.example.test/${tag}/${name}`, headers: { 'Content-Type': 'application/octet-stream' } });
      }
      if (method === 'POST') return json({ target_commitish: commit, assets: [] });
      if (method === 'DELETE') {
        if (transferCheck) {
          assert.ok(path.endsWith('/attach_files/91'));
          uploaded.clear();
        }
        return new Response(null, { status: 204 });
      }
      if (method === 'PATCH') return json({});
    }
    assert.equal(options.headers?.Authorization, undefined);
    if (url.hostname === 'upload.example.test') {
      if (path.endsWith(failUpload ?? '\0')) return new Response(null, { status: 503 });
      const body = Buffer.isBuffer(options.body) ? options.body : Buffer.from(await options.body.arrayBuffer());
      uploaded.set(path, body);
      return new Response(null, { status: 200 });
    }
    const key = path.slice(path.indexOf('/download/') + '/download'.length);
    if (oldVersion && key === `/${MIRROR_CHANNEL}/latest-mac.yml` && !uploaded.has(key)) {
      return new Response(stringify({ version: oldVersion }));
    }
    if (windowsVersion && key === `/${MIRROR_CHANNEL}/latest.yml` && !uploaded.has(key)) {
      return new Response(stringify({ version: windowsVersion }));
    }
    if (key.endsWith(corruptDownload ?? '\0')) return new Response('corrupted');
    if (flakyDownload && key.endsWith(flakyDownload.name) && flakyFailures > 0) {
      flakyFailures -= 1;
      throw new TypeError('fetch failed', { cause: { code: 'ETIMEDOUT' } });
    }
    const body = uploaded.get(key);
    return body ? new Response(body) : new Response(null, { status: 404 });
  };
  return { request, calls, uploaded };
}

await test('mirrors release bytes, verifies anonymous downloads, and publishes the channel last', async (t) => {
  const source = await fixture(t);
  const plan = await prepareMirror(source.release, source.directory);
  const remote = transport();
  await publishMirror(plan, { token: 'test-token', commit, request: remote.request });
  for (const [name, bytes] of source.contents) assert.deepEqual(remote.uploaded.get(`/v1.6.0/${name}`), bytes);
  const manifest = parse(remote.uploaded.get(`/${MIRROR_CHANNEL}/latest-mac.yml`).toString());
  assert.equal(manifest.version, '1.6.0');
  assert.equal(manifest.minimumSystemVersion, '22.0.0');
  const original = parse(source.contents.get('latest-mac.yml').toString());
  assert.deepEqual(manifest.files.map((file) => file.sha512), original.files.map((file) => file.sha512));
  assert.ok(manifest.files.every((file) => file.url.includes('/releases/download/v1.6.0/')));
  const channelWrite = remote.calls.findIndex((call) => call.method === 'PUT' && call.path.includes(MIRROR_CHANNEL));
  for (const asset of plan.assets) {
    assert.ok(remote.calls.findIndex((call) => call.method === 'GET' && call.path.endsWith(`/download/v1.6.0/${asset.name}`)) < channelWrite);
  }
  assert.equal(remote.calls.at(-1).method, 'PATCH');
  assert.equal(JSON.parse(remote.calls.at(-1).body).release_status, 'latest');
  assert.match(JSON.parse(remote.calls.at(-1).body).body, /^## 安装说明[\s\S]*「更多信息」，再点「仍要运行」[\s\S]*Mirror of https:\/\/github\.com\/dptdptdpt1\/yunyan-kimi-code\/releases\/tag\//);
});

await test('rejects drafts, prereleases, invalid tags, missing digests, and corrupted local assets', async (t) => {
  const source = await fixture(t);
  for (const change of [{ draft: true }, { prerelease: true }, { tag_name: 'v1.6.0-canary' }, { assets: [{ name: '../secret' }] }]) {
    await assert.rejects(prepareMirror({ ...source.release, ...change }, source.directory));
  }
  await writeFile(join(source.directory, source.release.assets[0].name), 'changed');
  await assert.rejects(prepareMirror(source.release, source.directory), /integrity check failed/);
});

await test('rejects missing architectures and a manifest version that disagrees with the tag', async (t) => {
  const source = await fixture(t);
  const original = parse(source.contents.get('latest-mac.yml').toString());
  for (const change of [{ version: '1.7.0' }, { files: [] }, { files: original.files.filter((file) => !file.url.endsWith('-x64.zip')) }]) {
    const manifest = { ...parse(source.contents.get('latest-mac.yml').toString()), ...change };
    const data = Buffer.from(stringify(manifest));
    await writeFile(join(source.directory, 'latest-mac.yml'), data);
    const assets = source.release.assets.map((asset) => asset.name === 'latest-mac.yml' ? {
      ...asset, size: data.length, digest: `sha256:${hash(data, 'sha256', 'hex')}`,
    } : asset);
    await assert.rejects(prepareMirror({ ...source.release, assets }, source.directory), /manifest version or files|Missing installer: -x64.zip/);
  }
});

await test('does not update the channel when uploading or anonymous integrity verification fails', async (t) => {
  const source = await fixture(t);
  const plan = await prepareMirror(source.release, source.directory);
  for (const options of [{ failUpload: plan.assets[0].name }, { corruptDownload: plan.assets[0].name }, { wrongCommit: true }]) {
    const remote = transport(options);
    await assert.rejects(publishMirror(plan, { token: 'test-token', commit, request: remote.request }));
    assert.ok(!remote.calls.some((call) => call.method === 'DELETE' || call.method === 'PATCH' || (call.method === 'PUT' && call.path.includes(MIRROR_CHANNEL))));
  }
});

await test('retries transient verification failures but not integrity mismatches', async (t) => {
  const source = await fixture(t);
  const plan = await prepareMirror(source.release, source.directory);
  const name = plan.assets[0].name;
  const downloads = (remote) => remote.calls.filter((call) => call.method === 'GET' && call.path.endsWith(`/download/v1.6.0/${name}`)).length;
  const logs = [];
  const flaky = transport({ flakyDownload: { name, failures: VERIFY_ATTEMPTS - 1 } });
  await publishMirror(plan, { token: 'test-token', commit, request: flaky.request, report: (line) => logs.push(line) });
  assert.equal(downloads(flaky), VERIFY_ATTEMPTS);
  assert.ok(logs.some((line) => line.startsWith(`Retrying v1.6.0/${name} verification after:`)));
  assert.equal(flaky.calls.at(-1).method, 'PATCH');

  const exhausted = transport({ flakyDownload: { name, failures: VERIFY_ATTEMPTS } });
  await assert.rejects(publishMirror(plan, { token: 'test-token', commit, request: exhausted.request, report: () => {} }), /fetch failed/);
  assert.equal(downloads(exhausted), VERIFY_ATTEMPTS);
  assert.ok(!exhausted.calls.some((call) => call.method === 'PATCH' || (call.method === 'PUT' && call.path.includes(MIRROR_CHANNEL))));

  const corrupt = transport({ corruptDownload: name });
  await assert.rejects(publishMirror(plan, { token: 'test-token', commit, request: corrupt.request, report: () => {} }), /integrity check failed/);
  assert.equal(downloads(corrupt), 1);
});

await test('refuses mirror rollback before writing and can resume an interrupted release', async (t) => {
  const source = await fixture(t);
  const plan = await prepareMirror(source.release, source.directory);
  const newer = transport({ oldVersion: '1.7.0' });
  await assert.rejects(publishMirror(plan, { token: 'test-token', commit, request: newer.request }), /older/);
  assert.ok(newer.calls.every((call) => call.method === 'GET'));
  const remote = transport({ oldVersion: '1.5.0', existingAsset: plan.assets[0].name });
  remote.uploaded.set(`/v1.6.0/${plan.assets[0].name}`, await readFile(plan.assets[0].path));
  await publishMirror(plan, { token: 'test-token', commit, request: remote.request });
  assert.ok(!remote.calls.some((call) => call.method === 'PUT' && call.path.endsWith(plan.assets[0].name)));
  const removal = remote.calls.find((call) => call.method === 'DELETE');
  assert.ok(removal.path.endsWith(`/${MIRROR_CHANNEL}/attach_files/12`));
  assert.equal(parse(remote.uploaded.get(`/${MIRROR_CHANNEL}/latest-mac.yml`).toString()).version, '1.6.0');
});

await test('fails explicitly on missing credentials and GitCode authorization errors', async (t) => {
  const source = await fixture(t);
  const plan = await prepareMirror(source.release, source.directory);
  const remote = transport();
  await assert.rejects(publishMirror(plan, { commit, request: remote.request }), /GITCODE_TOKEN/);
  assert.equal(remote.calls.length, 0);
  await assert.rejects(publishMirror(plan, {
    token: 'test-token', commit,
    request: () => Promise.resolve(new Response(null, { status: 403 })),
  }), /GitCode GET.*HTTP 403/);
});

await test('does not mark the release latest when replacing the channel fails', async (t) => {
  const source = await fixture(t);
  const plan = await prepareMirror(source.release, source.directory);
  const remote = transport({ oldVersion: '1.5.0', failUpload: `${MIRROR_CHANNEL}/latest-mac.yml` });
  await assert.rejects(publishMirror(plan, { token: 'test-token', commit, request: remote.request }), /upload.*HTTP 503/);
  assert.ok(remote.calls.some((call) => call.method === 'DELETE'));
  assert.ok(!remote.calls.some((call) => call.method === 'PATCH'));
});

await test('connection check validates the public repository and Release API without mutations', async () => {
  const calls = [];
  const request = async (url, options) => {
    calls.push({ url, options });
    assert.equal(options.headers.Authorization, 'Bearer test-token');
    return Response.json(url.endsWith('/releases') ? [] : { full_name: 'm0_66925868/yunyan-kimi-code', public: true });
  };
  assert.deepEqual(await verifyMirrorConnection({ token: 'test-token', request }), {
    repository: 'm0_66925868/yunyan-kimi-code', releases: 0,
  });
  assert.equal(calls.length, 2);
  assert.ok(calls.every(({ options }) => options.method === 'GET' && options.redirect === 'error'));
  for (const repository of [{ full_name: 'another/repository', public: true }, { full_name: 'm0_66925868/yunyan-kimi-code', public: false }]) {
    await assert.rejects(verifyMirrorConnection({ token: 'test-token', request: async () => Response.json(repository) }), /configured public repository/);
  }
  await assert.rejects(verifyMirrorConnection({ token: 'test-token', request: async () => new Response(null, { status: 401 }) }), /HTTP 401/);
  await assert.rejects(verifyMirrorConnection({ request }), /GITCODE_TOKEN/);
});

await test('mirrors the Windows manifest and preserves installer size and SHA-512', async (t) => {
  const source = await fixture(t);
  const plan = await prepareMirror(source.release, source.directory);
  const remote = transport({ oldVersion: '1.5.0', windowsVersion: '1.5.0' });
  await publishMirror(plan, { token: 'test-token', commit, request: remote.request });
  const manifest = parse(remote.uploaded.get(`/${MIRROR_CHANNEL}/latest.yml`).toString());
  const original = parse(source.contents.get('latest.yml').toString());
  assert.equal(manifest.files[0].url, 'https://gitcode.com/m0_66925868/yunyan-kimi-code/releases/download/v1.6.0/YunyanWork-1.6.0-win-x64.exe');
  assert.equal(manifest.files[0].size, original.files[0].size);
  assert.equal(manifest.files[0].sha512, original.files[0].sha512);
  assert.equal(manifest.path, manifest.files[0].url);
  assert.ok(remote.calls.some((call) => call.method === 'DELETE' && call.path.endsWith('/attach_files/13')));
  const newer = transport({ oldVersion: '1.5.0', windowsVersion: '1.7.0' });
  await assert.rejects(publishMirror(plan, { token: 'test-token', commit, request: newer.request }), /older/);
  assert.ok(newer.calls.every((call) => call.method === 'GET'));
});

await test('rejects an incomplete or corrupt Windows release before publishing', async (t) => {
  const source = await fixture(t);
  for (const missing of ['latest.yml', 'Windows-Bash-Sources.tar', 'YunyanWork-1.6.0-win-x64.exe', 'release-history.json']) {
    const release = { ...source.release, assets: source.release.assets.filter((asset) => asset.name !== missing) };
    await assert.rejects(prepareMirror(release, source.directory), /Missing release asset|unknown installer/);
  }
  const manifest = parse(source.contents.get('latest.yml').toString());
  manifest.files[0].sha512 = 'invalid';
  const data = Buffer.from(stringify(manifest));
  await writeFile(join(source.directory, 'latest.yml'), data);
  const assets = source.release.assets.map((asset) => asset.name === 'latest.yml' ? {
    ...asset, size: data.length, digest: `sha256:${hash(data, 'sha256', 'hex')}`,
  } : asset);
  await assert.rejects(prepareMirror({ ...source.release, assets }, source.directory), /integrity check failed/);
});

await test('large transfer check uploads original bytes, verifies anonymously, and removes only its temporary attachment', async (t) => {
  const source = await fixture(t);
  const plan = await prepareMirror(source.release, source.directory);
  const remote = transport({ transferCheck: true });
  const reports = [];
  await checkMirrorTransfer(plan, { token: 'test-token', checkId: '123-1', request: remote.request, report: (line) => reports.push(line) });
  const upload = remote.calls.find((call) => call.method === 'PUT');
  assert.ok(upload.path.endsWith('/transfer-check-123-1-Windows-Bash-Sources.tar'));
  assert.deepEqual(Buffer.from(await upload.body.arrayBuffer()), source.contents.get('Windows-Bash-Sources.tar'));
  assert.ok(remote.calls.some((call) => call.method === 'GET' && call.path.includes('/download/desktop-updates/transfer-check-123-1-')));
  assert.equal(remote.calls.at(-1).method, 'DELETE');
  assert.equal(remote.uploaded.size, 0);
  assert.ok(remote.calls.every((call) => call.method !== 'POST' && call.method !== 'PATCH'));
  assert.ok(remote.calls.every((call) => !call.path.endsWith('.yml')));
  assert.ok(reports.some((line) => /^Upload .*completed in/.test(line)));
  assert.ok(reports.some((line) => /^Verify .*completed in/.test(line)));
});

await test('large transfer check reports integrity failures and cleans up without touching update manifests', async (t) => {
  const source = await fixture(t);
  const plan = await prepareMirror(source.release, source.directory);
  const remote = transport({ transferCheck: true, corruptDownload: 'Windows-Bash-Sources.tar' });
  const reports = [];
  await assert.rejects(checkMirrorTransfer(plan, {
    token: 'test-token', checkId: '123-2', request: remote.request, report: (line) => reports.push(line),
  }), /Verify .*failed after .*integrity check failed/);
  assert.equal(remote.calls.at(-1).method, 'DELETE');
  assert.equal(remote.uploaded.size, 0);
  assert.ok(!reports.some((line) => /^Verify .*completed in/.test(line)));
  assert.ok(remote.calls.every((call) => !call.path.endsWith('.yml')));
});
