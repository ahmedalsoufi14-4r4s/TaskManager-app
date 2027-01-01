// Start with Windows, off until turned on from the tray menu. Either way
// the app starts with --startup, so it opens in the tray, not as a window.
//  - Installer build: a Run entry (Electron's login item).
//  - Store package: its registry is private to it, so a Run entry would do
//    nothing. The package has a startup task instead (build/appxmanifest.xml,
//    id AwwalStartup, off at first), turned on and off with Windows'
//    StartupTask API. Electron has no binding for it, so a short Windows
//    PowerShell call does it; a process started by a packaged app runs
//    inside the package, with its identity.
const { app, shell } = require('electron');
const { execFile } = require('child_process');
const path = require('path');

const TASK_ID = 'AwwalStartup';
const STARTUP_ARG = '--startup';
// Tests use their own Run entry, removed when they end
const LOGIN_NAME = !app.isPackaged && process.env.AWWAL_TEST === '1' ? 'AwwalDesktopTest' : undefined;

const isStore = () => !!process.windowsStore;

// Asks the startup task for its state, after turning it on or off.
// Prints one of Disabled, DisabledByUser, DisabledByPolicy, Enabled,
// EnabledByPolicy, or Error.
function storeScript(action) {
  return `
$ErrorActionPreference = 'Stop'
try {
  Add-Type -AssemblyName System.Runtime.WindowsRuntime
  $asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' } | Select-Object -First 1
  function Wait-Op($op, [Type]$type) { $t = $asTask.MakeGenericMethod($type).Invoke($null, @($op)); $t.Wait(-1) | Out-Null; $t.Result }
  $null = [Windows.ApplicationModel.StartupTask, Windows.ApplicationModel, ContentType = WindowsRuntime]
  $null = [Windows.ApplicationModel.StartupTaskState, Windows.ApplicationModel, ContentType = WindowsRuntime]
  $task = Wait-Op ([Windows.ApplicationModel.StartupTask]::GetAsync('${TASK_ID}')) ([Windows.ApplicationModel.StartupTask])
  if ('${action}' -eq 'on') { $null = Wait-Op ($task.RequestEnableAsync()) ([Windows.ApplicationModel.StartupTaskState]) }
  if ('${action}' -eq 'off') { $task.Disable() }
  Write-Output $task.State
} catch { Write-Output 'Error' }
`;
}

function runStoreTask(action) {
  const exe = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const encoded = Buffer.from(storeScript(action), 'utf16le').toString('base64');
  return new Promise(resolve => {
    execFile(exe, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
      { windowsHide: true, timeout: 20000 }, (err, stdout) => resolve(err ? 'Error' : String(stdout).trim().split(/\s+/).pop() || 'Error'));
  });
}

// { on, blocked }: blocked when Windows or the user turned it off in
// Settings, where only they can turn it back on
async function getStartup() {
  // openAtLogin stays false when the entry has arguments; this one also
  // says false when it was turned off in Task Manager
  if (!isStore()) return { on: app.getLoginItemSettings({ args: [STARTUP_ARG], name: LOGIN_NAME }).executableWillLaunchAtLogin, blocked: false };
  const state = await runStoreTask('get');
  return { on: state.startsWith('Enabled'), blocked: state === 'DisabledByUser' || state === 'DisabledByPolicy' };
}

async function setStartup(on) {
  if (!isStore()) {
    app.setLoginItemSettings({ openAtLogin: on, args: [STARTUP_ARG], name: LOGIN_NAME });
    return getStartup();
  }
  const state = await runStoreTask(on ? 'on' : 'off');
  const result = { on: state.startsWith('Enabled'), blocked: state === 'DisabledByUser' || state === 'DisabledByPolicy' };
  // Turned off in Settings by the user: only they can turn it on there
  if (on && result.blocked) shell.openExternal('ms-settings:startupapps');
  return result;
}

const startedAtLogin = argv => argv.includes(STARTUP_ARG);

module.exports = { getStartup, setStartup, startedAtLogin, STARTUP_ARG };
