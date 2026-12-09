import { createHash } from 'node:crypto';
import { createReadStream, constants } from 'node:fs';
import { access, chmod, mkdir, mkdtemp, open, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';

const exec = promisify(execFile);

export interface MacUpdatePlan {
  target: string;
  candidate: string;
  directory: string;
  cdhash: string;
  resultFile: string;
}

async function codeHash(path: string): Promise<string> {
  await exec('/usr/bin/codesign', ['--verify', '--deep', '--strict', path]);
  const { stderr } = await exec('/usr/bin/codesign', ['-dv', '--verbose=4', path]);
  const hash = stderr.match(/^CDHash=([a-f0-9]+)$/m)?.[1];
  if (hash === undefined) throw new Error('Cannot verify the application code hash');
  return hash;
}

export async function prepareMacUpdate(input: {
  archive: string;
  sha512: string;
  version: string;
  arch: string;
  target: string;
  resultFile: string;
}): Promise<MacUpdatePlan> {
  const target = await realpath(input.target);
  if (!target.endsWith('.app') || target.includes('/AppTranslocation/') || target.startsWith('/Volumes/')) {
    throw new Error('Move the app to a writable Applications folder before updating');
  }
  await access(dirname(target), constants.W_OK);
  await access(target, constants.W_OK);
  const hash = createHash('sha512');
  for await (const chunk of createReadStream(input.archive)) {
    if (!Buffer.isBuffer(chunk)) throw new Error('Invalid update archive stream');
    hash.update(chunk);
  }
  if (hash.digest('base64') !== input.sha512) throw new Error('Update archive checksum mismatch');
  const directory = await mkdtemp(join(dirname(target), '.yunyan-update-'));
  await chmod(directory, 0o700);
  try {
    const unpacked = join(directory, 'unpacked');
    await mkdir(unpacked);
    await exec('/usr/bin/ditto', ['-x', '-k', '--noacl', '--noextattr', input.archive, unpacked], { timeout: 120_000 });
    const entries = await readdir(unpacked);
    const apps = entries.filter((entry) => entry.endsWith('.app'));
    if (apps.length !== 1) throw new Error('Expected one application in the update archive');
    const candidate = join(unpacked, apps[0]!);
    if (await realpath(candidate) !== candidate) throw new Error('Update application cannot be a symbolic link');
    const plist = join(candidate, 'Contents', 'Info.plist');
    const property = async (path: string, key: string): Promise<string> =>
      (await exec('/usr/libexec/PlistBuddy', ['-c', `Print :${key}`, path])).stdout.trim();
    const bundleId = await property(join(target, 'Contents', 'Info.plist'), 'CFBundleIdentifier');
    if (bundleId !== 'com.yunyan.work.desktop' || await property(plist, 'CFBundleIdentifier') !== bundleId) {
      throw new Error('Update application identifier mismatch');
    }
    if (await property(plist, 'CFBundleShortVersionString') !== input.version) throw new Error('Update version mismatch');
    const executable = await property(plist, 'CFBundleExecutable');
    if (!executable || executable.includes('/') || executable.includes('\\')) throw new Error('Invalid application executable');
    const description = (await exec('/usr/bin/file', ['-b', join(candidate, 'Contents', 'MacOS', executable)])).stdout;
    const architecture = input.arch === 'arm64' ? 'arm64' : input.arch === 'x64' ? 'x86_64' : null;
    if (architecture === null || !description.includes(architecture)) throw new Error('Update architecture mismatch');
    await mkdir(dirname(input.resultFile), { recursive: true });
    return { target, candidate, directory, cdhash: await codeHash(candidate), resultFile: input.resultFile };
  } catch (error) {
    await rm(directory, { recursive: true, force: true });
    throw error;
  }
}

const INSTALL_SCRIPT = String.raw`set -eu
target="$1"
candidate="$2"
work="$3"
expected="$4"
parent="$5"
result="$6"
backup="$work/previous.app"
moved=0
complete=0
failed() {
  code=$?
  trap - EXIT
  if [ "$complete" = 1 ]; then exit 0; fi
  set +e
  restored=1
  if [ "$moved" = 1 ] && [ -d "$backup" ]; then
    if [ -e "$target" ]; then /bin/mv "$target" "$work/failed.app" || restored=0; fi
    if [ "$restored" = 1 ]; then /bin/mv "$backup" "$target" || restored=0; fi
  fi
  printf 'Update installation failed (exit %s, restored %s). See %s/install.log\n' "$code" "$restored" "$work" > "$result" || printf 'Cannot persist update failure\n' >&2
  if [ "$restored" = 1 ] && ! /bin/kill -0 "$parent" 2>/dev/null && [ -d "$target" ]; then /usr/bin/open -n "$target"; fi
  exit 1
}
trap failed EXIT
verify() {
  /usr/bin/codesign --verify --deep --strict "$1"
  actual=$(/usr/bin/codesign -dv --verbose=4 "$1" 2>&1 | /usr/bin/sed -n 's/^CDHash=//p')
  [ "$actual" = "$expected" ]
}
verify "$candidate"
[ -w "$target" ] && [ -w "$(/usr/bin/dirname "$target")" ]
[ ! -e "$backup" ]
printf 'READY\n'
count=0
while /bin/kill -0 "$parent" 2>/dev/null; do
  count=$((count + 1))
  [ "$count" -lt 120 ]
  /bin/sleep 1
done
verify "$candidate"
/bin/mv "$target" "$backup"
moved=1
/bin/mv "$candidate" "$target"
verify "$target"
printf 'success\n' > "$result"
/usr/bin/open -n "$target"
complete=1
`;

export async function launchMacUpdate(plan: MacUpdatePlan): Promise<void> {
  if (await codeHash(plan.candidate) !== plan.cdhash) throw new Error('Prepared update was modified');
  await access(plan.target, constants.W_OK);
  await access(dirname(plan.target), constants.W_OK);
  const script = join(plan.directory, 'install.sh');
  await writeFile(script, INSTALL_SCRIPT, { mode: 0o700 });
  const log = await open(join(plan.directory, 'install.log'), 'a', 0o600);
  try {
    await new Promise<void>((resolve, reject) => {
      const child = spawn('/bin/bash', [script, plan.target, plan.candidate, plan.directory, plan.cdhash, String(process.pid), plan.resultFile], {
        detached: true,
        stdio: ['ignore', 'pipe', log.fd],
      });
      let output = '';
      const timer = setTimeout(() => {
        child.kill();
        reject(new Error('Update installer did not become ready'));
      }, 30_000);
      child.once('error', (error) => { clearTimeout(timer); reject(error); });
      child.once('exit', (code) => { clearTimeout(timer); reject(new Error(`Update installer exited before handoff (${code})`)); });
      child.stdout!.on('data', (data: Buffer) => {
        output += data.toString();
        if (output.includes('READY\n')) {
          clearTimeout(timer);
          child.stdout!.destroy();
          child.unref();
          resolve();
        }
      });
    });
  } finally {
    await log.close();
  }
}

export async function takeMacUpdateFailure(resultFile: string): Promise<string | null> {
  try {
    const message = await readFile(resultFile, 'utf8');
    await rm(resultFile);
    return message.trim() === 'success' ? null : message;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}
