const fs = require('node:fs');
const path = require('node:path');
const cp = require('node:child_process');
const { prepareAssets } = require('./prepare-inno-assets.cjs');

async function build(root) {
  const config = JSON.parse(fs.readFileSync(path.join(root, 'installer/installer.config.json'), 'utf8'));
  const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('The Windows installer requires a numeric major.minor.patch version.');
  const payload = path.resolve(root, config.payloadDir);
  const relative = path.relative(path.join(root, 'dist'), payload);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative) || relative.split(path.sep)[0] === 'installer') throw new Error('payloadDir must be a dedicated runtime folder inside dist/, separate from dist/installer.');
  if (path.basename(config.appExecutable) !== config.appExecutable || /[\r\n"{}]/.test(config.appExecutable)) throw new Error('appExecutable must be a plain executable filename.');
  if (!fs.existsSync(path.join(payload, config.appExecutable))) throw new Error('Build the packaged runtime at ' + config.payloadDir + '/' + config.appExecutable + ' first; wire npm run build to the selected stack.');
  if (!/^[A-Za-z0-9._-]+$/.test(config.fileBaseName)) throw new Error('fileBaseName must contain only letters, numbers, dots, underscores or hyphens.');
  if (/[\r\n"{}]/.test(config.appName)) throw new Error('The installer application name cannot contain quotes, braces or newlines.');
  await prepareAssets(root);
  cp.execFileSync(process.execPath, [path.join(root, 'tools/project-mgmt/version-sync.js')], { cwd: root, stdio: 'inherit' });
  const candidates = [process.env.INNO_SETUP_COMPILER,
    ...['ProgramFiles(x86)', 'ProgramFiles', 'LOCALAPPDATA'].flatMap(key => process.env[key] ? [path.join(process.env[key], key === 'LOCALAPPDATA' ? 'Programs/Inno Setup 7/ISCC.exe' : 'Inno Setup 7/ISCC.exe'), path.join(process.env[key], key === 'LOCALAPPDATA' ? 'Programs/Inno Setup 6/ISCC.exe' : 'Inno Setup 6/ISCC.exe')] : [])];
  const compiler = candidates.find(candidate => candidate && fs.existsSync(candidate)) || 'ISCC.exe';
  const output = path.join(root, 'dist/installer');
  fs.mkdirSync(output, { recursive: true });
  cp.execFileSync(compiler, ['/Qp', '/O' + output,
    '/DMyAppName=' + config.appName, '/DMyAppExe=' + config.appExecutable,
    '/DMyAppFilename=' + config.fileBaseName, '/DMyAppVersion=' + version,
    '/DPayloadDir=' + payload, path.join(root, 'installer/setup.iss')], { cwd: root, stdio: 'inherit', windowsHide: true });
  const expected = path.join(output, `${config.fileBaseName}-${version}-win64.exe`);
  if (!fs.existsSync(expected)) throw new Error('Compiler did not create the expected artifact: ' + expected);
  return expected;
}

module.exports = { build };
if (require.main === module) build(path.resolve(__dirname, '../..')).then(file => console.log(file)).catch(error => { console.error(error.message); process.exitCode = 1; });
