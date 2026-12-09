import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { curlUpload, traceNodeUpload } from './diagnose-yunyan-transfer.mjs';

await test('traces real fetch body transmission without disclosing request credentials', async (t) => {
  const bytes = Buffer.alloc(128 * 1024, 7);
  let received;
  const server = createServer((request, response) => {
    const chunks = [];
    request.on('data', (chunk) => chunks.push(chunk));
    request.once('end', () => {
      received = Buffer.concat(chunks);
      response.writeHead(200);
      response.end('accepted');
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const reports = [];
  const response = await traceNodeUpload(`http://127.0.0.1:${server.address().port}/upload?signature=private-value`, {
    method: 'PUT', body: new Blob([bytes]), headers: { Authorization: 'Bearer private-token' },
  }, { report: (line) => reports.push(line) });
  assert.equal(await response.text(), 'accepted');
  assert.deepEqual(received, bytes);
  const metrics = JSON.parse(reports.at(-1));
  assert.equal(metrics.sentBytes, bytes.length);
  assert.equal(metrics.bodySent, true);
  assert.equal(metrics.responseStatus, 200);
  assert.ok(metrics.socketBytesWritten >= bytes.length);
  assert.ok(!reports.join('').includes('private-'));
});

await test('curl uses a private config, sanitizes metrics, and removes its config after success or failure', async () => {
  for (const fail of [false, true]) {
    let config;
    const reports = [];
    const operation = curlUpload('https://upload.example.test/file?signature=private-value', {
      headers: { 'X-Upload-Token': 'private-token' },
    }, '/tmp/source.tar', {
      report: (line) => reports.push(line),
      run: async (command, args) => {
        assert.equal(command, 'curl');
        assert.equal(args[0], '--config');
        assert.ok(!args.join('').includes('private-'));
        config = args[1];
        const content = await readFile(config, 'utf8');
        assert.ok(content.includes('private-token'));
        assert.ok(content.includes('private-value'));
        if (process.platform !== 'win32') assert.equal((await stat(config)).mode & 0o777, 0o600);
        const stdout = JSON.stringify({ http_code: fail ? 0 : 200, size_upload: 1024, time_total: 1, speed_upload: 1024, exitcode: fail ? 28 : 0, url_effective: 'https://upload.example.test/?signature=private-value' });
        if (fail) throw Object.assign(new Error('curl timed out'), { stdout, code: 28 });
        return { stdout };
      },
    });
    if (fail) await assert.rejects(operation, /exit code 28/);
    else assert.equal((await operation).status, 200);
    await assert.rejects(stat(config), { code: 'ENOENT' });
    assert.equal(JSON.parse(reports.at(-1)).sentBytes, 1024);
    assert.ok(!reports.join('').includes('private-'));
  }
});
