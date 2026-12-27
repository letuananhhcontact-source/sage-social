const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const repoRoot = path.resolve(__dirname, '..');
const crateDir = path.join(repoRoot, 'native', 'sage-native');
const outDir = path.join(repoRoot, 'native', 'bin');
const outFile = path.join(outDir, 'sage_native.win32-x64-msvc.node');

const env = { ...process.env };
const cargoHomeBin = env.CARGO_HOME ? path.join(env.CARGO_HOME, 'bin') : '';
if (cargoHomeBin && fs.existsSync(cargoHomeBin)) {
  env.PATH = `${cargoHomeBin};${env.PATH || ''}`;
}

// Remap local filesystem prefixes so release binaries contain zero machine-specific paths
const remapFlags = [`--remap-path-prefix=${repoRoot}=/sage-social`];
if (env.CARGO_HOME) {
  remapFlags.push(`--remap-path-prefix=${env.CARGO_HOME}=/cargo`);
}
if (env.RUSTUP_HOME) {
  remapFlags.push(`--remap-path-prefix=${env.RUSTUP_HOME}=/rustup`);
}
if (env.USERPROFILE) {
  remapFlags.push(`--remap-path-prefix=${env.USERPROFILE}=/user`);
}
env.RUSTFLAGS = [env.RUSTFLAGS, ...remapFlags].filter(Boolean).join(' ');

const cargoExe =
  cargoHomeBin && fs.existsSync(path.join(cargoHomeBin, 'cargo.exe'))
    ? path.join(cargoHomeBin, 'cargo.exe')
    : 'cargo';

const res = spawnSync(cargoExe, ['build', '--release'], {
  cwd: crateDir,
  env,
  stdio: 'inherit'
});

if (res.error) {
  console.error('Failed to spawn cargo:', res.error);
  process.exit(1);
}
if (res.status !== 0) {
  process.exit(res.status ?? 1);
}

const builtDll = path.join(crateDir, 'target', 'release', 'sage_native.dll');
if (!fs.existsSync(builtDll)) {
  console.error(`Expected compiled binary not found: ${builtDll}`);
  process.exit(1);
}

fs.mkdirSync(outDir, { recursive: true });
const staleDir = path.join(crateDir, 'target');
// Clean up any stale previously-locked binaries left from earlier builds
try {
  for (const name of fs.readdirSync(staleDir)) {
    if (name.startsWith('.stale-sage_native-')) {
      try {
        fs.unlinkSync(path.join(staleDir, name));
      } catch {
        // Still locked by a running process; will be cleaned on a future build
      }
    }
  }
} catch {
  // ignore
}

try {
  fs.copyFileSync(builtDll, outFile);
} catch (err) {
  if (err && (err.code === 'EBUSY' || err.code === 'EPERM') && fs.existsSync(outFile)) {
    // On Windows NTFS, a mapped DLL cannot be overwritten in place, but can be renamed
    // into target/ (same volume) so the fresh binary can be written cleanly to native/bin/.
    const stalePath = path.join(staleDir, `.stale-sage_native-${Date.now()}.old`);
    fs.renameSync(outFile, stalePath);
    fs.copyFileSync(builtDll, outFile);
  } else {
    throw err;
  }
}
const stat = fs.statSync(outFile);
console.log(`[sage-native] Built ${outFile} (${(stat.size / 1024).toFixed(1)} KB)`);
