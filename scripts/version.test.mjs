import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  parseSemver,
  checkVersions,
  bumpVersion,
} from './version.mjs';
import { extractChangelogSection, buildReleaseBody } from './changelog.mjs';
import { buildLatestReleaseManifest } from './gen-latest-release.mjs';

function makeTempRepo(version = '0.1.0') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pdf-toolkit-ver-test-'));
  fs.mkdirSync(path.join(dir, 'src-tauri'), { recursive: true });

  fs.writeFileSync(
    path.join(dir, 'package.json'),
    `${JSON.stringify({ name: 'pdf-toolkit', version }, null, 2)}\n`,
    'utf8',
  );
  fs.writeFileSync(
    path.join(dir, 'src-tauri', 'Cargo.toml'),
    `[package]\nname = "pdf-toolkit"\nversion = "${version}"\n`,
    'utf8',
  );
  fs.writeFileSync(
    path.join(dir, 'src-tauri', 'tauri.conf.json'),
    `${JSON.stringify({ productName: 'PDF-Toolkit', version }, null, 2)}\n`,
    'utf8',
  );
  return dir;
}

test('parseSemver validates strict MAJOR.MINOR.PATCH', () => {
  assert.deepEqual(parseSemver('1.2.3'), { major: 1, minor: 2, patch: 3, text: '1.2.3' });
  assert.equal(parseSemver('v1.2.3'), null);
  assert.equal(parseSemver('1.2.3-rc.1'), null);
});

test('checkVersions passes when aligned and matching tag', () => {
  const dir = makeTempRepo('0.1.0');
  try {
    const res = checkVersions({ rootDir: dir, tag: 'v0.1.0' });
    assert.equal(res.ok, true);
    assert.equal(res.version, '0.1.0');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('checkVersions catches mismatches and bad tags', () => {
  const dir = makeTempRepo('0.1.0');
  try {
    fs.writeFileSync(
      path.join(dir, 'src-tauri', 'Cargo.toml'),
      '[package]\nname = "pdf-toolkit"\nversion = "0.2.0"\n',
      'utf8',
    );
    const mismatch = checkVersions({ rootDir: dir, tag: 'v0.3.0' });
    assert.equal(mismatch.ok, false);
    assert.ok(mismatch.errors.some((e) => e.includes('Cargo.toml')));
    assert.ok(mismatch.errors.some((e) => e.includes('Tag')));

    const preTag = checkVersions({ rootDir: dir, tag: 'v0.1.0-beta.1' });
    assert.equal(preTag.ok, false);
    assert.ok(preTag.errors.some((e) => e.includes('strictly match')));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('bumpVersion updates all version files and respects dryRun', () => {
  const dir = makeTempRepo('0.1.0');
  try {
    bumpVersion('0.2.5', { rootDir: dir, dryRun: true });
    assert.equal(checkVersions({ rootDir: dir }).version, '0.1.0');

    const res = bumpVersion('0.2.5', { rootDir: dir });
    assert.equal(res.previousVersion, '0.1.0');
    assert.equal(res.version, '0.2.5');

    const checked = checkVersions({ rootDir: dir, tag: 'v0.2.5' });
    assert.equal(checked.ok, true);

    assert.throws(() => bumpVersion('0.2.x', { rootDir: dir }), /Invalid version/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('extractChangelogSection and buildReleaseBody include notes and SHA256', () => {
  const changelog = `# Changelog

## [Unreleased]

- Pending item

## [0.2.0] - 2026-12-27

### Added
- qbsdiff remote delta updater

### Fixed
- Minor UI bug

## [0.1.0] - 2026-12-20

- Initial release

[0.2.0]: https://github.com/sysfox-dev/PDF-ToolKit/releases/tag/v0.2.0
`;
  const section = extractChangelogSection(changelog, 'v0.2.0');
  assert.match(section, /qbsdiff remote delta updater/);
  assert.doesNotMatch(section, /Initial release/);
  assert.doesNotMatch(section, /Pending item/);

  const body = buildReleaseBody({
    version: '0.2.0',
    changelogSection: section,
    sha256Sums: 'abc123  PDF-Toolkit-0.2.0-win-x64.exe',
  });
  assert.match(body, /## 更新内容 \(v0\.2\.0\)/);
  assert.match(body, /qbsdiff remote delta updater/);
  assert.match(body, /## SHA256 校验值/);
  assert.match(body, /abc123  PDF-Toolkit-0\.2\.0-win-x64\.exe/);
});

test('buildLatestReleaseManifest maps Windows target assets', () => {
  const manifest = buildLatestReleaseManifest({
    version: '0.2.0',
    files: [
      'PDF-Toolkit-0.2.0-win-x64.exe',
      'PDF-Toolkit-0.2.0-win-x64-portable.exe',
      'latest.yml',
    ],
    releaseDate: '2026-12-27',
    releaseNotes: 'Test notes',
  });
  assert.equal(manifest.version, '0.2.0');
  assert.equal(Object.keys(manifest.assets).length, 2);
  assert.equal(
    manifest.assets['win-x64-portable'].file,
    'PDF-Toolkit-0.2.0-win-x64-portable.exe',
  );
  assert.equal(
    manifest.assets['win-x64-nsis'].file,
    'PDF-Toolkit-0.2.0-win-x64.exe',
  );
});
