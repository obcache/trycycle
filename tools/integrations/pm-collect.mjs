import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';

export const sha = value => createHash('sha256').update(value).digest('hex');
export async function readJSON(file, fallback) {
  try { return JSON.parse((await fs.readFile(file, 'utf8')).replace(/^\uFEFF/, '')); }
  catch (error) { if (error.code === 'ENOENT' && fallback !== undefined) return fallback; throw new Error(`Cannot read JSON file: ${path.basename(file)}`); }
}
export async function writeJSON(file, value, privateFile = false) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    await fs.writeFile(temporary, JSON.stringify(value, null, 2) + '\n', { flag: 'wx', mode: privateFile ? 0o600 : 0o644 });
    await fs.rename(temporary, file);
    if (privateFile) await fs.chmod(file, 0o600);
  } finally { await fs.rm(temporary, { force: true }); }
}
export function gitText(root, args) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.toUpperCase().startsWith('GIT_')));
  try { return execFileSync('git', ['-C', root, ...args], { env, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 1024 * 1024 }).trim(); }
  catch { return ''; }
}
function repositoryURL(root) {
  const raw = gitText(root, ['remote', 'get-url', 'origin']);
  try {
    const url = new URL(raw);
    if (!['https:', 'http:', 'ssh:'].includes(url.protocol)) return '';
    url.username = ''; url.password = ''; url.search = ''; url.hash = '';
    return url.toString();
  } catch {
    const scp = raw.match(/^[A-Za-z0-9._-]+@([A-Za-z0-9.-]+):([A-Za-z0-9/._-]+)$/);
    return scp ? `ssh://${scp[1]}/${scp[2]}` : '';
  }
}
async function text(root, relative, maximum = 12000) {
  const file = path.join(root, relative);
  try {
    const info = await fs.lstat(file);
    if (!info.isFile() || info.isSymbolicLink() || info.size > 2 * 1024 * 1024) return '';
    return (await fs.readFile(file, 'utf8')).slice(0, maximum);
  } catch (error) { if (error.code === 'ENOENT') return ''; throw error; }
}
const cleanTitle = value => value.replace(/<!--.*?-->/g, '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/[*`]/g, '').trim();

export async function collectTasks(root, directory, { annotate = true } = {}) {
  const previous = await readJSON(path.join(directory, 'tasks.json'), { schemaVersion: 1, tasks: [] });
  const tasks = new Map((previous.tasks || []).map(task => [task.externalId, task]));
  if (tasks.size !== (previous.tasks || []).length) throw new Error('Duplicate external task IDs in the task manifest.');
  const seen = new Set();
  for (const relative of ['docs/planning/To-do.md', 'docs/dev-ledger.md']) {
    let source = await text(root, relative, 2 * 1024 * 1024);
    if (!source) continue;
    let heading = '', section = '', changed = false;
    const lines = source.split(/\r?\n/);
    const ledgerEntries = relative.endsWith('dev-ledger.md') ? lines.findIndex(line => /^##\s+Entries\s*$/i.test(line)) : -1;
    // The standard ledger's introductory entry template is documentation, not work.
    for (let index = Math.max(0, ledgerEntries); index < lines.length; index++) {
      const line = lines[index];
      if (/^#{1,6}\s/.test(line)) { heading = cleanTitle(line.replace(/^#+\s*/, '')); section = ''; }
      if (/^Follow-ups\s*$/i.test(line.trim())) section = 'followups';
      else if (/^(Summary|Impact|Validation|Rollback Strategy)\s*$/i.test(line.trim())) section = '';
      const match = line.match(/^(\s*[-*]\s+)\[([ xX~])\]\s+(.+)$/);
      if (!match || (relative.endsWith('dev-ledger.md') && section !== 'followups')) continue;
      const marker = line.match(/<!--\s*(?:portal:|pm:)([A-Za-z0-9][A-Za-z0-9._:/-]*)\s*-->/);
      const externalId = marker?.[1] || `todo:${randomUUID()}`;
      if (seen.has(externalId)) throw new Error('Duplicate task ID marker in current task sources. Keep one canonical task entry.');
      seen.add(externalId);
      const title = cleanTitle(match[3]).slice(0, 200);
      if (!title) continue;
      if (!marker && annotate) { lines[index] += ` <!-- pm:${externalId} -->`; changed = true; }
      // Preserve task IDs and explicit curated fields. Omitted historical tasks
      // are retained; deleting a line never deletes or completes a portal task.
      const continuation = [];
      for (let next = index + 1; next < lines.length && /^\s{2,}\S/.test(lines[next]) && !/^\s*[-*]\s+\[/.test(lines[next]); next++) continuation.push(cleanTitle(lines[next]));
      const old = tasks.get(externalId);
      tasks.set(externalId, { ...old, externalId, fields: { ...old?.fields, title, body: `Source: ${relative}\nContext: ${heading}\n${continuation.join('\n')}`.trim(), status: /x/i.test(match[2]) ? 'done' : match[2] === '~' ? 'in-progress' : 'todo' } });
    }
    if (changed) await fs.writeFile(path.join(root, relative), lines.join('\n'), 'utf8');
  }
  const manifest = { schemaVersion: 1, ...(previous.project ? { project: previous.project } : {}), tasks: [...tasks.values()] };
  if (annotate) await writeJSON(path.join(directory, 'tasks.json'), manifest);
  return manifest;
}

export async function collectAssets(root, directory, version) {
  const old = await readJSON(path.join(directory, 'asset-queue.json'), { schemaVersion: 1, assets: [] });
  const assets = new Map((old.assets || []).map(asset => [asset.path, { ...asset, missing: true }]));
  let scanned = 0;
  const roots = ['assets/brand', 'resources/brand', 'docs/screenshots', 'artifacts/screenshots', 'test-results', 'output/playwright', 'dist'];
  const ignored = new Set(['node_modules', '.git', '.parallax', '.pm', '.datum-backups']);
  async function walk(relative, depth = 0) {
    if (depth > 12) throw new Error('Asset discovery exceeded its directory depth limit.');
    const absolute = path.resolve(root, relative);
    const within = path.relative(root, absolute);
    if (within.startsWith('..') || path.isAbsolute(within)) throw new Error('Asset path escapes the project.');
    let entries;
    try { entries = await fs.readdir(absolute, { withFileTypes: true }); } catch (error) { if (error.code === 'ENOENT') return; throw error; }
    for (const entry of entries) {
      if (entry.isSymbolicLink() || ignored.has(entry.name)) continue;
      if (++scanned > 20000) throw new Error('Asset discovery exceeded 20,000 entries; narrow the asset folders.');
      const file = `${relative}/${entry.name}`;
      if (entry.isDirectory()) { await walk(file, depth + 1); continue; }
      const release = /\.(exe|msi|vsix|zip|dmg|pkg|appimage|deb|rpm|tar|gz|7z)$/i.test(file);
      if (!release && !/\.(png|jpe?g|svg|webp|gif|ico)$/i.test(file)) continue;
      const stat = await fs.stat(path.join(root, file));
      if (!stat.isFile()) continue;
      const digest = createHash('sha256');
      const handle = await fs.open(path.join(root, file), 'r');
      try { for await (const chunk of handle.createReadStream({ autoClose: false })) digest.update(chunk); } finally { await handle.close(); }
      const binaryBase = path.basename(file).replace(/\.(tar\.gz|exe|msi|vsix|zip|dmg|pkg|appimage|deb|rpm|tar|gz|7z)$/i, '').replace(/[-_](win64|x64|arm64)$/i, '');
      const artifactVersion = release ? binaryBase.match(/(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/)?.[1] || version : version;
      assets.set(file, { path: file, kind: release ? 'release' : /screenshot|playwright|test-results/i.test(file) ? 'screenshot' : 'artwork', sha256: digest.digest('hex'), bytes: stat.size, version: artifactVersion, status: 'pending', reason: 'Awaiting an advertised asset/release upload contract.' });
    }
  }
  for (const relative of roots) await walk(relative);
  const queue = { schemaVersion: 1, assets: [...assets.values()] };
  await writeJSON(path.join(directory, 'asset-queue.json'), queue, true);
  return queue;
}

export async function collectProject(root, directory, options = {}) {
  const pkg = await readJSON(path.join(root, 'package.json'), {});
  const tasks = await collectTasks(root, directory, options);
  const sections = [
    ['Source metadata', `Package version: ${pkg.version || 'unspecified'}${repositoryURL(root) ? '\nRepository: ' + repositoryURL(root) : ''}`],
    ['Functionality', await text(root, 'PROJECT_FUNCTIONALITY.md', 15000)],
    ['Current plan', await text(root, 'docs/planning/To-do.md', 10000)],
    ['Recent development record', await text(root, 'docs/dev-ledger.md', 12000)],
    ['Commit context (not inferred task completion)', gitText(root, ['log', '-40', '--format=%h %s%n%b']).slice(0, 7000)]
  ];
  const description = typeof pkg.description === 'string' ? pkg.description : '';
  const body = [description, ...sections.filter(([, value]) => value).map(([title, value]) => `## ${title}\n\n${value}`)].join('\n\n').slice(0, 49000);
  const assets = await collectAssets(root, directory, pkg.version || '0.0.0');
  return { manifest: { ...tasks, project: { ...tasks.project, fields: { ...tasks.project?.fields, name: (pkg.displayName || pkg.name || path.basename(root)).slice(0, 200), body } } }, assets, commit: gitText(root, ['rev-parse', 'HEAD']) || undefined };
}
