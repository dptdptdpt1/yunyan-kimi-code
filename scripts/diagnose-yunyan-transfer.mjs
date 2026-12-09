import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { subscribe, unsubscribe } from 'node:diagnostics_channel';
import { mkdtemp, open, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { checkMirrorTransfer, prepareMirror } from './mirror-yunyan-release.mjs';

export async function traceNodeUpload(input, options, { report = console.log, timeoutSeconds = 120 } = {}) {
  const url = new URL(input);
  const started = Date.now();
  const state = { client: 'node', host: url.hostname, sentBytes: 0, bodySent: false };
  let socket;
  let initialSocketBytes = 0;
  const matches = (request) => request.method === 'PUT' && String(request.origin) === url.origin && request.path === `${url.pathname}${url.search}`;
  const subscriptions = [
    ['undici:client:sendHeaders', (event) => {
      if (!matches(event.request)) return;
      socket = event.socket;
      initialSocketBytes = socket.bytesWritten;
      state.httpVersion = socket.alpnProtocol || 'http/1.1';
    }],
    ['undici:request:bodyChunkSent', ({ request, chunk }) => {
      if (matches(request)) state.sentBytes += chunk.byteLength;
    }],
    ['undici:request:bodySent', ({ request }) => {
      if (matches(request)) state.bodySent = true;
    }],
    ['undici:request:headers', ({ request, response }) => {
      if (matches(request)) state.responseStatus = response.statusCode;
    }],
  ];
  const snapshot = () => report(JSON.stringify({ ...state, socketBytesWritten: socket ? socket.bytesWritten - initialSocketBytes : 0, seconds: Number(((Date.now() - started) / 1000).toFixed(1)) }));
  for (const [name, listener] of subscriptions) subscribe(name, listener);
  const progress = setInterval(snapshot, 10_000);
  try {
    return await fetch(input, { ...options, signal: AbortSignal.timeout(timeoutSeconds * 1000) });
  } finally {
    clearInterval(progress);
    snapshot();
    for (const [name, listener] of subscriptions) unsubscribe(name, listener);
  }
}

export async function curlUpload(input, options, path, { report = console.log, timeoutSeconds = 120, run = promisify(execFile) } = {}) {
  const url = new URL(input);
  if (url.protocol !== 'https:') throw new Error('curl upload requires HTTPS');
  const headers = new Headers(options.headers);
  const directory = await mkdtemp(join(tmpdir(), 'yunyan-curl-'));
  const config = join(directory, 'request.conf');
  const configuration = [
    'silent', 'show-error', 'proto = "=https"',
    `url = ${JSON.stringify(url.href)}`,
    `upload-file = ${JSON.stringify(path)}`,
    `max-time = ${timeoutSeconds}`,
    'output = "/dev/null"',
    'write-out = "%{json}"',
    ...[...headers].map(([name, value]) => `header = ${JSON.stringify(`${name}: ${value}`)}`),
  ].join('\n');
  try {
    await writeFile(config, configuration, { mode: 0o600 });
    let stdout;
    let failure;
    try {
      ({ stdout } = await run('curl', ['--config', config], { timeout: (timeoutSeconds + 10) * 1000, maxBuffer: 1024 * 1024 }));
    } catch (error) {
      stdout = error.stdout;
      failure = error;
    }
    if (!stdout) throw new Error('curl did not return transfer metrics', { cause: failure });
    let metrics;
    try {
      metrics = JSON.parse(stdout);
    } catch (error) {
      throw new Error('curl returned invalid transfer metrics', { cause: error });
    }
    report(JSON.stringify({ client: 'curl', host: url.hostname, sentBytes: metrics.size_upload, seconds: metrics.time_total, uploadBytesPerSecond: metrics.speed_upload, responseStatus: metrics.http_code, httpVersion: metrics.http_version, dnsSeconds: metrics.time_namelookup, connectSeconds: metrics.time_connect, tlsSeconds: metrics.time_appconnect, firstResponseSeconds: metrics.time_starttransfer, exitCode: metrics.exitcode }));
    if (failure) throw new Error(`curl upload failed with exit code ${failure.code}`, { cause: failure });
    return new Response(null, { status: metrics.http_code });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

export async function diagnoseMirrorTransfer(plan, { token, checkId, report = console.log }) {
  const source = plan.assets.toSorted((a, b) => b.size - a.size)[0];
  const directory = await mkdtemp(join(tmpdir(), 'yunyan-transfer-samples-'));
  const failures = [];
  try {
    for (const mib of [1, 16]) {
      const bytes = Buffer.alloc(Math.min(source.size, mib * 1024 * 1024));
      const file = await open(source.path, 'r');
      try {
        const { bytesRead } = await file.read(bytes, 0, bytes.length, 0);
        if (bytesRead !== bytes.length) throw new Error('Incomplete transfer sample');
      } finally {
        await file.close();
      }
      for (const client of ['node', 'curl']) {
        const name = `sample-${client}-${mib}MiB.tar`;
        const path = join(directory, name);
        await writeFile(path, bytes);
        const asset = { name, path, size: bytes.length, digest: createHash('sha256').update(bytes).digest('base64') };
        const request = (input, options) => options?.method === 'PUT'
          ? client === 'node' ? traceNodeUpload(input, options, { report }) : curlUpload(input, options, path, { report })
          : fetch(input, options);
        try {
          await checkMirrorTransfer({ ...plan, assets: [asset] }, { token, checkId, request, report });
          report(`Sample passed: ${client} ${mib} MiB`);
        } catch (error) {
          report(`Sample failed: ${client} ${mib} MiB: ${error.message}`);
          failures.push(error);
        }
      }
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
  if (failures.length) throw new AggregateError(failures, `${failures.length} transfer sample(s) failed`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [releaseFile, directory, checkId] = process.argv.slice(2);
    if (!releaseFile || !directory || !checkId) throw new Error('Usage: node scripts/diagnose-yunyan-transfer.mjs <release.json> <asset-directory> <run-id>-<attempt>');
    console.log(`Node ${process.version}, Undici ${process.versions.undici}`);
    const plan = await prepareMirror(JSON.parse(await readFile(releaseFile, 'utf8')), directory);
    await diagnoseMirrorTransfer(plan, { token: process.env.GITCODE_TOKEN, checkId });
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
