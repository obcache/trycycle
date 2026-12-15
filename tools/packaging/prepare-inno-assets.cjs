const fs = require('node:fs/promises');
const path = require('node:path');
const sharp = require('sharp');

const iconSizes = [16, 24, 32, 48, 64, 128, 256];
const smallSizes = [58, 77, 97, 116, 124, 143, 159];
const largeSizes = [[164, 314], [202, 386], [269, 515], [336, 643], [403, 772], [430, 824], [498, 953], [534, 1022]];
const background = '#202020';
const escapeMarkup = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));

function ico(frames) {
  const header = Buffer.alloc(6 + 16 * frames.length);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(frames.length, 4);
  let offset = header.length;
  frames.forEach(({ size, png }, i) => {
    const entry = 6 + i * 16;
    header[entry] = header[entry + 1] = size === 256 ? 0 : size;
    header.writeUInt16LE(1, entry + 4);
    header.writeUInt16LE(32, entry + 6);
    header.writeUInt32LE(png.length, entry + 8);
    header.writeUInt32LE(offset, entry + 12);
    offset += png.length;
  });
  return Buffer.concat([header, ...frames.map(frame => frame.png)]);
}

async function prepareAssets(root) {
  const config = JSON.parse(await fs.readFile(path.join(root, 'installer/installer.config.json'), 'utf8'));
  const logo = path.resolve(root, config.logoPath);
  await fs.access(logo).catch(() => { throw new Error('Provide the application logo at ' + config.logoPath + ' before packaging.'); });
  const output = path.join(root, 'assets/installer');
  await fs.mkdir(output, { recursive: true });
  const frames = [];
  for (const size of iconSizes) {
    frames.push({ size, png: await sharp(logo).resize(size, size, { fit: 'contain', background: '#00000000' }).png().toBuffer() });
  }
  await fs.writeFile(path.join(output, 'app.ico'), ico(frames));
  for (const size of smallSizes) {
    await sharp(logo).resize(size, size, { fit: 'contain', background: '#00000000' }).png().toFile(path.join(output, `wizard-small-${size}.png`));
  }

  const mark = await sharp(logo).resize(480, 480, { fit: 'contain', background: '#00000000' }).png().toBuffer();
  const title = await sharp({ text: { text: escapeMarkup(config.appName), font: 'sans bold 48', width: 528, height: 200, rgba: true, wrap: 'word-char' } }).png().toBuffer();
  const tagline = await sharp({ text: { text: escapeMarkup(config.tagline), font: 'sans 30', width: 528, height: 250, rgba: true, wrap: 'word-char' } }).png().toBuffer();
  // Pango supplies the text layout; tint the rendered alpha masks for the dark panel.
  const tint = async (png, color) => {
    const { width, height } = await sharp(png).metadata();
    const alpha = await sharp(png).extractChannel('alpha').toBuffer();
    return sharp({ create: { width, height, channels: 3, background: color } }).joinChannel(alpha).png().toBuffer();
  };
  const panel = await sharp({ create: { width: 656, height: 1256, channels: 4, background } }).composite([
    { input: mark, top: 90, left: 88 },
    { input: await tint(title, '#f2f2f2'), top: 630, left: 64 },
    { input: await tint(tagline, '#c8c8c8'), top: 870, left: 64 }
  ]).png().toBuffer();
  for (const [width, height] of largeSizes) {
    await sharp(panel).resize(width, height, { fit: 'fill' }).png().toFile(path.join(output, `wizard-large-${width}x${height}.png`));
  }
  const manifest = { iconSizes, smallSizes, largeSizes, appName: config.appName, tagline: config.tagline };
  await fs.writeFile(path.join(output, 'assets.json'), JSON.stringify(manifest, null, 2) + '\n');
  return manifest;
}

module.exports = { prepareAssets, iconSizes, smallSizes, largeSizes };
if (require.main === module) prepareAssets(path.resolve(__dirname, '../..')).catch(error => { console.error(error.message); process.exitCode = 1; });
