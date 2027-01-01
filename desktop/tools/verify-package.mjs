// Opens the built Store package (dist/*.appx) and checks what Partner
// Center will read from it: identity, publisher, names, version,
// architecture, logos at every size, capabilities and the startup task.
// Run after a build: npm run verify
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const EXPECT = {
  name: 'AhmedAlsoufi.Awwal',
  publisher: 'CN=7C1363A4-16A0-4DB7-96D2-08A60127CDDF',
  publisherDisplayName: 'Ahmed Alsoufi',
  displayName: 'Awwal',
  version: '1.0.0.0',
  arch: 'x64',
};

const appx = fs.readdirSync(DIST).filter(f => /\.(appx|msix)$/i.test(f)).map(f => path.join(DIST, f));
if (!appx.length) {
  console.log('no .appx in dist: build it first (npm run dist)');
  process.exit(2);
}
const file = appx[0];
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'awwal-appx-'));
execFileSync('tar', ['-xf', file, '-C', dir]);
const manifest = fs.readFileSync(path.join(dir, 'AppxManifest.xml'), 'utf8');
const attr = (tag, name) => (manifest.match(new RegExp(`<${tag}\\b[^>]*\\s${name}="([^"]*)"`)) || [])[1];
const text = tag => (manifest.match(new RegExp(`<${tag}>([^<]*)</${tag}>`)) || [])[1];

let failed = 0;
const check = (label, ok, got = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${got !== '' ? `: ${got}` : ''}`);
};
const assets = fs.readdirSync(path.join(dir, 'assets'));
const has = prefix => assets.filter(a => a.startsWith(prefix));

console.log(`package: ${path.relative(ROOT, file)} (${(fs.statSync(file).size / 1048576).toFixed(1)} MB)`);
check('Identity Name', attr('Identity', 'Name') === EXPECT.name, attr('Identity', 'Name'));
check('Publisher', attr('Identity', 'Publisher') === EXPECT.publisher, attr('Identity', 'Publisher'));
check('Publisher display name', text('PublisherDisplayName') === EXPECT.publisherDisplayName, text('PublisherDisplayName'));
check('Display name', text('DisplayName') === EXPECT.displayName && attr('uap:VisualElements', 'DisplayName') === EXPECT.displayName, text('DisplayName'));
check('Version', attr('Identity', 'Version') === EXPECT.version, attr('Identity', 'Version'));
check('Architecture', attr('Identity', 'ProcessorArchitecture') === EXPECT.arch, attr('Identity', 'ProcessorArchitecture'));
check('Full trust desktop app (runFullTrust, Windows.FullTrustApplication)', /<rescap:Capability Name="runFullTrust"/.test(manifest) && attr('Application', 'EntryPoint') === 'Windows.FullTrustApplication');
check('Capabilities: internet, microphone, camera', ['internetClient', 'microphone', 'webcam'].every(c => manifest.includes(`Name="${c}"`)));
check('Start with Windows: a startup task, off until turned on, opening in the tray', /TaskId="AwwalStartup" Enabled="false"/.test(manifest) && /uap10:Parameters="--startup"/.test(manifest));
check('Notification buttons: toast activator registered as a COM class', /ToastActivatorCLSID="2D864AF9-8518-47D0-AD26-57C547BB001C"/.test(manifest) && /<com:Class Id="2D864AF9-8518-47D0-AD26-57C547BB001C"/.test(manifest) && /<com:ExeServer Executable="app\\Awwal.exe"/.test(manifest));
check('Windows 10 2004 or later', attr('TargetDeviceFamily', 'MinVersion') === '10.0.19041.0', attr('TargetDeviceFamily', 'MinVersion'));
check('Languages: English and Arabic', /Resource Language="en-US"/.test(manifest) && /Resource Language="ar-SA"/.test(manifest));
const scales = ['100', '125', '150', '200', '400'];
for (const logo of ['StoreLogo', 'Square44x44Logo', 'Square150x150Logo', 'Wide310x150Logo', 'SmallTile', 'LargeTile']) {
  check(`${logo} at every scale`, scales.every(s => assets.includes(`${logo}.scale-${s}.png`)), has(logo).filter(a => a.includes('scale')).length + ' files');
}
check('Square44x44Logo target sizes, plated and unplated', [16, 24, 32, 48, 256].every(s => assets.includes(`Square44x44Logo.targetsize-${s}.png`) && assets.includes(`Square44x44Logo.targetsize-${s}_altform-unplated.png`)));
check('Resource index for the scaled logos (resources.pri)', fs.existsSync(path.join(dir, 'resources.pri')));
check('The app inside (app\\Awwal.exe)', fs.existsSync(path.join(dir, 'app', 'Awwal.exe')) && attr('Application', 'Executable') === 'app\\Awwal.exe');
const signed = fs.existsSync(path.join(dir, 'AppxSignature.p7x'));
console.log(`INFO  signature: ${signed ? 'signed' : 'unsigned (the Store signs it when you submit)'}`);
fs.rmSync(dir, { recursive: true, force: true });
console.log(`\n${failed} failed`);
process.exit(failed ? 1 : 0);
