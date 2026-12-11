import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildReleaseHistory } from './build-yunyan-release-history.mjs';

const notes = (version) => ({ version, zh: `### 修复\n\n- ${version} 中文\n`, en: `### Fixes\n\n- ${version} English\n` });

await test('lists every published release newest first with trimmed notes', () => {
  const history = JSON.parse(buildReleaseHistory([notes('1.6.1'), notes('1.6.10'), notes('1.6.2')], notes('1.7.0')));
  assert.deepEqual(history.versions.map((entry) => entry.version), ['1.7.0', '1.6.10', '1.6.2', '1.6.1']);
  assert.equal(history.versions[0].zh, '### 修复\n\n- 1.7.0 中文');
});

await test('rejects empty notes, duplicates, prereleases and releases newer than the current one', () => {
  assert.throws(() => buildReleaseHistory([{ ...notes('1.6.1'), en: ' ' }], notes('1.6.2')), /1\.6\.1 has empty en notes/);
  assert.throws(() => buildReleaseHistory([notes('1.6.1'), notes('1.6.1')], notes('1.6.2')), /Duplicate/);
  assert.throws(() => buildReleaseHistory([notes('1.6.1-canary.1')], notes('1.6.2')), /Invalid release history version/);
  assert.throws(() => buildReleaseHistory([notes('1.6.3')], notes('1.6.2')), /not older than 1\.6\.2/);
});
