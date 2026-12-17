// Run from the repository root with @resvg/resvg-js available.
const fs = require('node:fs');
const { Resvg } = require('@resvg/resvg-js');
const svg = fs.readFileSync('public/archon/archon.svg', 'utf8');
const render = width => new Resvg(svg, {fitTo:{mode:'width',value:width}}).render().asPng();
fs.writeFileSync('electron/assets/archon.png',render(512));
// electron-builder builds its icon from the PNG. The optional ICO is for shortcuts.
if (process.argv[2]) {
  const sizes=[16,24,32,48,64,128,256];
  const header=Buffer.alloc(6+16*sizes.length);
  const chunks=[header];
  header.writeUInt16LE(1,2);
  header.writeUInt16LE(sizes.length,4);
  let pos=header.length;
  sizes.forEach((s,i)=>{
    const image=render(s), base=6+16*i;
    header[base]=header[base+1]=s%256;
    header.writeUInt16LE(1,base+4);
    header.writeUInt16LE(32,base+6);
    header.writeUInt32LE(image.length,base+8);
    header.writeUInt32LE(pos,base+12);
    chunks.push(image);
    pos+=image.length;
  });
  fs.writeFileSync(process.argv[2], Buffer.concat(chunks));
}
