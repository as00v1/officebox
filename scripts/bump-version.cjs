#!/usr/bin/env node
/**
 * 版本号统一维护脚本（三段式 SemVer：MAJOR.MINOR.PATCH）
 *
 * 用法：
 *   node scripts/bump-version.cjs patch        # 1.0.0 -> 1.0.1   bug 修复
 *   node scripts/bump-version.cjs minor        # 1.0.0 -> 1.1.0   功能更新（PATCH 归零）
 *   node scripts/bump-version.cjs major        # 1.0.0 -> 2.0.0   大版本升级（MINOR/PATCH 归零）
 *   node scripts/bump-version.cjs 1.2.3        # 直接指定目标版本（必须高于当前版本）
 *
 * 同步写入：package.json、package-lock.json、src-tauri/tauri.conf.json、src-tauri/Cargo.toml
 */
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const pkgPath = path.join(root, 'package.json');
const lockPath = path.join(root, 'package-lock.json');
const confPath = path.join(root, 'src-tauri', 'tauri.conf.json');
const cargoPath = path.join(root, 'src-tauri', 'Cargo.toml');

const SEMVER = /^(\d+)\.(\d+)\.(\d+)$/;

function parse(version) {
  const m = SEMVER.exec(version);
  if (!m) throw new Error(`非法版本号：${version}（应为 MAJOR.MINOR.PATCH，如 1.0.0）`);
  return m.slice(1).map(Number);
}

function bump(current, spec) {
  const [major, minor, patch] = parse(current);
  if (spec === 'patch') return `${major}.${minor}.${patch + 1}`;
  if (spec === 'minor') return `${major}.${minor + 1}.0`;
  if (spec === 'major') return `${major + 1}.0.0`;
  const next = parse(spec);
  const higher =
    next[0] > major ||
    (next[0] === major && next[1] > minor) ||
    (next[0] === major && next[1] === minor && next[2] > patch);
  if (!higher) throw new Error(`目标版本 ${spec} 必须高于当前版本 ${current}`);
  return spec;
}

function writeJson(file, mutate) {
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  mutate(data);
  fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n', 'utf8');
}

const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
const current = pkg.version;
const spec = process.argv[2];

if (!spec || spec === '-h' || spec === '--help') {
  console.log('用法：node scripts/bump-version.cjs <patch|minor|major|x.y.z>');
  console.log(`当前版本：${current}`);
  process.exit(spec ? 0 : 1);
}

const next = bump(current, spec);

writeJson(pkgPath, (data) => {
  data.version = next;
});

if (fs.existsSync(lockPath)) {
  writeJson(lockPath, (data) => {
    data.version = next;
    if (data.packages && data.packages['']) data.packages[''].version = next;
  });
}

writeJson(confPath, (data) => {
  data.version = next;
});

const cargo = fs.readFileSync(cargoPath, 'utf8');
const cargoNext = cargo.replace(/^version\s*=\s*"[^"]*"/m, `version = "${next}"`);
if (cargoNext === cargo) throw new Error('未能更新 src-tauri/Cargo.toml 的 version');
fs.writeFileSync(cargoPath, cargoNext, 'utf8');

console.log(`版本号已更新：${current} -> ${next}`);
console.log('下一步：git add -A && git commit -m "chore: 发布 v' + next + '" && git tag v' + next + ' && git push --follow-tags');
