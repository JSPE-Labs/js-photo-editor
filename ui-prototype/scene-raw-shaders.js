// Both entry paths work in normalized, pre-WB sensor units. G2 is
// calibrated to G1's scale before either pass uses a green sample.
function rawShader(normalized){
  return `
struct Params {
  size:vec4u, // sensor width, height, halo start, halo rows
  core:vec4u, // output start/rows (fit half: core width/height), Bayer phase, flip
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
${normalized?'':fitHalfShader}
`;
}

// Only colorFitHalfPass uses this view of binding 2. The first 16 bytes
// are cleared per stripe and travel in the same copy/map as the pixels.
const fitHalfShader=`
struct FitOutput {
  inverseMin:atomic<u32>, high:atomic<u32>, negative:atomic<u32>, aboveOne:atomic<u32>,
  pixels:array<vec2u>
};
@group(0) @binding(2) var<storage,read_write> fitOut:FitOutput;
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
@compute @workgroup_size(128) fn colorFitHalfPass(
 @builtin(global_invocation_id) id:vec3u,@builtin(local_invocation_index) lane:u32){
 let n=id.x;
 let w=p.core.x;let h=p.core.y;let flip=p.core.w;
 var stats=vec4u(0u);
 if(n<w*h){
   let x=n%w;let y=n/w;
   let v=developColor(vec2i(p.tile.zw+vec2u(x,y)));
   let dx=select(x,w-1u-x,(flip&1u)!=0u);
   let dy=select(y,h-1u-y,(flip&2u)!=0u);
   let dst=select(dy*w+dx,dx*h+dy,flip>=4u);
   fitOut.pixels[dst]=vec2u(f32ToHalfRne(v.r)|(f32ToHalfRne(v.g)<<16u),f32ToHalfRne(v.b));

   // NaNs and infinities sort outside the finite interval. Both signs of
   // zero are distinct for extrema but neither increments the negative count.
   let k=vec3u(ordered(v.r),ordered(v.g),ordered(v.b));
   let neg=select(vec3u(0u),vec3u(1u),k<vec3u(0x7fffffffu));
   let over=select(vec3u(0u),vec3u(1u),k>vec3u(0xbf800000u));
   stats=vec4u(~min(k.x,min(k.y,k.z)),max(k.x,max(k.y,k.z)),
               neg.x+neg.y+neg.z,over.x+over.y+over.z);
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
`;

export const sceneRawShader=rawShader(false);
export const sceneNormalizedRawShader=rawShader(true);
