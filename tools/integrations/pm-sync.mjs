import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { prepareSyncRequest, normalizeConfig, redactSecrets, canonicalJSON } from './parallax-sync.mjs';
import { collectProject, readJSON, writeJSON, sha } from './pm-collect.mjs';

export function apiURL(value) {
  const url = new URL(value);
  if (!url.pathname.endsWith('/api/index.php') && !url.search) url.pathname = url.pathname.replace(/\/?$/, '/') + 'api/index.php';
  return normalizeConfig({ schemaVersion: 1, apiUrl: url.toString(), externalProjectId: 'validate' }).apiUrl;
}
function localPath(root, relative) {
  const result = path.resolve(root, relative);
  const rel = path.relative(root, result);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) throw new Error('PM files must remain inside the project root.');
  return result;
}
async function safeDirectory(root, directory) {
  const relative = path.relative(root, directory);
  let current = root;
  for (const part of relative.split(path.sep)) {
    current = path.join(current, part);
    try { if ((await fs.lstat(current)).isSymbolicLink()) throw new Error('PM configuration directories cannot be symbolic links.'); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  await fs.mkdir(directory, { recursive: true });
}
const normalizeName = value => String(value || '').normalize('NFKC').trim().toLocaleLowerCase();

export async function syncProject(options = {}) {
  const root = path.resolve(options.root || process.cwd());
  const installation = await readJSON(path.join(root, '.datum/pm-integration.json'), {});
  if (installation.provider === 'none') return { skipped: true, reason: 'PM Integration is None.' };
  let relative = options.config || installation.configPath;
  if (!relative) {
    relative = await fs.access(path.join(root, '.parallax/config.json')).then(() => '.parallax/config.json', () => '.pm/config.json');
  }
  const configFile = localPath(root, relative);
  const directory = path.dirname(configFile);
  await safeDirectory(root, directory);
  try { if ((await fs.lstat(configFile)).isSymbolicLink()) throw new Error('The private PM config cannot be a symbolic link.'); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  let config = await readJSON(configFile, null);
  if (!config) return { skipped: true, reason: 'PM integration is not configured.' };
  const customProvider = installation.provider === 'custom' || relative.replaceAll('\\', '/').startsWith('.pm/');
  const token = (options.env || process.env)[config.tokenEnv || (customProvider ? 'PM_API_TOKEN' : 'PARALLAX_API_TOKEN')] || config.apiKey || '';
  const secrets = [token, config.apiKey].filter(value => typeof value === 'string' && value.length);
  const request = options.fetch || globalThis.fetch;
  let locked = false;
  const lock = path.join(directory, 'sync.lock');
  let collected;
  const redact = value => redactSecrets(value, secrets);
  async function pending(error) {
    await writeJSON(path.join(directory, 'pending.json'), { schemaVersion: 1, pending: true, updatedAt: new Date().toISOString(), error: redact(error.message || error), taskCount: collected?.manifest.tasks.length || 0, assetCount: collected?.assets.assets.length || 0 }, true);
  }
  try {
    try { await fs.writeFile(lock, JSON.stringify({ pid: process.pid, createdAt: new Date().toISOString() }), { flag: 'wx', mode: 0o600 }); locked = true; }
    catch (error) { if (error.code === 'EEXIST') throw new Error('Another PM sync is running. If a previous process crashed, review and remove the project-local sync.lock before retrying.'); throw error; }
    collected = await collectProject(root, directory);
    if (options.collectOnly) return { collected: true, tasks: collected.manifest.tasks.length, queuedAssets: collected.assets.assets.length };
    if (customProvider) {
      if (!config.apiUrl || !token) throw new Error('Configure the Custom API URL and local API key before syncing.');
      const endpoint = new URL(config.apiUrl);
      if (endpoint.username || endpoint.password || endpoint.hash || [...endpoint.searchParams.keys()].some(key => /token|key|password|secret|authorization/i.test(key)) || (endpoint.protocol !== 'https:' && !(endpoint.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(endpoint.hostname)))) throw new Error('Custom PM integration requires a credential-free HTTPS URL (or loopback HTTP).');
      const adapterPath = path.join(root, 'tools/integrations/pm-custom.mjs');
      const adapter = await import(pathToFileURL(adapterPath).href);
      const result = await adapter.sync({ config: { ...config, apiKey: token }, manifest: collected.manifest, assets: collected.assets, dryRun: !!options.dryRun });
      if (!result?.projectId) throw new Error('The Custom adapter must return a canonical projectId after successful synchronization.');
      if (secrets.some(secret => String(result.projectId).includes(secret))) throw new Error('The Custom adapter returned a credential instead of a project ID.');
      if (!options.dryRun) { config.projectId = result.projectId; await writeJSON(configFile, config, true); await writeJSON(path.join(directory, 'pending.json'), { schemaVersion: 1, pending: false, projectId: config.projectId, queuedAssets: collected.assets.assets.length }, true); }
      return { ...result, queuedAssets: collected.assets.assets.length };
    }
    if (!config.apiUrl) throw new Error('Configure the Parallax API URL in the private project config.');
    config.apiUrl = apiURL(config.apiUrl);
    config.externalProjectId ||= `datum:${randomUUID()}`;
    // Persist identity before any request so lost responses and retries use the
    // same external project ID, even on the very first registration.
    await writeJSON(configFile, config, true);
    if (!token || /[\r\n]/.test(token)) throw new Error('Configure the local apiKey or token environment variable before syncing.');
    const publicConfig = () => ({ schemaVersion: 1, apiUrl: config.apiUrl, ...(config.projectId ? { projectId: config.projectId } : { externalProjectId: config.externalProjectId }), tokenEnv: config.tokenEnv || 'PARALLAX_API_TOKEN' });
    async function call(resource, method = 'GET', body, parameters = {}) {
      const url = new URL(config.apiUrl); url.searchParams.set('resource', resource);
      for (const [key, value] of Object.entries(parameters)) if (value !== undefined) url.searchParams.set(key, String(value));
      const serialized = body === undefined ? undefined : canonicalJSON(body);
      if (serialized && secrets.some(secret => serialized.includes(secret))) throw new Error('A credential appears in the PM payload; remove it from project content.');
      const response = await request(url, { method, redirect: 'error', signal: AbortSignal.timeout(options.timeoutMs || 15000), headers: { Authorization: `Bearer ${token}`, ...(serialized ? { 'Content-Type': 'application/json', 'Idempotency-Key': `datum-${sha(serialized)}` } : {}) }, ...(serialized ? { body: serialized } : {}) });
      let envelope;
      try { envelope = await response.json(); } catch { throw new Error(`Parallax returned unreadable JSON (HTTP ${response.status}). Verify the API URL and contract.`); }
      if (!response.ok) {
        const error = new Error(redact(`Parallax HTTP ${response.status}: ${envelope.error?.message || envelope.error || 'Request failed.'}${envelope.error?.details ? ' ' + JSON.stringify(envelope.error.details).slice(0, 4000) : ''}`));
        error.status = response.status;
        throw error;
      }
      if (envelope.apiVersion !== '1' || !envelope.data) throw new Error('The server does not match the supplied Parallax API v1 contract.');
      return envelope.data;
    }
    const capabilities = await call('capabilities');
    if (!capabilities.resources?.includes('project-sync') || !capabilities.features?.atomicSync) throw new Error('The server does not advertise atomic project/task sync.');
    const pageSize = Math.min(100, capabilities.limits?.pageSize || 100);
    async function list(resource, params) {
      const items = [], cursors = new Set();
      let cursor;
      do {
        const page = await call(resource, 'GET', undefined, { ...params, limit: pageSize, cursor });
        if (!Array.isArray(page.items)) throw new Error(`Invalid ${resource} listing from Parallax.`);
        items.push(...page.items);
        cursor = page.nextCursor;
        if (cursor && cursors.has(cursor)) throw new Error('Parallax pagination repeated a cursor.');
        if (cursor) cursors.add(cursor);
        if (cursors.size > 1000) throw new Error('Parallax discovery exceeded 1,000 pages.');
      } while (cursor);
      return items;
    }
    let project, resolvedByExternal = false;
    if (config.projectId) project = await call('project', 'GET', undefined, { id: config.projectId });
    else {
      try { project = await call('project', 'GET', undefined, { externalId: config.externalProjectId }); resolvedByExternal = true; }
      catch (error) { if (error.status !== 404) throw error; }
      if (!project) {
        const matching = (await list('projects', {})).filter(candidate => normalizeName(candidate.name) === normalizeName(collected.manifest.project.fields.name));
        if (matching.length > 1) throw new Error('Multiple Parallax projects match this name. Set the intended canonical projectId in the local config before syncing.');
        project = matching[0];
      }
      project = project?.project || project;
      if (project?.id && !options.dryRun) { config.projectId = project.id; await writeJSON(configFile, config, true); }
    }
    project = project?.project || project;
    const stateFile = path.join(directory, 'state.json');
    const state = await readJSON(stateFile, { schemaVersion: 1, adopted: false });
    if (resolvedByExternal || project?.externalId === config.externalProjectId) state.adopted = true;
    const manifest = collected.manifest;
    const sourceById = new Map(manifest.tasks.map(task => [task.externalId, task]));
    const ordered = [], visiting = new Set(), visited = new Set();
    function visit(task) {
      if (visited.has(task.externalId)) return;
      if (visiting.has(task.externalId)) throw new Error('Source task parent links contain a cycle.');
      visiting.add(task.externalId);
      for (const parent of task.parentExternalIds || []) if (sourceById.has(parent)) visit(sourceById.get(parent));
      visiting.delete(task.externalId); visited.add(task.externalId); ordered.push(task);
    }
    manifest.tasks.forEach(visit); manifest.tasks = ordered;
    if (project?.id && !config.projectId) config = { ...config, projectId: project.id };
    if (project?.id && !state.adopted) {
      if (options.adopt) {
        // Initial Create/Add/Upgrade is explicit baseline adoption. Subsequent unattended
        // builds never refresh revisions to bypass a manual/source conflict.
        manifest.project.expectedRevision = project.revision;
        const marker = '<!-- datum-pm-context -->';
        state.projectPrefix = project.body ? (project.body.includes(marker) ? project.body.split(marker)[0] + marker + '\n' : project.body + '\n\n' + marker + '\n') : '';
        manifest.project.fields.body = (state.projectPrefix + manifest.project.fields.body).slice(0, 50000);
        const existingTasks = await list('tasks', { projectId: project.id });
        for (const task of manifest.tasks) {
          const candidates = existingTasks.filter(other => other.externalId === task.externalId || (!other.externalId && normalizeName(other.fields?.title) === normalizeName(task.fields.title)));
          if (candidates.length > 1) throw new Error('Multiple existing tasks match a source task; bind its canonical id/expectedRevision in tasks.json explicitly.');
          if (candidates[0] && candidates[0].externalId !== task.externalId) { task.id = candidates[0].id; task.expectedRevision = candidates[0].revision; }
        }
      } else {
        // Bind safely but do not overwrite an existing project brief before an
        // explicit Add/Upgrade reconciliation establishes its baseline.
        delete manifest.project;
      }
    } else if (state.projectPrefix && manifest.project) manifest.project.fields.body = (state.projectPrefix + manifest.project.fields.body).slice(0, 50000);
    const maximum = Math.max(1, Math.min(50, capabilities.limits?.syncTasks || 50));
    const requestBytes = Math.min(1024 * 1024, capabilities.limits?.requestBytes || 1024 * 1024);
    const batches = [];
    let batch = [];
    for (const task of manifest.tasks) {
      const trial = { schemaVersion: 1, ...(batches.length === 0 && manifest.project ? { project: manifest.project } : {}), tasks: [...batch, task] };
      let fits = batch.length < maximum;
      try { fits &&= Buffer.byteLength(prepareSyncRequest(publicConfig(), trial, { commit: collected.commit, dryRun: options.dryRun }).serialized) <= requestBytes; } catch { fits = false; }
      if (!fits && batch.length) { batches.push(batch); batch = []; }
      batch.push(task);
    }
    if (batch.length || batches.length === 0) batches.push(batch);
    // Validate all source batches before applying the first one. Remote atomicity
    // is per batch; successful earlier batches remain safe to retry after transport failure.
    batches.forEach((tasks, index) => prepareSyncRequest(publicConfig(), { schemaVersion: 1, ...(index === 0 && manifest.project ? { project: manifest.project } : {}), tasks }, { commit: collected.commit, dryRun: options.dryRun }));
    let count = 0;
    for (let index = 0; index < batches.length; index++) {
      const source = { schemaVersion: 1, ...(index === 0 && manifest.project ? { project: manifest.project } : {}), tasks: batches[index] };
      const prepared = prepareSyncRequest(publicConfig(), source, { commit: collected.commit, dryRun: options.dryRun });
      if (Buffer.byteLength(prepared.serialized) > requestBytes) throw new Error('A PM sync batch exceeds the server request-size limit.');
      const result = await call('project-sync', 'POST', prepared.body);
      if (!result.project?.id) throw new Error('Parallax sync did not return a canonical project ID.');
      if (secrets.some(secret => String(result.project.id).includes(secret))) throw new Error('Parallax returned a credential instead of a project ID.');
      if (!options.dryRun) {
        config.projectId = result.project.id;
        await writeJSON(configFile, config, true);
        if (!project) { state.adopted = true; state.projectId = config.projectId; await writeJSON(stateFile, state, true); }
      }
      count += batches[index].length;
    }
    if (!options.dryRun) {
      state.adopted = !project || state.adopted || !!options.adopt;
      state.projectId = config.projectId; state.lastSuccess = new Date().toISOString();
      await writeJSON(stateFile, state, true);
      const sourceTasks = await readJSON(path.join(directory, 'tasks.json'), { schemaVersion: 1, tasks: [] });
      for (const task of sourceTasks.tasks) { delete task.id; delete task.expectedRevision; }
      if (sourceTasks.project) delete sourceTasks.project.expectedRevision;
      await writeJSON(path.join(directory, 'tasks.json'), sourceTasks);
      await writeJSON(path.join(directory, 'pending.json'), { schemaVersion: 1, pending: false, projectId: config.projectId, queuedAssets: collected.assets.assets.length }, true);
    }
    return { projectId: config.projectId || project?.id, tasks: count, queuedAssets: collected.assets.assets.length, dryRun: !!options.dryRun };
  } catch (error) {
    if (locked) await pending(error);
    throw new Error(redact(error.message || error));
  } finally { if (locked) await fs.rm(lock, { force: true }); }
}

export async function runSyncCLI(args = process.argv.slice(2), options = {}) {
  const afterBuild = args.includes('--after-build');
  const log = options.log || (value => process.stdout.write(value + '\n'));
  try {
    const flags = new Set(['--after-build', '--dry-run', '--collect-only', '--adopt', '--help']);
    for (let index = 0; index < args.length; index++) {
      if (args[index] === '--config') { if (!args[index + 1] || args[index + 1].startsWith('--')) throw new Error('--config requires a project-local path.'); index++; }
      else if (!flags.has(args[index])) throw new Error('Unknown PM sync option. Use --help for supported options; no request was sent.');
    }
    if (args.includes('--help')) { log('PM sync: [--config PROJECT_PATH] [--dry-run] [--collect-only] [--adopt] [--after-build]. Dry runs never change portal records; collect-only makes no requests.'); return 0; }
    const configIndex = args.indexOf('--config');
    const result = await syncProject({ ...options, ...(configIndex >= 0 ? { config: args[configIndex + 1] } : {}), dryRun: args.includes('--dry-run'), collectOnly: args.includes('--collect-only'), adopt: args.includes('--adopt') });
    log(result.skipped ? `PM sync skipped: ${result.reason}` : `PM sync ${result.dryRun ? 'dry run' : result.collected ? 'collected' : 'complete'}: ${result.tasks || 0} tasks; ${result.queuedAssets || 0} assets/releases queued${result.projectId ? '; project ' + result.projectId : ''}.`);
    return 0;
  } catch (error) {
    log(`${afterBuild ? 'PM sync warning (build succeeded; pending work retained)' : 'PM sync failed'}: ${error.message}`);
    return afterBuild ? 0 : 1;
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) process.exitCode = await runSyncCLI();
