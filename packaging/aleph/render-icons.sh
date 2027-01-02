#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
dest=${1:-apps/desktop/prod-resources}
mkdir -p "$dest/icons"
node --input-type=module - "$dest" <<'JS'
import {createRequire} from 'node:module';
import path from 'node:path';
import fs from 'node:fs/promises';
const sharp = createRequire(path.resolve("scripts/package.json"))("sharp");
const dest = process.argv[2];
// Render launcher, window, browser and extension icons from the sidebar artwork.
const mark = await fs.readFile("apps/web/public/aleph/aleph-smoke-84.png");
for (const size of [16,24,32,48,64,128,180,192,256,512]) {
  const png = await sharp(mark).resize(size,size).png().toBuffer();
  await fs.writeFile(path.join(dest,"icons",size+".png"),png);
  if(size===512)await fs.writeFile(path.join(dest,"icon.png"),png);
  if(size===32){
    const ico=Buffer.alloc(22);
    ico.writeUInt16LE(1,2);
    ico.writeUInt16LE(1,4);
    ico[6]=ico[7]=size;
    ico.writeUInt16LE(1,10);
    ico.writeUInt16LE(32,12);
    ico.writeUInt32LE(png.length,14);
    ico.writeUInt32LE(22,18);
    await fs.writeFile(path.join(dest,"icon.ico"),Buffer.concat([ico,png]));
  }
}
JS
