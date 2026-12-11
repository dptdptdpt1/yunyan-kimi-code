import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

export const RELEASE_HISTORY_FILE = 'release-history.json';

const STABLE_VERSION = /^\d+\.\d+\.\d+$/;
const run = promisify(execFile);

function compare(left, right) {
  const a = left.split('.').map(Number);
  const b = right.split('.').map(Number);
  for (let index = 0; index < 3; index += 1) {
    if (a[index] !== b[index]) return a[index] - b[index];
  }
  return 0;
}

function assertEntry(entry) {
  if (typeof entry?.version !== 'string' || !STABLE_VERSION.test(entry.version)) {
    throw new Error(`Invalid release history version: ${String(entry?.version)}`);
  }
  for (const lang of ['zh', 'en']) {
    if (typeof entry[lang] !== 'string' || !entry[lang].trim()) {
      throw new Error(`Release ${entry.version} has empty ${lang} notes`);
    }
  }
}

export function buildReleaseHistory(previous, current) {
  const entries = [...previous, current];
  const seen = new Set();
  for (const entry of entries) {
    assertEntry(entry);
    if (seen.has(entry.version)) throw new Error(`Duplicate release history version: ${entry.version}`);
    seen.add(entry.version);
  }
  const older = previous.filter((entry) => compare(entry.version, current.version) >= 0);
  if (older.length) throw new Error(`Published release ${older[0].version} is not older than ${current.version}`);
  const versions = entries
    .map(({ version, zh, en }) => ({ version, zh: zh.trim(), en: en.trim() }))
    .toSorted((left, right) => compare(right.version, left.version));
  return `${JSON.stringify({ versions }, null, 2)}\n`;
}

async function readNotes(directory) {
  return {
    zh: await readFile(join(directory, 'changelog.zh.md'), 'utf8'),
    en: await readFile(join(directory, 'changelog.en.md'), 'utf8'),
  };
}

async function publishedReleases(repo) {
  const { stdout } = await run('gh', [
    'release', 'list', '--repo', repo, '--exclude-drafts', '--exclude-pre-releases', '--limit', '1000', '--json', 'tagName',
  ]);
  const releases = JSON.parse(stdout);
  if (!Array.isArray(releases)) throw new Error('gh release list returned an invalid response');
  return releases
    .map((release) => release.tagName)
    .filter((tag) => typeof tag === 'string' && /^v\d+\.\d+\.\d+$/.test(tag))
    .map((tag) => tag.slice(1));
}

async function downloadNotes(repo, version, root) {
  const directory = join(root, version);
  await run('gh', [
    'release', 'download', `v${version}`, '--repo', repo, '--dir', directory,
    '--pattern', 'changelog.zh.md', '--pattern', 'changelog.en.md',
  ]);
  return { version, ...await readNotes(directory) };
}

async function main([directory, version, repo]) {
  if (!directory || !version || !repo) {
    throw new Error('Usage: build-yunyan-release-history.mjs <release-dir> <version> <owner/repo>');
  }
  const root = await mkdtemp(join(tmpdir(), 'yunyan-history-'));
  try {
    const versions = (await publishedReleases(repo)).filter((item) => item !== version);
    const previous = [];
    for (const item of versions) previous.push(await downloadNotes(repo, item, root));
    const history = buildReleaseHistory(previous, { version, ...await readNotes(directory) });
    await writeFile(join(directory, RELEASE_HISTORY_FILE), history);
    console.log(`Wrote ${RELEASE_HISTORY_FILE} with ${previous.length + 1} releases`);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  await main(process.argv.slice(2));
}
