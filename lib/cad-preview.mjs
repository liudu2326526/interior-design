import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { chmod, mkdtemp, open, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const MAX_DWG_BYTES = 16 * 1024 * 1024;
const MAX_SVG_BYTES = 16 * 1024 * 1024;
const MAX_PNG_BYTES = 16 * 1024 * 1024;
const MAX_IMAGE_SIDE = 2600;
const TIMEOUT_MS = 20_000;
const PNG_SIGNATURE = Buffer.from('89504e470d0a1a0a', 'hex');
const DRAWABLE_TAGS = 'path|line|polyline|polygon|rect|circle|ellipse|text|use';
const DRAWABLE = new RegExp(`<(${DRAWABLE_TAGS})(?=\\s|>)`);
const UNSUPPORTED_ELEMENT = new RegExp(
  `<(?!\\?xml\\s|/?(?:svg|defs|g|tspan|${DRAWABLE_TAGS})(?=\\s|/?>))`, 'i',
);

function candidates(override, binary) {
  if (override) return isAbsolute(override) ? [override] : [];
  return [binary, ...['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin'].map(directory => join(directory, binary))];
}

async function run(binaries, args, options) {
  for (const binary of binaries) {
    try {
      return await exec(binary, args, options);
    } catch (error) {
      options.signal.throwIfAborted();
      if (error.code !== 'ENOENT' && error.code !== 'EACCES') throw error;
    }
  }
  return null;
}

async function readHeader(file, bytes, limit) {
  const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size < bytes || stat.size > limit) return null;
    const header = Buffer.alloc(bytes);
    const { bytesRead } = await handle.read(header, 0, bytes, 0);
    return bytesRead === bytes ? header : null;
  } finally {
    await handle.close();
  }
}

function normalizeCadStrokes(drawing, minStrokeWidth) {
  const scales = new Map();
  for (const [reference] of drawing.matchAll(/<use\s[^<>]*>/g)) {
    const symbol = /\bhref\s*=\s*["']#(symbol-[\da-f]+)["']/i.exec(reference)?.[1]?.toLowerCase();
    if (!symbol) continue;
    let scale = 1;
    for (const [, x, y = x] of reference.matchAll(/\bscale\(\s*([-+\d.e]+)(?:[\s,]+([-+\d.e]+))?\s*\)/gi)) {
      scale *= Math.max(Math.abs(Number(x)), Math.abs(Number(y)));
    }
    if (Number.isFinite(scale) && scale > (scales.get(symbol) || 1)) scales.set(symbol, scale);
  }
  // In a reusable CAD block, the rasterizer scales each stroke with the geometry.
  // Compensate for its widest use before applying the minimum readable line width.
  const groupScales = [];
  return drawing.replace(
    /<g(?=[\s>])[^>]*>|<\/g>|stroke-width:([\d.]+)(?:px|;vector-effect:non-scaling-stroke)(?=[;"'])/gi,
    (fragment, width) => {
      const inherited = groupScales.at(-1) ?? 1;
      if (width !== undefined) return `stroke-width:${Math.max(Number(width), minStrokeWidth) / inherited}`;
      if (fragment.startsWith('</')) groupScales.pop();
      else if (!fragment.endsWith('/>')) {
        const symbol = /\bid\s*=\s*["'](symbol-[\da-f]+)["']/i.exec(fragment)?.[1]?.toLowerCase();
        groupScales.push(symbol ? scales.get(symbol) ?? 1 : inherited);
      }
      return fragment;
    },
  );
}

function printableSvg(source) {
  // LibreDWG writes local block references and basic SVG primitives. Allow only those in the rasterizer.
  const svg = source.replace(/<!--[\s\S]*?-->/g, '');
  if (UNSUPPORTED_ELEMENT.test(svg)) return null;
  for (const [tag] of svg.matchAll(/<[^<>]+>/g)) {
    if (/\b(?:on[\w-]+|src|xml:base)\s*=|[&@\\]|url\s*\(/i.test(tag)) return null;
    for (const [, value] of tag.matchAll(/\b(?:xlink:)?href\s*=\s*(["'][^"']*["'])/gi)) {
      if (!/^["']#symbol-[\da-f]+["']$/i.test(value)) return null;
    }
  }
  const root = /<svg\s[^>]*>/.exec(svg);
  if (!root) return null;
  const drawing = svg.slice(root.index + root[0].length);
  if (!DRAWABLE.test(drawing.split('<defs', 1)[0])) return null;
  const viewBox = /\bviewBox="([^"]+)"/.exec(root[0]);
  const bounds = viewBox?.[1].trim().split(/[\s,]+/).map(Number);
  if (!bounds || bounds.length !== 4 || !bounds.every(value => Number.isFinite(value) && Math.abs(value) <= 1e12)) return null;
  const [, , width, height] = bounds;
  if (Math.min(width, height) <= Number.EPSILON) return null;
  const pad = Math.max(width, height) * .025;
  // dwg2SVG emits model-space primitives relative to the model extents. Older
  // LibreDWG versions still write the world-space minimum into the root viewBox.
  const frame = [-pad, -pad, width + 2 * pad, height + 2 * pad];
  const worldPerPixel = Math.max(frame[2], frame[3]) / MAX_IMAGE_SIDE;
  const scaledRoot = root[0]
    .replace(/\bwidth="[^"]+"/, `width="${Math.round(frame[2] / worldPerPixel)}"`)
    .replace(/\bheight="[^"]+"/, `height="${Math.round(frame[3] / worldPerPixel)}"`)
    .replace(viewBox[0], `viewBox="${frame.join(' ')}"`);
  const background = `<rect x="${frame[0]}" y="${frame[1]}" width="${frame[2]}" height="${frame[3]}" fill="white"/>`;
  const lines = normalizeCadStrokes(drawing, worldPerPixel * .9);
  return svg.slice(0, root.index) + scaledRoot + background + lines;
}

/** Create a local raster of a DWG model space when a supported renderer is available. */
export async function renderDwgPreview(file, outputPng, { signal } = {}) {
  signal?.throwIfAborted();
  const source = resolve(file);
  const output = resolve(outputPng);
  const deadline = AbortSignal.timeout(TIMEOUT_MS);
  const operation = signal ? AbortSignal.any([signal, deadline]) : deadline;
  let directory;
  try {
    const header = await readHeader(source, 6, MAX_DWG_BYTES);
    if (!header || !/^AC10\d{2}$/.test(header.toString('ascii'))) return false;
    directory = await mkdtemp(join(dirname(output), '.dwg-preview-'));
    const options = {
      cwd:directory, signal:operation, killSignal:'SIGKILL',
      encoding:'buffer', maxBuffer:MAX_SVG_BYTES,
      env:{ PATH:process.env.PATH || '/usr/bin:/bin', LANG:'C', LC_ALL:'C', TMPDIR:directory },
    };
    const rendered = await run(candidates(process.env.STUDIO_DWG2SVG_PATH, 'dwg2SVG'), ['--mspace', source], options);
    const svg = rendered && printableSvg(rendered.stdout.toString('utf8'));
    if (!svg) return false;

    const svgFile = join(directory, 'drawing.svg');
    const pngFile = join(directory, 'drawing.png');
    await writeFile(svgFile, svg, { mode:0o600, signal:operation });
    const nativeRasterizer = process.platform === 'darwin' && !process.env.STUDIO_RSVG_CONVERT_PATH;
    const rasterOptions = { ...options, maxBuffer:256 * 1024 };
    const rasterized = nativeRasterizer
      ? await run(['/usr/bin/sips'], ['-s', 'format', 'png', svgFile, '--out', pngFile], rasterOptions)
      : await run(candidates(process.env.STUDIO_RSVG_CONVERT_PATH, 'rsvg-convert'), ['-o', pngFile, svgFile], rasterOptions);
    if (!rasterized) return false;

    const png = await readHeader(pngFile, 24, MAX_PNG_BYTES);
    if (!png?.subarray(0, 8).equals(PNG_SIGNATURE) || png.toString('ascii', 12, 16) !== 'IHDR') return false;
    if (![png.readUInt32BE(16), png.readUInt32BE(20)].every(side => side > 0 && side <= MAX_IMAGE_SIDE)) return false;
    await chmod(pngFile, 0o600);
    operation.throwIfAborted();
    await rename(pngFile, output);
    return true;
  } catch {
    signal?.throwIfAborted();
    return false;
  } finally {
    if (directory) await rm(directory, { recursive:true, force:true }).catch(() => {});
  }
}
