import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { renderDwgPreview } from '../lib/cad-preview.mjs';

test('DWG previews frame LibreDWG model-space primitives when the viewBox uses world coordinates', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'studio-cad-preview-'));
  t.after(() => rm(directory, {recursive:true,force:true}));
  const input = join(directory, 'model.dwg');
  const output = join(directory, 'model.png');
  const converter = join(directory, 'dwg2SVG');
  const rasterizer = join(directory, 'rsvg-convert');
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="100%" height="100%" viewBox="88574 32461 1200 600">' +
    '<path d="M 80 60 L 800 400" style="stroke-width:0.1px;stroke:black"/>' +
    '<path d="M 20 20 L 700 380" style="stroke-width:0.01;vector-effect:non-scaling-stroke"/>' +
    '<use xlink:href="#symbol-3A12" transform="translate(40 20) scale(-1 1) scale(1200 200)"/>' +
    '<defs><g id="symbol-3A12"><g><path d="M 0 0 L 1 1" style="stroke-width:0.25;vector-effect:non-scaling-stroke"/></g>' +
    '<path d="M 0 1 L 1 0" style="stroke-width:0.25;vector-effect:non-scaling-stroke"/></g></defs></svg>';
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+Xj1sAAAAASUVORK5CYII=';
  await writeFile(input, 'AC1024');
  await writeFile(converter, `#!/usr/bin/env node\nprocess.stdout.write(${JSON.stringify(svg)});\n`, {mode:0o700});
  await writeFile(rasterizer, `#!/usr/bin/env node
    const assert = require('node:assert/strict');
    const fs = require('node:fs');
    const [, , flag, output, input] = process.argv;
    assert.equal(flag, '-o');
    const svg = fs.readFileSync(input, 'utf8');
    assert.match(svg, /viewBox="-30 -30 1260 660"/);
    assert.match(svg, /M 20 20 L 700 380/);
    const widths = [...svg.matchAll(/stroke-width:([0-9.]+)/g)].map(match => Number(match[1]));
    assert.equal(widths.length, 4);
    assert.ok(widths.slice(0, 2).every(width => width > 0.4));
    assert.ok(widths.slice(2).every(width => Math.abs(width * 1200 - widths[0]) < 1e-9));
    assert.ok(!svg.includes('vector-effect'));
    fs.writeFileSync(output, Buffer.from(${JSON.stringify(png)}, 'base64'));
  `, {mode:0o700});
  const previousSvg = process.env.STUDIO_DWG2SVG_PATH;
  const previousRsvg = process.env.STUDIO_RSVG_CONVERT_PATH;
  t.after(() => {
    if (previousSvg === undefined) delete process.env.STUDIO_DWG2SVG_PATH;
    else process.env.STUDIO_DWG2SVG_PATH = previousSvg;
    if (previousRsvg === undefined) delete process.env.STUDIO_RSVG_CONVERT_PATH;
    else process.env.STUDIO_RSVG_CONVERT_PATH = previousRsvg;
  });
  process.env.STUDIO_DWG2SVG_PATH = converter;
  process.env.STUDIO_RSVG_CONVERT_PATH = rasterizer;
  assert.equal(await renderDwgPreview(input, output), true);
  assert.equal((await readFile(output)).toString('base64'), png);
});
