import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import S from '../ui-prototype/scene-color.js';
import Auto from '../ui-prototype/auto-adjust.js';
import {adaptIndex} from '../desktop-prototype/frontend-transforms.mjs';
import {selectRuntimeFiles} from '../desktop-prototype/runtime-manifest.mjs';

const {computeAutoTone:tone,computeAutoWhiteBalance:wb}=Auto;
function scene(pixels,storage='f32'){
  const values=pixels.flatMap(p=>typeof p==='number'?[p,p,p,1]:p);
  return {width:pixels.length,height:1,colorContract:{processingModel:S.model,storage},
    data:storage==='f16'?Uint16Array.from(values,S.toHalf):Float32Array.from(values)};
}
const legacy=(rgb,ArrayType=Uint8ClampedArray)=>({width:1,height:1,data:new ArrayType([...rgb,255])});
const {balance:B}=S;
function uv(rgb){
  const [x,y,z]=S.transform(rgb,S.xyz.dwg),d=x+15*y+3*z;
  return [4*x/d,9*y/d];
}
function distance(rgb,settings){
  const matrix=B.prepare(settings);
  const [u,v]=uv(matrix?B.apply(matrix,...rgb):rgb),[u0,v0]=uv([1,1,1]);
  return Math.hypot(u-u0,v-v0);
}
const illuminant=(temperature,tint)=>B.apply(B.prepare({temperature,tint}),.18,.18,.18);
const limits={exposure:[-2.5,2.5],contrast:[-20,25],highlights:[-55,15],shadows:[-10,45],
  whites:[-25,25],blacks:[-25,20],temperature:[-65,65],tint:[-50,50]};
function bounds(frame){
  const t=tone(frame),b=wb(frame);
  assert.deepEqual(Object.keys(t),[...Object.keys(limits).slice(0,6),'metrics']);
  assert.deepEqual(Object.keys(b),['temperature','tint','metrics']);
  for(const [k,[lo,hi]] of Object.entries(limits)){
    const value=t[k]??b[k];
    assert.ok(value>=lo&&value<=hi&&Number.isInteger(value*(k==='exposure'?20:1)),k+' '+value);
  }
  for(const m of [t.metrics,b.metrics])assert.ok(Object.values(m).every(Number.isFinite));
}

for(const ev of [-1.8,0,1.5])test('DWG gray field at '+ev+' EV',()=>{
  const f=scene([.18*2**ev]);
  assert.ok(Math.abs(tone(f).exposure+ev)<.2);
  bounds(f);
});
test('flat and wide log ranges, shadow protection',()=>{
  const flat=tone(scene([.15,.17,.18,.19,.21])),wide=tone(scene([.001,.002,.18,.6,1.4]));
  assert.ok(flat.contrast>wide.contrast&&wide.shadows>flat.shadows);
  assert.ok(wide.highlights<0&&wide.whites<0);
});
test('hot HDR tail limits exposure without clipping input',()=>{
  const mid=Array(95).fill(.024),hot=tone(scene([...mid,...Array(5).fill(3)]));
  assert.ok(hot.exposure<tone(scene([...mid,...Array(5).fill(.2)])).exposure);
  assert.equal(hot.metrics.p99,3);
  assert.ok(hot.highlights<0);
});
test('low-key scene guard and black',()=>{
  assert.ok(tone(scene([.0005,.001,.002,.003])).exposure<.6);
  assert.equal(tone(scene([0])).exposure,0);
});
test('percentile interpolation, alpha and nonfinite handling',()=>{
  const m=tone(scene([0,1,[5,4,3,0],[NaN,1,1,1],[1,1,1,-1]])).metrics;
  assert.equal(m.samples,2);
  for(const [k,p] of Object.entries({p01:.01,p05:.05,p10:.1,p25:.25,p50:.5,p75:.75,p90:.9,p98:.98,p99:.99,p995:.995}))
    assert.ok(Math.abs(m[k]-p)<1e-6,k);
});
test('SDR linearization and Rec.709',()=>{
  for(const Type of [Uint8Array,Uint8ClampedArray]){
    const f=legacy([118,118,118],Type);
    assert.equal(tone(f).exposure,0);
    assert.ok(Math.abs(tone(f).metrics.p50-S.decode(118/255))<1e-6);
    assert.ok(Math.abs(tone(legacy([255,0,0],Type)).metrics.p50-.2126)<1e-6);
    bounds(f);
  }
});
test('deterministic bounded sampling on strided data without modifying input',()=>{
  const f=scene(Array.from({length:262144},(_,i)=>i%4===0 ? .6 : .12)),copy=f.data.slice();
  const a=tone(f);
  assert.equal(a.metrics.samples,65536);
  assert.ok(a.metrics.p50<.13&&a.metrics.p90>.59);
  assert.deepEqual(a,tone(Auto.sampleFrame(f)));
  assert.deepEqual(f.data,copy);
});
test('invalid layout, transparent, out of range, clipped and nonfinite inputs',()=>{
  assert.throws(()=>tone({width:1,height:1,data:new Uint8Array(3)}));
  assert.throws(()=>wb({width:1,height:1,data:new Uint16Array(4)}));
  for(const p of [[1,2,3,0],[-1,-1,-1,1],[Infinity,1,1,1],[1,.2,.1,1],[1e20,1e20,1e20,1]]){
    const f=scene([p]);bounds(f);assert.equal(wb(f).metrics.samples,0);
  }
});
for(const [t,g] of [[45,0],[-45,0],[0,35],[0,-35],[35,25],[-35,-25]])test('CAT16 correction for '+t+', '+g,()=>{
  const rgb=illuminant(t,g),f=scene([.1,.4,.8,1,1.5].map(a=>[...rgb.map(v=>v*a),1]));
  const result=wb(f);
  if(t)assert.ok(result.temperature*t<0);
  if(g)assert.ok(result.tint*g<0);
  const d=distance(rgb,result);
  assert.ok(d<.002,JSON.stringify({d,result}));
  bounds(f);
});
test('neutral gray has a deadzone in both color spaces',()=>{
  for(const f of [scene([.03,.18,.22,.7]),legacy([127,127,127]),scene([[...illuminant(.8,0),1]])]){
    assert.equal(wb(f).temperature,0);assert.equal(wb(f).tint,0);
  }
});
test('saturated blue and red fields retain color',()=>{
  for(const rgb of [[.04,.17,.78],[.87,.05,.035]]){
    const f=scene([[...S.transform(rgb,S.matrix('srgb','dwg')),1]]);
    for(const input of [f,legacy(rgb.map(v=>Math.round(255*S.encode(v))))]){
      assert.ok(Math.abs(wb(input).temperature)<10&&Math.abs(wb(input).tint)<10);
    }
  }
});
test('neutral cluster survives a larger saturated region',()=>{
  const white=illuminant(20,0),f=scene([[...white,1],...Array(10).fill([.6,.08,.05,1])]);
  assert.ok(distance(white,wb(f))<.002);
});
test('SDR cast corrected in linear space',()=>{
  const rgb=illuminant(-25,20),bytes=S.transform(rgb,S.matrix('dwg','srgb')).map(x=>Math.round(S.encode(x)*255));
  const result=wb(legacy(bytes));
  assert.ok(distance(rgb,result)<.002);
});
test('binary16 and float32 parity, including binary16 fallback',()=>{
  const pixels=Array.from({length:1024},(_,i)=>[...illuminant(20,-10).map(x=>x*(.1+i/700)),1]);
  const h=scene(pixels,'f16'),f=scene(pixels);
  for(const key of Object.keys(limits)){
    const compute=['temperature','tint'].includes(key)?wb:tone;
    assert.ok(Math.abs(compute(h)[key]-compute(f)[key])<=(key==='exposure' ? .05 : 1));
  }
  const context={SceneColor:S,Uint16Array,Float32Array,Float16Array:undefined};
  runInNewContext(readFileSync(new URL('../ui-prototype/auto-adjust.js',import.meta.url),'utf8'),context);
  assert.equal(context.AutoAdjust.computeAutoTone(h).exposure,tone(h).exposure);
  assert.equal(context.AutoAdjust.computeAutoWhiteBalance(h).temperature,wb(h).temperature);
});
test('desktop selector and adapted document include the shared module',()=>{
  const html=adaptIndex(readFileSync(new URL('../ui-prototype/index.html',import.meta.url),'utf8'));
  assert.ok(html.indexOf('src="/auto-adjust.js"')>html.indexOf('src="/scene-color.js"'));
  assert.deepEqual(selectRuntimeFiles(['ui-prototype/auto-adjust.js']),['ui-prototype/auto-adjust.js']);
});
