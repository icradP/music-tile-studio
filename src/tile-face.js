import {pitches} from './model-core.js';

// Low pink do and high coral do share a glyph. The degree and register live
// outside the face, as they do not appear on the floor in the game.
export const tileFaces = [
  ['do','#ffd6df','#ac596f'], ['re','#ebdef9','#80679e'],
  ['mi','#d0efff','#5b87a8'], ['fa','#dcf2c7','#59834e'],
  ['so','#f5f4bd','#858436'], ['la','#fff1b6','#b68e2f'],
  ['ti','#ffdfab','#d7852e'], ['do','#ffdac8','#cb5c53']
];

// Each path uses a 100-unit square. Draw the rounded letters directly so small
// tiles keep their distinctive silhouettes without relying on installed fonts.
const lettering={
  do:'M47 40V58 M47 52A6.3 6.1 0 1 1 34.4 52A6.3 6.1 0 1 1 47 52 M66 52A6.3 6.1 0 1 1 53.4 52A6.3 6.1 0 1 1 66 52',
  re:'M36 46V58 M36 52Q38 45 45 46 M51 52H64Q64 45 57 45.5C47 46 49 63 63 57',
  mi:'M34 46V58 M34 50C36 44 44 44 44 51V58 M44 50C46 44 54 44 54 51V58 M63 46V58 M63 39.5h.2',
  fa:'M40 58V45Q40 38 47 40 M35 47H45 M52 46Q65 43 64 52V58 M64 52C49 48 48 63 64 56',
  so:'M45 46C35 43 30 50 40 52S44 61 34 57 M65 52A6.3 6.1 0 1 1 52.4 52A6.3 6.1 0 1 1 65 52',
  la:'M39 40V58 M46 46Q59 43 58 52V58 M58 52C43 48 42 63 58 56',
  ti:'M44 41V54Q44 59 49 58 M39 47H49 M57 46V58 M57 39.5h.2'
};
const cache=new Map();
export function tileFace(pitch,compact=false){
  const key=pitch+(compact?tileFaces.length:0);
  if(cache.has(key))return cache.get(key);
  const [syllable,tint,ink]=tileFaces[pitch],[degree,,rim]=pitches[pitch];
  const canvas=document.createElement('canvas');
  canvas.width=canvas.height=256;
  const c=canvas.getContext('2d');
  c.scale(2.56,2.56);
  c.lineCap=c.lineJoin='round';
  function gradient(top,bottom){
    const g=c.createLinearGradient(0,0,0,100);
    g.addColorStop(0,top);g.addColorStop(1,bottom);return g;
  }
  function rect(y,w,r,color){
    c.beginPath();c.roundRect((100-w)/2,y,w,w,r);c.fillStyle=color;c.fill();
  }
  function stroke(d,width,color){
    c.strokeStyle=color;c.lineWidth=width;c.stroke(new Path2D(d));
  }
  function dot(x,y,rx,ry=rx,angle=0){
    c.beginPath();c.ellipse(x,y,rx,ry,angle,0,Math.PI*2);c.fill();
  }
  rect(0,100,3,rim);
  rect(0,100,3,gradient('#ffffff42','#32213215'));
  rect(5,90,1.4,'#61412424');
  rect(6,88,1,gradient('#fffbf3','#f6ecdc'));
  // Clef, beamed notes, two quavers and the scattered rays around the star.
  c.fillStyle=rim;
  stroke('M17 26C26 28 26 18 19 19C15 19 15 23 18 24 M19 27C11 28 10 20 16 17C24 12 18 7 16 11Q14 13 21 28Q22 33 17 31',2,rim);
  stroke('M73 18L80 11L89 16L82 23 M78 14L86 19 M14 87L20 77Q23 79 23 82 M85 88L79 77L86 80',2.8,rim);
  dot(72,18,3.5,2,.4);dot(81,23,3.5,2,.4);
  dot(13,87,3.5,2,-.6);dot(84,88,3.5,2,-.4);
  stroke('M12 34L17 37M11 48H13M11 63L17 60M13 73L20 69M28 12L32 19M50 11V14M66 12L62 19M90 29L84 33M90 45H88M90 58L84 56M90 68L83 65M32 86L30 89M50 84V90M65 85L68 89',3.7,rim);
  dot(25,10,1.6);dot(68,9,1.5);dot(10,74,1.4);dot(91,70,1.3);
  const star='M45 23Q50 16 55 23L64 34L79 37Q87 39 82 46L72 58L73 73Q73 81 65 78L50 72L35 78Q27 81 27 73L28 58L18 46Q13 39 21 37L36 34Z';
  c.fillStyle=tint;c.fill(new Path2D(star));
  stroke(star,5.4,rim);
  if(compact){
    c.fillStyle='#392e26';
    c.textAlign='center';c.textBaseline='middle';c.font='bold 46px sans-serif';
    c.fillText(degree,50,52);
  }else stroke(lettering[syllable],5.8,ink);
  cache.set(key,canvas);
  return canvas;
}
