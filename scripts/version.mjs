#!/usr/bin/env node
/**
 * Unified version checker & bumper for PDF-Toolkit.
 *
 * Syncs:
 *   - package.json               ("version": "X.Y.Z")
 *   - src-tauri/Cargo.toml       (version = "X.Y.Z")
 *   - src-tauri/tauri.conf.json  ("version": "X.Y.Z")
 * Validates:
 *   - optional --tag vX.Y.Z
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const REPO_ROOT = path.resolve(__dirname, '..');

const SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)$/;
const TAG_RE = /^v(\d+)\.(\d+)\.(\d+)$/;
const CARGO_VER_RE = /^(\s*version\s*=\s*")([^"]+)(")/m;

export function parseSemver(input) {
  const raw = String(input ?? '').trim();
  const m = SEMVER_RE.exec(raw);
  if (!m) return null;
  const major = Number(m[1]);
  const minor = Number(m[2]);
  const patch = Number(m[3]);
  if (
    !Number.isInteger(major) || major < 0 ||
    !Number.isInteger(minor) || minor < 0 ||
    !Number.isInteger(patch) || patch < 0
  ) {
    return null;
  }
  return { major, minor, patch, text: `${major}.${minor}.${patch}` };
}

function readRepoPaths(rootDir) {
  return {
    pkgPath: path.join(rootDir, 'package.json'),
    cargoPath: path.join(rootDir, 'src-tauri', 'Cargo.toml'),
    tauriConfPath: path.join(rootDir, 'src-tauri', 'tauri.conf.json'),
  };
}

export function checkVersions({ rootDir = REPO_ROOT, tag = null } = {}) {
  const { pkgPath, cargoPath, tauriConfPath } = readRepoPaths(rootDir);
  const errors = [];

  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  const pkgVer = typeof pkg.version === 'string' ? pkg.version : null;
  if (!pkgVer || !parseSemver(pkgVer)) {
    errors.push(`package.json version "${pkgVer}" is not a valid X.Y.Z semver`);
  }

  const cargoText = fs.readFileSync(cargoPath, 'utf8');
  const cm = CARGO_VER_RE.exec(cargoText);
  const cargoVer = cm ? cm[2] : null;
  if (!cargoVer || !parseSemver(cargoVer)) {
    errors.push(`src-tauri/Cargo.toml version "${cargoVer}" is not a valid X.Y.Z semver`);
  } else if (pkgVer && cargoVer !== pkgVer) {
    errors.push(`src-tauri/Cargo.toml version (${cargoVer}) != package.json (${pkgVer})`);
  }

  const tauriConf = JSON.parse(fs.readFileSync(tauriConfPath, 'utf8'));
  const tauriVer = typeof tauriConf.version === 'string' ? tauriConf.version : null;
  if (!tauriVer || !parseSemver(tauriVer)) {
    errors.push(`src-tauri/tauri.conf.json version "${tauriVer}" is not a valid X.Y.Z semver`);
  } else if (pkgVer && tauriVer !== pkgVer) {
    errors.push(`src-tauri/tauri.conf.json version (${tauriVer}) != package.json (${pkgVer})`);
  }

  if (tag !== null) {
    const tagMatch = TAG_RE.exec(String(tag).trim());
    if (!tagMatch) {
      errors.push(`Tag "${tag}" must strictly match vMAJOR.MINOR.PATCH`);
    } else {
      const tagVer = `${tagMatch[1]}.${tagMatch[2]}.${tagMatch[3]}`;
      if (!parseSemver(tagVer)) {
        errors.push(`Tag "${tag}" is not a valid X.Y.Z semver`);
      } else if (pkgVer && tagVer !== pkgVer) {
        errors.push(`Tag "${tag}" (${tagVer}) != repository version (${pkgVer})`);
      }
    }
  }

  return {
    ok: errors.length === 0,
    version: cargoVer ?? pkgVer,
    errors,
  };
}

export function bumpVersion(newVersion, { rootDir = REPO_ROOT, dryRun = false } = {}) {
  const parsed = parseSemver(newVersion);
  if (!parsed) {
    throw new Error(`Invalid version "${newVersion}". Expected MAJOR.MINOR.PATCH.`);
  }
  const { pkgPath, cargoPath, tauriConfPath } = readRepoPaths(rootDir);

  const pkgText = fs.readFileSync(pkgPath, 'utf8');
  const pkgJson = JSON.parse(pkgText);
  const prevVersion = pkgJson.version;
  const nextPkgText = pkgText.replace(
    /("version"\s*:\s*")([^"]+)(")/,
    `$1${parsed.text}$3`,
  );

  const cargoText = fs.readFileSync(cargoPath, 'utf8');
  if (!CARGO_VER_RE.test(cargoText)) {
    throw new Error('Could not find version in src-tauri/Cargo.toml');
  }
  const nextCargoText = cargoText.replace(CARGO_VER_RE, `$1${parsed.text}$3`);

  const tauriText = fs.readFileSync(tauriConfPath, 'utf8');
  if (!/"version"\s*:\s*"[^"]+"/.test(tauriText)) {
    throw new Error('Could not find version in src-tauri/tauri.conf.json');
  }
  const nextTauriText = tauriText.replace(
    /("version"\s*:\s*")([^"]+)(")/,
    `$1${parsed.text}$3`,
  );

  if (!dryRun) {
    fs.writeFileSync(pkgPath, nextPkgText, 'utf8');
    fs.writeFileSync(cargoPath, nextCargoText, 'utf8');
    fs.writeFileSync(tauriConfPath, nextTauriText, 'utf8');
  }

  return {
    previousVersion: prevVersion,
    version: parsed.text,
    dryRun,
    updatedFiles: [
      'package.json',
      'src-tauri/Cargo.toml',
      'src-tauri/tauri.conf.json',
    ],
  };
}

function runCli(argv) {
  const cmd = argv[0];
  if (cmd === 'check') {
    let tag = null;
    for (let i = 1; i < argv.length; i++) {
      if (argv[i] === '--tag' && argv[i + 1]) tag = argv[++i];
    }
    const res = checkVersions({ tag });
    if (!res.ok) {
      console.error('[VERSION CHECK FAILED]');
      for (const err of res.errors) console.error(`  - ${err}`);
      process.exit(1);
    }
    console.log(`[VERSION OK] version=${res.version}${tag ? ` tag=${tag}` : ''}`);
    return;
  }

  if (cmd === 'bump') {
    const newVer = argv[1];
    const dryRun = argv.includes('--dry-run');
    if (!newVer) {
      console.error('Usage: node scripts/version.mjs bump <X.Y.Z> [--dry-run]');
      process.exit(1);
    }
    const res = bumpVersion(newVer, { dryRun });
    const mode = dryRun ? 'DRY-RUN' : 'UPDATED';
    console.log(`[VERSION ${mode}] ${res.previousVersion} -> ${res.version}`);
    for (const f of res.updatedFiles) console.log(`  - ${f}`);
    return;
  }

  console.error('Usage: node scripts/version.mjs <check [--tag vX.Y.Z] | bump <X.Y.Z> [--dry-run]>');
  process.exit(1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  try {
    runCli(process.argv.slice(2));
  } catch (err) {
    console.error(`[ERROR] ${err.message}`);
    process.exit(1);
  }
}
