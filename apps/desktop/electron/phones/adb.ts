import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

/** Google's licence does not allow adb to be shipped with other programs, so an installed copy is used. */
export function findAdb(environment: NodeJS.ProcessEnv = process.env): string | null {
  const roots = [environment.ANDROID_HOME, environment.ANDROID_SDK_ROOT, environment.LOCALAPPDATA && join(environment.LOCALAPPDATA, 'Android', 'Sdk'), environment.USERPROFILE && join(environment.USERPROFILE, 'Android', 'Sdk')];
  const candidates = [...roots.flatMap((r) => (r ? [join(r, 'platform-tools', 'adb.exe')] : [])), ...(environment.PATH ?? '').split(';').filter(Boolean).map((d) => join(d, 'adb.exe'))];
  return candidates.find((c) => existsSync(c)) ?? null;
}

const run = (adb: string, args: string[]): Promise<string> => new Promise((resolve, reject) => {
  execFile(adb, args, { timeout: 15_000, windowsHide: true }, (error, stdout, stderr) => { if (error) reject(new Error(stderr.trim() || error.message)); else resolve(stdout); });
});

export interface AdbDevice { serial: string; state: string; model: string }
export function parseDevices(output: string): AdbDevice[] {
  return output.split(/\r?\n/).slice(1).flatMap((line) => {
    const match = /^(\S+)\s+(device|unauthorized|offline)\b(.*)$/.exec(line.trim());
    return match ? [{ serial: match[1]!, state: match[2]!, model: /model:(\S+)/.exec(match[3]!)?.[1]?.replaceAll('_', ' ') ?? match[1]! }] : [];
  });
}
export const listDevices = async (adb: string): Promise<AdbDevice[]> => parseDevices(await run(adb, ['devices', '-l']));

/** Lets the phone reach this computer's cable port at its own localhost. */
export const forward = (adb: string, serial: string, port: number): Promise<string> => run(adb, ['-s', serial, 'reverse', `tcp:${port}`, `tcp:${port}`]);

export async function openOnPhone(adb: string, serial: string, url: string): Promise<'native' | 'browser'> {
  const native = (await run(adb, ['-s', serial, 'shell', 'pm', 'list', 'packages', 'studio.production.camera'])).includes('studio.production.camera');
  // The address holds only letters, digits and URL punctuation, and is quoted for the phone's shell.
  await run(adb, ['-s', serial, 'shell', 'am', 'start', '-a', 'android.intent.action.VIEW', '-d', `'${native ? url.replace(/^http:/, 'productionstudio:') : url}'`]);
  return native ? 'native' : 'browser';
}
