import { createHash } from 'node:crypto';
import { createReadStream, openAsBlob } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parse, stringify } from 'yaml';

export const MIRROR_REPOSITORY = 'm0_66925868/yunyan-kimi-code';
export const MIRROR_CHANNEL = 'desktop-updates';
const STABLE_VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const DOWNLOAD_BASE = `https://gitcode.com/${MIRROR_REPOSITORY}/releases/download/`;

async function checksum(stream, algorithm) {
  const hash = createHash(algorithm);
  let size = 0;
  for await (const chunk of stream) {
    size += chunk.length;
    hash.update(chunk);
  }
  return { digest: hash.digest('base64'), size };
}

export async function prepareMirror(release, directory) {
  const version = release.tag_name?.slice(1);
  if (release.draft !== false || release.prerelease !== false ||
      !release.tag_name?.startsWith('v') || !STABLE_VERSION.test(version)) {
    throw new Error('Only published stable v<version> releases can be mirrored');
  }
  if (!Array.isArray(release.assets) || release.assets.length === 0) {
    throw new Error('Release has no assets');
  }
  const assets = new Map();
  for (const asset of release.assets) {
    if (typeof asset.name !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(asset.name) ||
        assets.has(asset.name) || !/^sha256:[a-f0-9]{64}$/.test(asset.digest)) {
      throw new Error('Release contains an invalid name, duplicate asset, or missing SHA-256 digest');
    }
    const path = join(directory, asset.name);
    const actual = await checksum(createReadStream(path), 'sha256');
    const expected = Buffer.from(asset.digest.slice(7), 'hex').toString('base64');
    if (actual.digest !== expected || actual.size !== asset.size) {
      throw new Error(`GitHub asset integrity check failed: ${asset.name}`);
    }
    assets.set(asset.name, { ...actual, name: asset.name, path });
  }
  for (const required of ['latest-mac.yml', 'latest.yml', 'Windows-Bash-Sources.tar', 'changelog.zh.md', 'changelog.en.md', 'release-history.json']) {
    if (!assets.has(required)) throw new Error(`Missing release asset: ${required}`);
  }
  const manifests = [];
  for (const name of ['latest-mac.yml', 'latest.yml']) {
    const manifest = parse(await readFile(assets.get(name).path, 'utf8'));
    if (manifest.version !== version || !Array.isArray(manifest.files) || manifest.files.length === 0) {
      throw new Error(`Update manifest version or files do not match the release: ${name}`);
    }
    const mac = name === 'latest-mac.yml';
    for (const file of manifest.files) {
      const asset = assets.get(file.url);
      if (!asset || !(mac ? /\.(zip|dmg)$/ : /-win-x64\.exe$/).test(file.url)) {
        throw new Error(`Manifest references an unknown installer: ${name}`);
      }
      const actual = await checksum(createReadStream(asset.path), 'sha512');
      if (actual.digest !== file.sha512 || actual.size !== file.size) {
        throw new Error(`Update manifest integrity check failed: ${file.url}`);
      }
    }
    const suffixes = mac ? ['-arm64.zip', '-arm64.dmg', '-x64.zip', '-x64.dmg'] : ['-win-x64.exe'];
    for (const suffix of suffixes) {
      if (!manifest.files.some((file) => file.url.endsWith(suffix))) {
        throw new Error(`Missing installer: ${suffix}`);
      }
    }
    const legacyFile = manifest.files.find((file) => file.url === manifest.path);
    if (!legacyFile || legacyFile.sha512 !== manifest.sha512) {
      throw new Error('Update manifest legacy path or checksum does not match files');
    }
    const base = `${DOWNLOAD_BASE}${encodeURIComponent(release.tag_name)}/`;
    manifest.path = `${base}${encodeURIComponent(manifest.path)}`;
    manifest.files = manifest.files.map((file) => ({ ...file, url: `${base}${encodeURIComponent(file.url)}` }));
    manifests.push({ name, content: stringify(manifest) });
  }
  return { tag: release.tag_name, version, assets: [...assets.values()], manifests };
}

function gitcodeApi(token, request) {
  if (!token) throw new Error('Missing repository secret: GITCODE_TOKEN');
  const apiBase = `https://api.gitcode.com/api/v5/repos/${MIRROR_REPOSITORY}`;
  return async (method, path, body, allowMissing = false) => {
    const response = await request(`${apiBase}${path}`, {
      method, redirect: 'error', signal: AbortSignal.timeout(60_000),
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (allowMissing && response.status === 404) return null;
    if (!response.ok) throw new Error(`GitCode ${method} ${path.split('?')[0]}: HTTP ${response.status}`);
    return response.status === 204 ? null : response.json();
  };
}

export async function verifyMirrorConnection({ token, request = fetch }) {
  const api = gitcodeApi(token, request);
  const repository = await api('GET', '');
  if (repository.full_name !== MIRROR_REPOSITORY || ![true, 1].includes(repository.public)) {
    throw new Error('GitCode mirror must be the configured public repository');
  }
  const releases = await api('GET', '/releases');
  if (!Array.isArray(releases)) throw new Error('Invalid GitCode releases response');
  return { repository: repository.full_name, releases: releases.length };
}

export const TRANSFER_TIMEOUT_MS = 30 * 60_000;
export const VERIFY_ATTEMPTS = 3;

class MirrorIntegrityError extends Error {}

async function measureTransfer(label, size, operation, report) {
  const started = Date.now();
  const elapsed = () => ((Date.now() - started) / 1000).toFixed(1);
  report(`${label}: started (${size} bytes)`);
  const progress = setInterval(() => report(`${label}: still running after ${elapsed()}s`), 30_000);
  try {
    const result = await operation();
    report(`${label}: completed in ${elapsed()}s`);
    return result;
  } catch (error) {
    throw new Error(`${label}: failed after ${elapsed()}s (${error.name}${error.cause?.code ? `, ${error.cause.code}` : ''}): ${error.message}`, { cause: error });
  } finally {
    clearInterval(progress);
  }
}

function mirrorTransfers(api, request, report) {
  const releasePath = (tag) => `/releases/${encodeURIComponent(tag)}`;
  async function upload(tag, name, body) {
    const target = await api('GET', `${releasePath(tag)}/upload_url?file_name=${encodeURIComponent(name)}`);
    const url = new URL(target.url);
    if (url.protocol !== 'https:' || url.username || url.password || !target.headers) {
      throw new Error('Invalid GitCode upload target');
    }
    await measureTransfer(`Upload ${tag}/${name}`, body.size ?? body.length, async () => {
      const response = await request(url, {
        method: 'PUT', redirect: 'error', headers: target.headers, body,
        signal: AbortSignal.timeout(TRANSFER_TIMEOUT_MS),
      });
      if (!response.ok) throw new Error(`GitCode upload ${name}: HTTP ${response.status}`);
    }, report);
  }
  async function verifyOnce(tag, asset, attempt) {
    const label = `Verify ${tag}/${asset.name}${attempt > 1 ? ` (attempt ${attempt}/${VERIFY_ATTEMPTS})` : ''}`;
    await measureTransfer(label, asset.size, async () => {
      const response = await request(`${DOWNLOAD_BASE}${encodeURIComponent(tag)}/${encodeURIComponent(asset.name)}`, {
        signal: AbortSignal.timeout(TRANSFER_TIMEOUT_MS),
      });
      if (!response.ok || !response.body) throw new Error(`Mirror download ${asset.name}: HTTP ${response.status}`);
      const actual = await checksum(response.body, 'sha256');
      if (actual.digest !== asset.digest || actual.size !== asset.size) {
        throw new MirrorIntegrityError(`Mirror download integrity check failed: ${asset.name}`);
      }
    }, report);
  }
  async function verify(tag, asset) {
    for (let attempt = 1; ; attempt += 1) {
      try {
        await verifyOnce(tag, asset, attempt);
        return;
      } catch (error) {
        if (error.cause instanceof MirrorIntegrityError || attempt >= VERIFY_ATTEMPTS) throw error;
        report(`Retrying ${tag}/${asset.name} verification after: ${error.message}`);
      }
    }
  }
  return { upload, verify };
}

export async function checkMirrorTransfer(plan, { token, checkId, request = fetch, report = console.log }) {
  if (!/^[0-9]+-[0-9]+$/.test(checkId)) throw new Error('Transfer check requires a run ID and attempt');
  const asset = plan.assets.filter((entry) => /\.(tar|dmg|zip|exe)$/.test(entry.name)).toSorted((a, b) => b.size - a.size)[0];
  if (!asset) throw new Error('Transfer check requires a release package');
  const api = gitcodeApi(token, request);
  const channelPath = `/releases/tags/${MIRROR_CHANNEL}`;
  const channel = await api('GET', channelPath);
  const name = `transfer-check-${checkId}-${asset.name}`;
  if (channel.assets?.some((entry) => entry.name === name)) throw new Error('Transfer check attachment already exists');
  const { upload, verify } = mirrorTransfers(api, request, report);
  let failure;
  try {
    await upload(MIRROR_CHANNEL, name, await openAsBlob(asset.path));
    await verify(MIRROR_CHANNEL, { ...asset, name });
  } catch (error) {
    failure = error;
  }
  try {
    const updated = await api('GET', channelPath);
    const attachment = updated.assets?.find((entry) => entry.name === name);
    if (!attachment && !failure) throw new Error('Cannot find the completed transfer check attachment for cleanup');
    if (attachment) {
      if (!Number.isSafeInteger(attachment.id)) throw new Error('Invalid transfer check attachment ID');
      await api('DELETE', `/releases/${MIRROR_CHANNEL}/attach_files/${attachment.id}`);
      report(`Removed temporary transfer check: ${name}`);
    }
  } catch (error) {
    if (failure) throw new AggregateError([failure, error], `${failure.message}; transfer check cleanup failed: ${error.message}`, { cause: error });
    throw error;
  }
  if (failure) throw new Error(failure.message, { cause: failure });
}

export async function publishMirror(plan, { token, commit, request = fetch, report = console.log }) {
  const api = gitcodeApi(token, request);
  if (!/^[a-f0-9]{40}$/.test(commit)) throw new Error('Missing source release commit');
  const releasePath = (tag) => `/releases/${encodeURIComponent(tag)}`;
  const channel = await api('GET', `/releases/tags/${MIRROR_CHANNEL}`, undefined, true);
  const oldManifests = (channel?.assets ?? []).filter((asset) => plan.manifests.some((manifest) => manifest.name === asset.name));
  for (const oldManifest of oldManifests) {
    const response = await request(`${DOWNLOAD_BASE}${MIRROR_CHANNEL}/${oldManifest.name}`, {
      signal: AbortSignal.timeout(60_000),
    });
    if (!response.ok) throw new Error(`Cannot read current mirror channel: HTTP ${response.status}`);
    const oldVersion = parse(await response.text()).version;
    if (!STABLE_VERSION.test(oldVersion)) throw new Error('Invalid current mirror version');
    const current = oldVersion.split('.').map(BigInt);
    const next = plan.version.split('.').map(BigInt);
    const difference = current.findIndex((value, index) => value !== next[index]);
    if (difference >= 0 && current[difference] > next[difference]) {
      throw new Error(`Refusing to replace mirror ${oldVersion} with older ${plan.version}`);
    }
  }
  let release = await api('GET', `/releases/tags/${encodeURIComponent(plan.tag)}`, undefined, true);
  const guide = await readFile(new URL('./yunyan-install-guide.zh.md', import.meta.url), 'utf8');
  const details = { name: `Yunyan Work ${plan.version}`, body: `${guide.trim()}\n\nMirror of https://github.com/dptdptdpt1/yunyan-kimi-code/releases/tag/${plan.tag}` };
  if (!release) {
    release = await api('POST', '/releases', {
      ...details, tag_name: plan.tag, target_commitish: commit, release_status: 'pre',
    });
  }
  if (release.target_commitish !== commit) throw new Error('GitCode release points to a different source commit');
  const { upload, verify } = mirrorTransfers(api, request, report);
  for (const asset of plan.assets) {
    const existing = release.assets?.find((entry) => entry.name === asset.name);
    if (!existing) await upload(plan.tag, asset.name, await openAsBlob(asset.path));
    await verify(plan.tag, asset);
  }
  if (!channel) {
    await api('POST', '/releases', {
      tag_name: MIRROR_CHANNEL, target_commitish: commit, name: 'Yunyan Work update channel',
      body: 'Update metadata for macOS and Windows stable releases.', release_status: 'pre',
    });
  }
  for (const manifest of plan.manifests) {
    const oldManifest = oldManifests.find((asset) => asset.name === manifest.name);
    if (oldManifest) {
      if (!Number.isSafeInteger(oldManifest.id)) throw new Error('Invalid channel attachment ID');
      await api('DELETE', `${releasePath(MIRROR_CHANNEL)}/attach_files/${oldManifest.id}`);
    }
    const data = Buffer.from(manifest.content);
    await upload(MIRROR_CHANNEL, manifest.name, data);
    await verify(MIRROR_CHANNEL, {
      name: manifest.name, size: data.length, digest: createHash('sha256').update(data).digest('base64'),
    });
  }
  await api('PATCH', releasePath(plan.tag), { ...details, release_status: 'latest' });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [releaseFile, directory, mode, checkId] = process.argv.slice(2);
    if (releaseFile === '--check-connection' && directory === undefined) {
      const result = await verifyMirrorConnection({ token: process.env.GITCODE_TOKEN });
      console.log(`Connected to ${result.repository}: ${result.releases} releases; no files published`);
    } else {
      if (!releaseFile || !directory || (mode !== undefined && mode !== '--validate' && mode !== '--check-transfer')) {
        throw new Error('Usage: node scripts/mirror-yunyan-release.mjs <release.json> <asset-directory> [--validate | --check-transfer <run-id>-<attempt>]');
      }
      if (!(await stat(directory)).isDirectory()) throw new Error('Asset directory is required');
      const plan = await prepareMirror(JSON.parse(await readFile(releaseFile, 'utf8')), directory);
      if (mode === '--check-transfer') {
        await checkMirrorTransfer(plan, { token: process.env.GITCODE_TOKEN, checkId });
      } else if (mode !== '--validate') {
        await publishMirror(plan, { token: process.env.GITCODE_TOKEN, commit: process.env.RELEASE_COMMIT });
      }
      console.log(`${mode === '--validate' ? 'Validated' : mode === '--check-transfer' ? 'Transfer checked' : 'Mirrored'} ${plan.tag}: ${plan.assets.length} assets`);
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
