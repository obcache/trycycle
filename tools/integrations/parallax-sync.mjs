#!/usr/bin/env node
import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

const configKeys = ["schemaVersion", "apiUrl", "portalUrl", "projectId", "externalProjectId", "tokenEnv"];
const taskFields = ["title", "body", "status", "due", "assigneeId"];
const projectFields = ["name", "body", "priority", "startOn", "dueOn"];
const maximumTasks = 50;
function assert(condition, message) { if (!condition) throw new Error(message); }
function object(value) { return !!value && typeof value === "object" && !Array.isArray(value); }
function keys(value, allowed, label) { assert(object(value) && Object.keys(value).every(key => allowed.includes(key)), "Unexpected " + label + " fields."); }
function string(value, maximum, label, empty = false) { assert(typeof value === "string" && (empty || value.trim().length > 0) && value.length <= maximum && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/u.test(value), "Use valid " + label + "."); return value; }
function externalKey(value, label) { string(value, 160, label); assert(/^[A-Za-z0-9][A-Za-z0-9._:/-]*$/u.test(value), "Use a stable " + label + " containing letters, numbers, periods, colons, slashes, underscores or hyphens."); return value; }
function calendarDate(value, label) {
  if (value === null) return;
  string(value, 10, label); assert(/^\d{4}-\d{2}-\d{2}$/u.test(value), "Use YYYY-MM-DD for " + label + ".");
  const date = new Date(value + "T00:00:00Z"); assert(!Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value, "Use a real calendar date for " + label + ".");
}
export function canonicalJSON(value) {
  if (Array.isArray(value)) return "[" + value.map(canonicalJSON).join(",") + "]";
  if (object(value)) return "{" + Object.keys(value).sort().map(key => JSON.stringify(key) + ":" + canonicalJSON(value[key])).join(",") + "}";
  return JSON.stringify(value);
}
function hash(value) { return createHash("sha256").update(value).digest("hex"); }
export function redactSecrets(value, secrets = []) {
  let result = String(value);
  for (const secret of secrets.filter(value => typeof value === "string" && value.length)) result = result.split(secret).join("[REDACTED]");
  return result.replace(/Bearer\s+[^\s"'<>]+/giu, "Bearer [REDACTED]");
}
export function normalizeConfig(raw) {
  keys(raw, configKeys, "configuration"); assert(raw.schemaVersion === 1, "Use configuration schemaVersion 1.");
  assert(typeof raw.apiUrl === "string" !== (typeof raw.portalUrl === "string"), "Set exactly one apiUrl or portalUrl in the configuration.");
  let url;
  try { url = new URL(raw.apiUrl || raw.portalUrl); } catch { throw new Error("Configure an absolute portal HTTPS URL."); }
  assert(!url.username && !url.password && !url.hash, "Keep credentials and fragments out of the API URL.");
  assert(url.protocol === "https:" || (url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)), "Use HTTPS for a hosted portal; HTTP is allowed only on loopback.");
  if (raw.portalUrl) {
    assert(!url.search, "A portalUrl must not contain query parameters.");
    url.pathname = url.pathname.replace(/\/?$/u, "/") + "api/index.php";
  }
  assert([...url.searchParams.keys()].every(key => key === "route") && (!url.searchParams.has("route") || url.searchParams.get("route") === "api-v1"), "Use the API base URL without resource, token or other query parameters.");
  url.searchParams.set("route", "api-v1");
  assert(!!raw.projectId !== !!raw.externalProjectId, "Set exactly one projectId or externalProjectId in the configuration.");
  if (raw.projectId) string(raw.projectId, 36, "canonical project ID");
  if (raw.externalProjectId) externalKey(raw.externalProjectId, "external project ID");
  const tokenEnv = raw.tokenEnv || "PARALLAX_API_TOKEN"; assert(/^[A-Za-z_][A-Za-z0-9_]*$/u.test(tokenEnv), "Use an environment-variable name for tokenEnv.");
  return { schemaVersion: 1, apiUrl: url.toString(), ...(raw.projectId ? { projectId: raw.projectId } : { externalProjectId: raw.externalProjectId }), tokenEnv };
}
function validateTask(raw) {
  keys(raw, ["externalId", "id", "expectedRevision", "fields", "parentExternalIds"], "task"); externalKey(raw.externalId, "task externalId"); keys(raw.fields, taskFields, "task field");
  if ("id" in raw) { string(raw.id, 36, "canonical task ID"); assert("expectedRevision" in raw, "Read the current task revision before explicitly binding an existing task."); }
  if ("expectedRevision" in raw) assert(Number.isInteger(raw.expectedRevision) && raw.expectedRevision > 0, "Use a positive integer expectedRevision only for a deliberate binding or conflict resolution.");
  const fields = { ...raw.fields };
  if ("title" in fields) string(fields.title, 200, "task title");
  if ("body" in fields) string(fields.body, 50000, "task body", true);
  if ("status" in fields) assert(["todo", "in-progress", "done"].includes(fields.status), "Use todo, in-progress or done for task status.");
  if ("due" in fields) calendarDate(fields.due, "task due date");
  if ("assigneeId" in fields && fields.assigneeId !== null) string(fields.assigneeId, 36, "assignee ID");
  if ("parentExternalIds" in raw) {
    assert(Array.isArray(raw.parentExternalIds) && raw.parentExternalIds.length <= 50, "Use a parentExternalIds list of at most 50 stable task keys.");
    raw.parentExternalIds.forEach(parent => externalKey(parent, "parent task externalId"));
    assert(!raw.parentExternalIds.includes(raw.externalId), "A task cannot be its own parent.");
  }
  return { externalId: raw.externalId, fields, ...("id" in raw ? { id: raw.id } : {}), ...("expectedRevision" in raw ? { expectedRevision: raw.expectedRevision } : {}), ...("parentExternalIds" in raw ? { parentExternalIds: [...new Set(raw.parentExternalIds)].sort() } : {}) };
}
function validateProject(raw) {
  if (raw === undefined) return undefined;
  keys(raw, ["fields", "expectedRevision"], "project"); keys(raw.fields, projectFields, "project field"); const fields = { ...raw.fields };
  if ("expectedRevision" in raw) assert(Number.isInteger(raw.expectedRevision) && raw.expectedRevision > 0, "Use a positive project expectedRevision only for deliberate baseline adoption or resolution.");
  if ("name" in fields) string(fields.name, 200, "project name"); if ("body" in fields) string(fields.body, 50000, "project brief", true);
  if ("priority" in fields) assert(["low", "normal", "high", "urgent"].includes(fields.priority), "Use an existing project priority.");
  for (const field of ["startOn", "dueOn"]) if (field in fields) calendarDate(fields[field], "project " + field);
  return fields;
}
export function prepareSyncRequest(rawConfig, manifest, options = {}) {
  const config = normalizeConfig(rawConfig);
  keys(manifest, ["schemaVersion", "project", "tasks"], "manifest"); assert(manifest.schemaVersion === 1, "Use manifest schemaVersion 1.");
  assert(Array.isArray(manifest.tasks) && manifest.tasks.length <= maximumTasks, "Use a task manifest with at most " + maximumTasks + " tasks per atomic request.");
  const tasks = manifest.tasks.map(validateTask), seen = new Set();
  for (const task of tasks) { assert(!seen.has(task.externalId), "Each task needs a unique stable externalId."); seen.add(task.externalId); }
  const fields = validateProject(manifest.project);
  if (options.commit !== undefined && options.commit !== null) { string(options.commit, 64, "source commit"); assert(/^[a-fA-F0-9]{7,64}$/u.test(options.commit), "Use a Git commit hash for --commit."); }
  const commit = options.commit?.toLowerCase();
  const runId = options.runId || "sync-" + hash(canonicalJSON({ config: { projectId: config.projectId || null, externalProjectId: config.externalProjectId || null }, manifest, commit: commit || null })).slice(0, 32);
  string(runId, 160, "source run ID");
  const body = { project: { ...(config.projectId ? { id: config.projectId } : { externalId: config.externalProjectId }), ...(fields ? { fields } : {}), ...(manifest.project?.expectedRevision !== undefined ? { expectedRevision: manifest.project.expectedRevision } : {}) }, tasks, source: { runId, ...(commit ? { commit } : {}) }, dryRun: !!options.dryRun };
  const serialized = canonicalJSON(body); assert(Buffer.byteLength(serialized, "utf8") <= 1024 * 1024, "The synchronization request exceeds 1 MiB.");
  return { config, body, serialized, idempotencyKey: "parallax-cli-" + hash(serialized) };
}
export function parseArgs(args) {
  const result = { config: ".parallax/config.json", manifest: ".parallax/tasks.json", dryRun: false, printPayload: false, help: false };
  const values = { "--config": "config", "--manifest": "manifest", "--commit": "commit", "--run-id": "runId" };
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (arg === "--dry-run") result.dryRun = true;
    else if (arg === "--print-payload") result.printPayload = true;
    else if (arg === "--help" || arg === "-h") result.help = true;
    else if (values[arg]) { assert(args[index + 1] && !args[index + 1].startsWith("--"), "A value is required after " + arg + "."); result[values[arg]] = args[++index]; }
    else throw new Error("Unknown argument. Use --help for the supported options.");
  }
  return result;
}
async function readJSON(file, label) {
  let raw;
  try {
    const info = await fs.stat(file);
    assert(info.isFile() && info.size <= 2 * 1024 * 1024, "The " + label + " file is unavailable or too large.");
    raw = await fs.readFile(file, "utf8");
  } catch { throw new Error("Could not read the " + label + " file. Check its path, size and permissions."); }
  assert(Buffer.byteLength(raw, "utf8") <= 2 * 1024 * 1024, "The " + label + " file is too large.");
  try { return JSON.parse(raw.replace(/^\uFEFF/u, "")); } catch { throw new Error("The " + label + " file must contain valid JSON."); }
}
function gitCommit(cwd) {
  try { return execFileSync("git", ["rev-parse", "HEAD"], { cwd, encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "ignore"] }).trim(); }
  catch { return undefined; }
}
const help = `Parallax project/task synchronization
Usage: node tools/integrations/parallax-sync.mjs [--config PATH] [--manifest PATH]
       [--dry-run] [--print-payload] [--commit SHA] [--run-id ID]

Defaults: .parallax/config.json and .parallax/tasks.json in the current directory.
Credentials: PARALLAX_API_TOKEN, or the environment name selected by tokenEnv.
--dry-run validates the complete atomic request without changing portal records.
--print-payload prints a credential-free request without contacting the portal.
Omitted tasks/fields are preserved. Stable externalId values survive task renames.
`;
/**
 * @param {string[]} args
 * @param {{cwd?:string,env?:Record<string,string|undefined>,fetch?:typeof globalThis.fetch,stdout?:(value:string)=>void,stderr?:(value:string)=>void}} options
 */
export async function runCLI(args, options = {}) {
  const { cwd = process.cwd(), env = process.env, fetch: request = globalThis.fetch, stdout = text => { process.stdout.write(text); }, stderr = text => { process.stderr.write(text); } } = options;
  let token = "";
  try {
    const options = parseArgs(args); if (options.help) { stdout(help); return 0; }
    const [config, manifest] = await Promise.all([readJSON(path.resolve(cwd, options.config), "configuration"), readJSON(path.resolve(cwd, options.manifest), "task manifest")]);
    const prepared = prepareSyncRequest(config, manifest, { ...options, commit: options.commit || gitCommit(cwd) });
    token = env[prepared.config.tokenEnv] || "";
    if (options.printPayload) { stdout(redactSecrets(JSON.stringify(prepared.body, null, 2), [token]) + "\n"); return 0; }
    assert(token && !/[\r\n]/u.test(token), "Set the configured token environment variable before synchronizing.");
    assert(!prepared.serialized.includes(token), "The credential appears in the source payload. Remove it before synchronizing.");
    const url = new URL(prepared.config.apiUrl); url.searchParams.set("resource", "project-sync");
    const response = await request(url, { method: "POST", redirect: "error", signal: AbortSignal.timeout(60000), headers: { Authorization: "Bearer " + token, "Content-Type": "application/json", "Idempotency-Key": prepared.idempotencyKey }, body: prepared.serialized });
    let result;
    try { result = await response.json(); } catch { throw new Error("The portal returned an unreadable response. Verify the API endpoint and matched deployment."); }
    if (!response.ok) {
      const message = typeof result.error === "string" ? result.error : result.error?.message || "The synchronization request was rejected.";
      stderr(redactSecrets("Parallax synchronization failed (HTTP " + response.status + "): " + message, [token]).slice(0, 2048) + "\n");
      if (result.error?.details) stderr(redactSecrets(JSON.stringify(result.error.details, null, 2), [token]).slice(0, 10000) + "\n");
      return response.status === 409 ? 2 : 1;
    }
    stdout(redactSecrets(JSON.stringify(result, null, 2), [token]) + "\n"); return 0;
  } catch (failure) { stderr(redactSecrets("Parallax synchronization failed: " + (failure?.message || "Unknown error"), [token]).slice(0, 2048) + "\n"); return 1; }
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) void runCLI(process.argv.slice(2)).then(status => { process.exitCode = status; });
