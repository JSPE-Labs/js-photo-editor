// Both entry paths work in normalized, pre-WB sensor units. G2 is
// calibrated to G1's scale before either pass uses a green sample.
function rawShader(normalized){
  return `
struct Params {
  size:vec4u, // sensor width, height, halo start, halo rows
  core:vec4u, // output start/rows (packed/fit: display or core width/height), Bayer phase, flip (+ optional statsMinY<<4)
  camera:array<vec4f,3>, black:vec4f, white:vec4f, wb:vec4f,
  tile:vec4u // mosaic pitch and base in samples, core left and top in tile
};
@group(0) @binding(0) var<storage,read> mosaic:array<${normalized?'f32':'u32'}>;
@group(0) @binding(1) var<storage,read_write> greens:array<f32>;
@group(0) @binding(2) var<storage,read_write> outputRGB:array<vec4f>;
@group(0) @binding(3) var<uniform> p:Params;
fn cfa4(t:vec2i)->u32 {
  let site=u32((t.y&1)*2+(t.x&1));
  return (p.core.z>>(site*2u))&3u;
}
fn color(t:vec2i)->u32 {
  let c=cfa4(t);
  return select(c,1u,c==3u);
}
fn mirror(t:vec2i)->vec2i {let end=vec2i(p.size.xy)-1;return end-abs(end-abs(t));}
fn sensor(t:vec2i)->f32 {
  let xy=mirror(t);
  let c=cfa4(xy);
  let i=p.tile.y+u32(xy.y)*p.tile.x+u32(xy.x);
  ${normalized?'let q=mosaic[i];':`
  let dn=f32((mosaic[i>>1u]>>((i&1u)*16u))&65535u);
  let q=(dn-p.black[c])/(p.white[c]-p.black[c]);`}
  return select(q,q*(p.wb.w/p.wb.y),c==3u);
}
fn green(t:vec2i)->f32 {
 let xy=mirror(t);return greens[(u32(xy.y)-p.size.z)*p.size.x+u32(xy.x)];
}
const X=vec2i(1,0);const Y=vec2i(0,1);
fn axis(t:vec2i,d:vec2i,c:f32,gain:f32)->vec2f {
 let a=sensor(t-d);let b=sensor(t+d);
 let ca=sensor(t-d-d);let cb=sensor(t+d+d);
 let mx=max(max(a,b),max(c,max(ca,cb)));
 let strength=mix(gain*(1.0+.20*(1.-smoothstep(.05,.4,mx))),1.,smoothstep(.70,.96,mx));
 let grad=abs(a-b)+abs(2.*c-ca-cb)*strength;
 let u=grad+.4*abs(c-ca)*strength;let v=grad+.4*abs(c-cb)*strength;
 let noise=.003+.012*max(0.,mx);
 let wa=1./(noise*noise+u*u);let wb=1./(noise*noise+v*v);
 let lo=min(a,b);let hi=max(a,b);
 let estimate=(wa*(a+.5*(c-ca)*strength)+wb*(b+.5*(c-cb)*strength))/(wa+wb);
 let slack=(1.-smoothstep(.05,.4,mx))*min(.16*max(0.,lo),.22*abs(a-b)+.09*abs(2.*c-ca-cb)*strength);
 return vec2f(clamp(estimate,lo-slack,hi+slack)*(wa+wb),wa+wb);
}
@compute @workgroup_size(128) fn greenPass(@builtin(global_invocation_id) id:vec3u){
 let n=id.x;if(n>=p.size.x*p.size.w){return;}
 let t=vec2i(i32(n%p.size.x),i32(n/p.size.x+p.size.z));let c=color(t);let q=sensor(t);
 var g=q;
 if(c!=1u){let v=axis(t,X,q,p.wb[c])+axis(t,Y,q,p.wb[c]);g=v.x/v.y;}
 greens[n]=g;
}
fn interp(t:vec2i,g:f32,channel:u32,c:u32,peak:f32)->f32 {
 if(channel==c){return sensor(t);}
 let axial=c==1u;
 let d=select(Y,X,color(t+X)==channel);
 let a=select(X+Y,d,axial);let b=select(X-Y,d,axial);
 let s=vec4f(sensor(t-a),sensor(t+a),sensor(t-b),sensor(t+b));
 let gs=vec4f(green(t-a),green(t+a),green(t-b),green(t+b));
 let lo=min(min(s.x,s.y),min(s.z,s.w));let hi=max(max(s.x,s.y),max(s.z,s.w));
 let gain=p.wb[channel];
 let grad=abs(gs-g)+.25*abs(gs-gs.yxwz)+.12*gain*abs(s-s.yxwz);
 let eps=.009+.035*max(0.,g);
 let w=1./(eps*eps+grad*grad);
 let alpha=w/dot(w,vec4f(1.));
 let mean=dot(s,alpha);let guide=dot(gs,alpha);
 let delta=(g-guide)/gain;
 let bound=smoothstep(.65,.90,peak);
 let edge=smoothstep(.1,.55,abs(g-guide)/(.03+max(g,guide)));
 let raw=mean+delta;
 let v=mix(raw,clamp(raw,lo,hi),max(bound,edge));
 return clamp(v,min(0.,lo),max(1.,hi));
}
// Smooth positive part with identity beyond 0.001. Both joins have matched slopes.
fn pos(x:vec3f)->vec3f {
 let u=clamp(x*1000.,vec3f(0.),vec3f(1.));return x*u*(2.-u);
}
fn recover(q:vec3f,measured:vec3f)->vec3f {
 if(all(q<vec3f(.85))&&all(q>vec3f(-1024.))&&all(p.wb.xyz>vec3f(0.))&&all(p.wb.xyz<=vec3f(1024.))){
   return measured+vec3f(0.);
 }
 let w=smoothstep(vec3f(.85),vec3f(.995),q);
 // Soft sensor ceiling. Use original, untruncated q for all clip evidence.
 let cam=measured-pos((q-.999)*p.wb.xyz);
 let a=cam.yzx;let b=cam.zxy;
 let upper=a+pos(b-a);
 let strength=smoothstep(vec3f(.23),vec3f(.99),q);
 let pressure=1.-(1.-w.yzx)*(1.-w.zxy);
 let support=pressure*strength.yzx*strength.zxy;
 let gap=p.wb.yzx+p.wb.zxy-1.-p.wb.xyz;
 let range=.55*smoothstep(vec3f(-.015),vec3f(.295),gap)+.45*smoothstep(vec3f(.74),vec3f(1.2),gap);
 let u=smoothstep(vec3f(.07),vec3f(.94),q);
 let broaden=1.-(1.-u)*(1.-u)*(1.-u)*(1.-u)*(1.-u);
 let soft=cam+support*range*broaden*pos(upper-cam)*vec3f(1.,0.,1.);
 let j=soft.yzx;let k=soft.zxy;
 let dif=j-k;
 let bias=.47*dif*dif/((j+k)*(j+k)+.001);
 let donor=.5*(j+k+w.yzx*pos(k-j)+w.zxy*pos(j-k))-bias*(pos(dif)*(1.-w.zxy)+pos(-dif)*(1.-w.yzx));
 return soft+w*pos(donor-soft);
}
fn developColor(t:vec2i)->vec3f {
 let c=color(t);
 var peak=sensor(t);
 for(var j=-1;j<=1;j++){for(var i=-1;i<=1;i++){peak=max(peak,sensor(t+vec2i(i,j)));}}
 let g=green(t);
 let r=interp(t,g,0u,c,peak);let b=interp(t,g,2u,c,peak);
 // Bound only reconstructed channels. The measured CFA component remains exact.
 var q=vec3f(r,g,b);
 if(peak>.09){
 var low=vec3f(1e8);var high=vec3f(-1e8);
 for(var j=-3;j<=3;j++){for(var i=-3;i<=3;i++){
   let at=t+vec2i(i,j);let k=color(at);let val=sensor(at);
   low[k]=min(low[k],val);high[k]=max(high[k],val);
 }}
 let measured=vec3f(r,g,b);let rgb=measured*p.wb.xyz;
 let nearby=smoothstep(.09,.17,peak)*smoothstep(.68,.96,max(high.y,max(high.r,high.b)));
 let risk=nearby*(1.-smoothstep(.90,.995,g));
 let deficit=min(rgb.r,rgb.b)-g;
 let hazard=smoothstep(-.025,.005,deficit+.13*(max(rgb.r,rgb.b)-g));
 let ceiling=vec2f(g)-.135*max(rgb.br-g,vec2f(0.));
 let rb=mix(rgb.rb,min(rgb.rb,ceiling),hazard*risk);
 let estimate=mix(g,max(g,min(rgb.r,rgb.b)),hazard*risk);
 let adjusted=vec3f(rb.x,min(estimate,3.12*rgb.b),max(rb.y,.312*estimate));
 let limited=clamp(adjusted/p.wb.xyz,max(low,vec3f(0.)),max(high,vec3f(0.)));
 q=mix(measured,limited,nearby);
 q[c]=measured[c];
 }
 let v=recover(q,q*p.wb.xyz);
 return vec3f(dot(p.camera[0].xyz,v),dot(p.camera[1].xyz,v),dot(p.camera[2].xyz,v));
}
@compute @workgroup_size(128) fn colorPass(@builtin(global_invocation_id) id:vec3u){
 let n=id.x;if(n>=p.size.x*p.core.y){return;}
 let t=vec2i(i32(n%p.size.x),i32(n/p.size.x+p.core.x));
 outputRGB[n]=vec4f(developColor(t),1);
}
${packedAndFitShader(!normalized)}
`;
}

// Packed oriented RGB32F / RGB16F output + pre-storage range/stats reduction,
// plus legacy colorFitHalfPass and GPU-Fit tile pass with disjoint stats ownership.
function packedAndFitShader(includeFitHalf){
  return `
struct PackedOutput {
  inverseMin:atomic<u32>, high:atomic<u32>, negative:atomic<u32>, aboveOne:atomic<u32>,
  words:array<u32>
};
@group(0) @binding(2) var<storage,read_write> packedOut:PackedOutput;
var<workgroup> partials:array<vec4u,128>;

// Integer RNE avoids implementation-dependent half conversion and flushing.
// Out-of-range stripes are rejected using the original f32 keys below.
fn f32ToHalfRne(v:f32)->u32 {
 let bits=bitcast<u32>(v);
 let sign=(bits>>16u)&0x8000u;
 let a=bits&0x7fffffffu;
 if(a<0x33000000u){return sign;}
 if(a>0x477fe000u){return sign|0x7c00u;}
 if(a>=0x38800000u){
   return sign|((a-0x38000000u+0xfffu+((a>>13u)&1u))>>13u);
 }
 let shift=126u-(a>>23u);
 let m=(a&0x7fffffu)|0x800000u;
 let bias=(1u<<(shift-1u))-1u+((m>>shift)&1u);
 return sign|((m+bias)>>shift);
}
fn ordered(v:f32)->u32 {
 let b=bitcast<u32>(v);
 return select(b^0x80000000u,~b,b>=0x80000000u);
}
fn sampleStats(v:vec3f)->vec4u {
 let k=vec3u(ordered(v.r),ordered(v.g),ordered(v.b));
 let neg=select(vec3u(0u),vec3u(1u),k<vec3u(0x7fffffffu));
 let over=select(vec3u(0u),vec3u(1u),k>vec3u(0xbf800000u));
 return vec4u(~min(k.x,min(k.y,k.z)),max(k.x,max(k.y,k.z)),
              neg.x+neg.y+neg.z,over.x+over.y+over.z);
}
fn displayToSensor(outX:u32,outY:u32,dispW:u32,dispH:u32,flip:u32)->vec2i {
 let swap=flip>=4u;
 let coreW=select(dispW,dispH,swap);
 let coreH=select(dispH,dispW,swap);
 let fx=select(outX,outY,swap);
 let fy=select(outY,outX,swap);
 let cx=select(fx,coreW-1u-fx,(flip&1u)!=0u);
 let cy=select(fy,coreH-1u-fy,(flip&2u)!=0u);
 return vec2i(p.tile.zw+vec2u(cx,cy));
}
fn reduceStatsPacked(lane:u32,stats:vec4u) {
 partials[lane]=stats;
 for(var step=64u;step>0u;step=step>>1u){
   workgroupBarrier();
   if(lane<step){
     let a=partials[lane];let b=partials[lane+step];
     partials[lane]=vec4u(max(a.xy,b.xy),a.zw+b.zw);
   }
 }
 if(lane==0u){
   let s=partials[0];
   atomicMax(&packedOut.inverseMin,s.x);atomicMax(&packedOut.high,s.y);
   atomicAdd(&packedOut.negative,s.z);atomicAdd(&packedOut.aboveOne,s.w);
 }
}
@compute @workgroup_size(128) fn colorPackedF32Pass(
 @builtin(global_invocation_id) id:vec3u,@builtin(local_invocation_index) lane:u32){
 let n=id.x;
 let dispW=p.core.x;let dispH=p.core.y;let flip=p.core.w&7u;
 let total=dispW*dispH;
 var stats=vec4u(0u);
 if(n<total){
   let v=developColor(displayToSensor(n%dispW,n/dispW,dispW,dispH,flip));
   let at=n*3u;
   packedOut.words[at]=bitcast<u32>(v.r);
   packedOut.words[at+1u]=bitcast<u32>(v.g);
   packedOut.words[at+2u]=bitcast<u32>(v.b);
   stats=sampleStats(v);
 }
 reduceStatsPacked(lane,stats);
}
@compute @workgroup_size(128) fn colorPackedF16Pass(
 @builtin(global_invocation_id) id:vec3u,@builtin(local_invocation_index) lane:u32){
 let pair=id.x;
 let dispW=p.core.x;let dispH=p.core.y;let flip=p.core.w&7u;
 let total=dispW*dispH;
 let pairs=(total+1u)>>1u;
 var stats=vec4u(0u);
 if(pair<pairs){
   let idxA=pair*2u;
   let vA=developColor(displayToSensor(idxA%dispW,idxA/dispW,dispW,dispH,flip));
   let aR=f32ToHalfRne(vA.r);let aG=f32ToHalfRne(vA.g);let aB=f32ToHalfRne(vA.b);
   stats=sampleStats(vA);
   var bR=0u;var bG=0u;var bB=0u;
   let idxB=idxA+1u;
   if(idxB<total){
     let vB=developColor(displayToSensor(idxB%dispW,idxB/dispW,dispW,dispH,flip));
     bR=f32ToHalfRne(vB.r);bG=f32ToHalfRne(vB.g);bB=f32ToHalfRne(vB.b);
     let sB=sampleStats(vB);
     stats=vec4u(max(stats.xy,sB.xy),stats.zw+sB.zw);
   }
   let at=pair*3u;
   packedOut.words[at]=aR|(aG<<16u);
   packedOut.words[at+1u]=aB|(bR<<16u);
   packedOut.words[at+2u]=bG|(bB<<16u);
 }
 reduceStatsPacked(lane,stats);
}
${includeFitHalf?`
struct FitOutput {
  inverseMin:atomic<u32>, high:atomic<u32>, negative:atomic<u32>, aboveOne:atomic<u32>,
  pixels:array<vec2u>
};
@group(0) @binding(2) var<storage,read_write> fitOut:FitOutput;
@compute @workgroup_size(128) fn colorFitHalfPass(
 @builtin(global_invocation_id) id:vec3u,@builtin(local_invocation_index) lane:u32){
 let n=id.x;
 let w=p.core.x;let h=p.core.y;let flip=p.core.w&7u;let statsMinY=p.core.w>>4u;
 var stats=vec4u(0u);
 if(n<w*h){
   let x=n%w;let y=n/w;
   let v=developColor(vec2i(p.tile.zw+vec2u(x,y)));
   let dx=select(x,w-1u-x,(flip&1u)!=0u);
   let dy=select(y,h-1u-y,(flip&2u)!=0u);
   let dispY=select(dy,dx,flip>=4u);
   let dst=select(dy*w+dx,dx*h+dy,flip>=4u);
   fitOut.pixels[dst]=vec2u(f32ToHalfRne(v.r)|(f32ToHalfRne(v.g)<<16u),f32ToHalfRne(v.b));
   if(dispY>=statsMinY){
     stats=sampleStats(v);
   }
 }
 partials[lane]=stats;
 for(var step=64u;step>0u;step=step>>1u){
   workgroupBarrier();
   if(lane<step){
     let a=partials[lane];let b=partials[lane+step];
     partials[lane]=vec4u(max(a.xy,b.xy),a.zw+b.zw);
   }
 }
 if(lane==0u){
   let s=partials[0];
   atomicMax(&fitOut.inverseMin,s.x);atomicMax(&fitOut.high,s.y);
   atomicAdd(&fitOut.negative,s.z);atomicAdd(&fitOut.aboveOne,s.w);
 }
}
`:''}
`;
}

// GPU Area-Box Fit Downscale shader (exact integer 2^-24 accumulation for f16 horizontal
// pass + block-floating-point 64-bit integer accumulation for vertical pass, outputting
// tightly packed RGB32F Fit rows = ~23 MB total readback at 102MP!).
export const sceneFitReduceShader=`
struct FitParams {
  dim:vec4u,    // fitW, stripeSrcRows, fitSliceRows, srcDisplayW
  origin:vec4u, // srcY0, fitY0, reserved, reserved
  invX:vec4f,   // i0 (12-bit), i1 (12-bit), i2 (24-bit), reserved  (1 / sx)
  invY:vec4f,   // i0 (12-bit), i1 (12-bit), i2 (24-bit), reserved  (1 / sy)
};
struct Span {
  first:u32,
  last:u32,
  leftQ:u32,    // Q26 (round(left * 2^26)) for both horizontal and vertical axes
  rightQ:u32,   // Q26 (round(right * 2^26)) for both horizontal and vertical axes
};
@group(0) @binding(0) var<storage,read> srcBuf:array<u32>;
@group(0) @binding(1) var<storage,read> spans:array<Span>;
@group(0) @binding(2) var<storage,read_write> dstBuf:array<u32>;
@group(0) @binding(3) var<uniform> fp:FitParams;

fn i64FromI32(v:i32)->vec2u {
  return vec2u(bitcast<u32>(v),select(0u,0xffffffffu,v<0));
}
fn i64Add(a:vec2u,b:vec2u)->vec2u {
  let lo=a.x+b.x;
  let carry=select(0u,1u,lo<a.x);
  return vec2u(lo,a.y+b.y+carry);
}
fn i64MulI32U32(a:i32,b:u32)->vec2u {
  let neg=a<0;
  let ua=select(u32(a),u32(-a),neg);
  let a0=ua&0xffffu;let a1=ua>>16u;
  let b0=b&0xffffu;let b1=b>>16u;
  let p00=a0*b0;let p01=a0*b1;let p10=a1*b0;let p11=a1*b1;
  let mid1=(p00>>16u)+(p01&0xffffu)+(p10&0xffffu);
  let lo=(p00&0xffffu)|((mid1&0xffffu)<<16u);
  let hi=p11+(p01>>16u)+(p10>>16u)+(mid1>>16u);
  if(!neg||(lo==0u&&hi==0u)){return vec2u(lo,hi);}
  let nlo=(~lo)+1u;
  return vec2u(nlo,(~hi)+select(0u,1u,nlo==0u));
}
fn i64Shl(a:vec2u,shift:u32)->vec2u {
  return vec2u(a.x<<shift,(a.y<<shift)|(a.x>>(32u-shift)));
}
// Exact 3-limb (12+12+24 bit) product of signed i64 * pre-split inv(i0, i1, i2) * 2^expBias
fn i64ScaleToF32(v:vec2u,inv:vec4f,expBias:i32)->f32 {
  let neg=(v.y&0x80000000u)!=0u;
  var lo=v.x;var hi=v.y;
  if(neg){lo=(~lo)+1u;hi=(~hi)+select(0u,1u,lo==0u);}
  if(hi==0u&&lo==0u){return 0.0;}
  var top24:u32;var rem24:u32;var expShift:i32;
  if(hi!=0u){
    let lz=countLeadingZeros(hi);
    let top32=select((hi<<lz)|(lo>>(32u-lz)),hi,lz==0u);
    top24=top32>>8u;
    expShift=i32(32u-lz)+8;
    let remHi=top32&0xffu;
    let remLo=select(lo<<lz,lo,lz==0u);
    rem24=(remHi<<16u)|(remLo>>16u);
  }else{
    let lz=countLeadingZeros(lo);
    let top32=lo<<lz;
    top24=top32>>8u;
    expShift=8-i32(lz);
    rem24=(top32&0xffu)<<16u;
  }
  let n0=ldexp(f32(top24>>12u),expShift+12+expBias);
  let n1=ldexp(f32(top24&0xfffu),expShift+expBias);
  let n2=ldexp(f32(rem24),expShift-24+expBias);
  let pHi=n0*inv.x;
  let pMid=n0*inv.y+n1*inv.x;
  let pLo=n0*inv.z+n1*inv.y+n2*inv.x;
  let mag=pHi+(pMid+pLo);
  return select(mag,-mag,neg);
}
// Exact conversion of finite binary16 in [-64, 64] to signed i32 (units of 2^-24).
// Values with |v| > 64 are caught by the 16B stats header and replayed in wide mode.
fn halfToFixed24(h:u32)->i32 {
  let exp=(h>>10u)&31u;
  if(exp>21u){return 0;}
  let mant=h&1023u;
  var mag:u32;
  if(exp==0u){mag=mant;}
  else{mag=(1024u|mant)<<(exp-1u);}
  return select(i32(mag),-i32(mag),(h&0x8000u)!=0u);
}

// Pass 3: Horizontal exact integer area reduction from fitOut (u16 RGB+pad after 16B header)
// to horizOut (tightly packed f32 RGB, fitW * stripeSrcRows * 3 u32s).
// Uses Q26 weights so up to 64 samples of +-64.0 fit safely inside signed 64-bit (<= 2^62).
@compute @workgroup_size(16,8) fn fitHorizPass(@builtin(global_invocation_id) id:vec3u){
  let ox=id.x;let sy=id.y;
  let fitW=fp.dim.x;let srcRows=fp.dim.y;let srcW=fp.dim.w;
  if(ox>=fitW||sy>=srcRows){return;}
  let sp=spans[ox];
  let rowBase=4u+sy*srcW*2u; // +4 u32 skips 16B FitOutput stats header!
  let p0=rowBase+sp.first*2u;
  let w0=srcBuf[p0];let w1=srcBuf[p0+1u];
  var accR=i64MulI32U32(halfToFixed24(w0&0xffffu),sp.leftQ);
  var accG=i64MulI32U32(halfToFixed24(w0>>16u),sp.leftQ);
  var accB=i64MulI32U32(halfToFixed24(w1&0xffffu),sp.leftQ);

  var intR=vec2u(0u);var intG=vec2u(0u);var intB=vec2u(0u);
  for(var i=sp.first+1u;i<sp.last;i++){
    let pi=rowBase+i*2u;
    let a=srcBuf[pi];let b=srcBuf[pi+1u];
    intR=i64Add(intR,i64FromI32(halfToFixed24(a&0xffffu)));
    intG=i64Add(intG,i64FromI32(halfToFixed24(a>>16u)));
    intB=i64Add(intB,i64FromI32(halfToFixed24(b&0xffffu)));
  }
  accR=i64Add(accR,i64Shl(intR,26u));
  accG=i64Add(accG,i64Shl(intG,26u));
  accB=i64Add(accB,i64Shl(intB,26u));

  if(sp.last>sp.first){
    let pl=rowBase+sp.last*2u;
    let wl0=srcBuf[pl];let wl1=srcBuf[pl+1u];
    accR=i64Add(accR,i64MulI32U32(halfToFixed24(wl0&0xffffu),sp.rightQ));
    accG=i64Add(accG,i64MulI32U32(halfToFixed24(wl0>>16u),sp.rightQ));
    accB=i64Add(accB,i64MulI32U32(halfToFixed24(wl1&0xffffu),sp.rightQ));
  }
  let dst=(sy*fitW+ox)*3u;
  dstBuf[dst]=bitcast<u32>(i64ScaleToF32(accR,fp.invX,-50));
  dstBuf[dst+1u]=bitcast<u32>(i64ScaleToF32(accG,fp.invX,-50));
  dstBuf[dst+2u]=bitcast<u32>(i64ScaleToF32(accB,fp.invX,-50));
}

fn f32BitsToBlockFixed(bits:u32,maxExp:u32)->i32 {
  let a=bits&0x7fffffffu;
  if(a==0u){return 0;}
  let exp=a>>23u;
  var q29:u32;
  if(maxExp==0u){
    // All inputs in span are subnormal (exp==0): scale is 2^-149; shift left by 6 -> 2^-155
    q29=(a&0x7fffffu)<<6u;
  }else if(exp==0u){
    let shift=maxExp-1u;
    if(shift>=30u){q29=0u;}
    else{q29=((a&0x7fffffu)<<6u)>>shift;}
  }else{
    let shift=maxExp-exp;
    if(shift>=30u){q29=0u;}
    else{q29=(((a&0x7fffffu)|0x800000u)<<6u)>>shift;}
  }
  return select(i32(q29),-i32(q29),(bits&0x80000000u)!=0u);
}

// Pass 4: Vertical exact block-floating-point 64-bit integer area reduction from
// horizOut (f32 RGB) to packed RGB32F Fit tile (fitW * fitSliceRows * 3 u32s).
@compute @workgroup_size(16,8) fn fitVertPass(@builtin(global_invocation_id) id:vec3u){
  let ox=id.x;let localOy=id.y;
  let fitW=fp.dim.x;let sliceOy=fp.dim.z;
  if(ox>=fitW||localOy>=sliceOy){return;}
  let oy=fp.origin.y+localOy;
  let srcY0=fp.origin.x;
  let sp=spans[oy];
  let fy=sp.first-srcY0;
  let ly=sp.last-srcY0;

  var maxExp=vec3u(0u);
  for(var iy=fy;iy<=ly;iy++){
    let idx=(iy*fitW+ox)*3u;
    let br=(srcBuf[idx]>>23u)&0xffu;
    let bg=(srcBuf[idx+1u]>>23u)&0xffu;
    let bb=(srcBuf[idx+2u]>>23u)&0xffu;
    maxExp=max(maxExp,vec3u(br,bg,bb));
  }

  let idx0=(fy*fitW+ox)*3u;
  var accR=i64MulI32U32(f32BitsToBlockFixed(srcBuf[idx0],maxExp.x),sp.leftQ);
  var accG=i64MulI32U32(f32BitsToBlockFixed(srcBuf[idx0+1u],maxExp.y),sp.leftQ);
  var accB=i64MulI32U32(f32BitsToBlockFixed(srcBuf[idx0+2u],maxExp.z),sp.leftQ);

  var intR=vec2u(0u);var intG=vec2u(0u);var intB=vec2u(0u);
  for(var iy=fy+1u;iy<ly;iy++){
    let idx=(iy*fitW+ox)*3u;
    intR=i64Add(intR,i64FromI32(f32BitsToBlockFixed(srcBuf[idx],maxExp.x)));
    intG=i64Add(intG,i64FromI32(f32BitsToBlockFixed(srcBuf[idx+1u],maxExp.y)));
    intB=i64Add(intB,i64FromI32(f32BitsToBlockFixed(srcBuf[idx+2u],maxExp.z)));
  }
  accR=i64Add(accR,i64Shl(intR,26u));
  accG=i64Add(accG,i64Shl(intG,26u));
  accB=i64Add(accB,i64Shl(intB,26u));

  if(ly>fy){
    let idxL=(ly*fitW+ox)*3u;
    accR=i64Add(accR,i64MulI32U32(f32BitsToBlockFixed(srcBuf[idxL],maxExp.x),sp.rightQ));
    accG=i64Add(accG,i64MulI32U32(f32BitsToBlockFixed(srcBuf[idxL+1u],maxExp.y),sp.rightQ));
    accB=i64Add(accB,i64MulI32U32(f32BitsToBlockFixed(srcBuf[idxL+2u],maxExp.z),sp.rightQ));
  }

  let biasR=select(i32(maxExp.x)-127-29-26,-155-26,maxExp.x==0u);
  let biasG=select(i32(maxExp.y)-127-29-26,-155-26,maxExp.y==0u);
  let biasB=select(i32(maxExp.z)-127-29-26,-155-26,maxExp.z==0u);

  let dst=(localOy*fitW+ox)*3u;
  dstBuf[dst]=bitcast<u32>(i64ScaleToF32(accR,fp.invY,biasR));
  dstBuf[dst+1u]=bitcast<u32>(i64ScaleToF32(accG,fp.invY,biasG));
  dstBuf[dst+2u]=bitcast<u32>(i64ScaleToF32(accB,fp.invY,biasB));
}
`;

export const sceneRawShader=rawShader(false);
export const sceneNormalizedRawShader=rawShader(true);
