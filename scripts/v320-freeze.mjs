// V3.2.0 H9 候选冻结：生成干净 commit/tarball/bundle 哈希与 candidate-freeze.json。
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..');
const args = process.argv.slice(2);
const arg = (name, fallback) => { const index = args.indexOf(name); return index >= 0 && index + 1 < args.length ? args[index + 1] : fallback; };
const outDir = path.resolve(arg('--out-dir', path.join(repo, 'docs/v320/h9-evidence')));
const allowDirty = args.includes('--allow-dirty');
const shaFile = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const git = (...argv) => execFileSync('git', ['-C', repo, ...argv], { encoding: 'utf8' }).trim();
const status = git('status', '--porcelain');
const commit = git('rev-parse', 'HEAD');
const version = JSON.parse(readFileSync(path.join(repo, 'package.json'), 'utf8')).version;
if (status.length > 0 && !allowDirty) {
  console.error('FREEZE_REQUIRES_CLEAN_WORKTREE: commit or stash changes before freezing a candidate');
  console.error(status);
  process.exit(2);
}
mkdirSync(path.join(outDir, 'pack'), { recursive: true });
const tarballName = execFileSync('npm', ['pack', '--pack-destination', path.join(outDir, 'pack')], { cwd: repo, encoding: 'utf8' }).trim().split('\n').pop();
const tarball = path.join(outDir, 'pack', tarballName);
const bundle = path.join(repo, 'bundle', 'index.js');
if (!existsSync(bundle)) throw new Error('bundle/index.js missing; run bun run build');
const tarBundleBytes = execFileSync('tar', ['-xOzf', tarball, 'package/bundle/index.js']);
const tarBundleSha = createHash('sha256').update(tarBundleBytes).digest('hex');
const workspaceBundleSha = shaFile(bundle);
if (tarBundleSha !== workspaceBundleSha) {
  console.error(`FREEZE_BUNDLE_MISMATCH: workspace=${workspaceBundleSha} tarball=${tarBundleSha}`);
  process.exit(6);
}
const freeze = {
  schema: 'pi-workflow-v320-candidate-freeze@1',
  generatedAt: new Date().toISOString(),
  version,
  commit,
  worktreeDirty: status.length > 0,
  tarball: { path: path.relative(outDir, tarball), sha256: shaFile(tarball) },
  bundle: { path: path.relative(outDir, bundle), sha256: workspaceBundleSha, tarballSha256: tarBundleSha },
  package: { path: 'package.json', sha256: shaFile(path.join(repo, 'package.json')) },
  modelMatrix: existsSync(path.join(repo, 'docs/v320/model-matrix.json')) ? { path: 'docs/v320/model-matrix.json', sha256: shaFile(path.join(repo, 'docs/v320/model-matrix.json')) } : null,
  evidence: {
    h8Manifest: existsSync(path.join(repo, 'docs/v320/h8-evidence/manifest.json')) ? { path: 'docs/v320/h8-evidence/manifest.json', sha256: shaFile(path.join(repo, 'docs/v320/h8-evidence/manifest.json')) } : null,
    h9RealModel: existsSync(path.join(outDir, 'real-model.json')) ? { path: path.relative(repo, path.join(outDir, 'real-model.json')), sha256: shaFile(path.join(outDir, 'real-model.json')) } : null,
    h9BlindReview: existsSync(path.join(outDir, 'blind-review.json')) ? { path: path.relative(repo, path.join(outDir, 'blind-review.json')), sha256: shaFile(path.join(outDir, 'blind-review.json')) } : null,
  },
  status: status.length > 0 ? 'DIRTY_WORKTREE_NOT_FROZEN' : 'CANDIDATE_FROZEN',
};
writeFileSync(path.join(outDir, 'candidate-freeze.json'), `${JSON.stringify(freeze, null, 2)}\n`);
console.log(JSON.stringify(freeze, null, 2));
if (status.length > 0) process.exitCode = 5;
