// Compiles native/app-host with the installed Visual Studio Build Tools. Nothing is downloaded.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const vswhere = path.join(
  process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)',
  'Microsoft Visual Studio/Installer/vswhere.exe'
);
const visualStudio = execFileSync(
  vswhere,
  ['-latest', '-products', '*', '-requires', 'Microsoft.VisualStudio.Component.VC.Tools.x86.x64', '-property', 'installationPath'],
  { encoding: 'utf8' }
).trim();
if (!visualStudio) throw new Error('Cần Visual Studio Build Tools có phần C++.');

const sources = ['app_host.cc', 'toasts.cc']
  .map((file) => `"${path.join(root, 'native/app-host', file)}"`)
  .join(' ');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'sage-app-host-'));
const output = path.join(root, 'native/bin/sage_app_host.win32-x64-msvc.node');
try {
  const script = path.join(work, 'build.cmd');
  fs.writeFileSync(
    script,
    [
      '@echo off',
      `call "${path.join(visualStudio, 'VC/Auxiliary/Build/vcvars64.bat')}" >nul || exit /b 1`,
      `cl /nologo /std:c++17 /O2 /MT /EHsc /W4 /WX /DUNICODE /D_UNICODE /LD ${sources} ` +
        `/Fo"${work}\\\\" /Fe"${output}" /link /NOIMPLIB /NOEXP user32.lib gdi32.lib advapi32.lib dwmapi.lib kernel32.lib shell32.lib windowsapp.lib`
    ].join('\r\n')
  );
  execFileSync('cmd.exe', ['/d', '/c', script], { stdio: 'inherit', cwd: work });
} finally {
  fs.rmSync(work, { recursive: true, force: true });
}
console.log(path.relative(root, output), fs.statSync(output).size, 'bytes');
