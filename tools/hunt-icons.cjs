// Original cut-paper silhouettes. This offline exporter uses @resvg/resvg-js.
// The client only needs the premultiplied white/alpha PNGs under public/hunt.
const { Resvg } = require('@resvg/resvg-js');
const fs = require('node:fs');
const out = require('node:path').join(__dirname, '../public/hunt/');
const shape = d => '<path fill-rule="evenodd" d="'+d+'"/>';
const line = (d,w=5) => '<path d="'+d+'" stroke="white" stroke-width="'+w+'" stroke-linecap="round" fill="none"/>';
const mirror = s => s+'<g transform="translate(100,0) scale(-1,1)">'+s+'</g>';
const repeat = (s,n)=>Array.from({length:n},(_,i)=>'<g transform="rotate('+(360*i/n)+' 50 50)">'+s+'</g>').join('');
const icons = {
  // A slit pupil beneath the paired antlers of the Listener.
  sense: shape('M5 53 Q49 9 95 53 Q49 94 5 53 M17 53 Q49 22 83 53 Q49 83 17 53 M33 53 A17 17 0 1 1 67 53 A17 17 0 1 1 33 53 M50 38 Q41 54 50 68 Q59 53 50 38')+
    mirror(shape('M25 35 13 27 9 11 18 23 25 25 23 5 31 22 41 16 35 29Z M13 68 27 73 18 81Z M31 76 41 78 36 90Z'))+shape('M47 79 53 79 50 97Z'),
  lunge:shape('M13 44 49 14 92 35 74 40 96 53 61 85 66 64 37 88 47 60 17 71 33 50 5 56 50 35 44 28Z M62 39 68 51 84 54 73 44Z M45 21 9 33 33 17Z M23 78 5 90 32 84Z'),
  howl:shape('M14 37 Q6 21 20 7 L27 23 45 14 40 30 Q62 31 62 45 L50 49 42 44 42 56 32 49 36 71 46 64 48 76 57 70 60 76 39 92 17 75 5 80 13 59 4 54Z M19 38 Q21 50 35 42Z')+line('M61 35 Q78 49 65 67 M70 23 Q95 47 74 78 M81 14 Q108 48 84 86',5),
  claw:shape('M9 85 Q21 29 66 7 L44 31 49 31 25 61 31 59Z M30 94 Q44 43 90 14 L68 39 76 36 49 64 55 63Z M54 93 Q69 54 98 39 L73 68 79 66Z M6 56 Q14 29 35 17Z'),
  morph:shape('M7 17 34 31 48 14 48 91 19 70 15 38Z M21 41 39 50 36 61 24 53Z M54 16 65 30 88 20 80 39 57 47Z M54 54 66 50 62 63 55 65Z M70 48 84 44 78 62 68 65Z M53 71 68 68 54 88Z M74 71 82 66 87 76 78 83Z M85 53 97 48 93 58Z M91 26 97 37 86 41Z M59 95 68 83 70 92Z'),
  flash:repeat(shape('M45 31 50 2 55 31 50 23Z'),8)+shape('M33 45 45 45 53 27 53 44 68 44 48 77 51 56 33 56Z'),
  stim:'<g transform="rotate(45 50 50)">'+shape('M35 9H65V15H54V27H69V33H64V70L55 76H52V96H48V76H45L36 70V33H31V27H46V15H35Z M42 33V43H58V33Z M42 49H50V54H42Z M42 59H50V64H42Z')+line('M10 50H25 M17.5 42V58 M77 53V64 M71 58H83',5)+'</g>',
  scan:line('M46 9 A41 41 0 1 0 91 54 M45 23 A27 27 0 1 0 77 54',5)+shape('M42 53 55 7 82 17 95 43 57 53Z M61 39 82 34 68 21Z')+'<circle cx="50" cy="50" r="8"/><circle cx="34" cy="66" r="5"/><circle cx="17" cy="40" r="4"/>',
  cache:shape('M9 30 19 20 36 20 36 10 64 10 64 20 81 20 91 30 91 83 82 91 18 91 9 83Z M44 16H56V20H44Z M16 32V48H27V36H34V48H66V36H73V48H84V32Z M16 55V80H84V55H73V64H66V55H34V64H27V55Z M42 64H58V71H42Z'),
};
fs.mkdirSync(out,{recursive:true});
for (const [name,svg] of Object.entries(icons)){
  const s='<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="-4 -4 108 108" fill="white">'+svg+'</svg>';
  fs.writeFileSync(out+name+'.png',new Resvg(s).render().asPng());
}
