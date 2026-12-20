// AHD equations adapted from LibRaw 0.22.1 / dcraw (LGPL-2.1 option, combined under GPL-3.0-or-later).
// Copyright 2019-2025 LibRaw LLC; dcraw copyright 1997-2018 Dave Coffin.
// See raw-gpu-LICENSE.md and vendor/libraw-wasm/LICENSE.LGPL.
export const rawAhdShader = `
struct Params { size:vec4u, core:vec4u, camera:array<vec4f,3>, xyz:array<vec4f,3> };
@group(0) @binding(0) var<storage,read> mosaic:array<u32>;
@group(0) @binding(1) var<storage,read_write> greens:array<u32>;
@group(0) @binding(2) var<storage,read_write> candidates:array<vec4u>;
@group(0) @binding(3) var<storage,read_write> labs:array<vec4u>;
@group(0) @binding(4) var<storage,read_write> homogeneity:array<u32>;
@group(0) @binding(5) var<storage,read_write> outputRGB:array<u32>;
@group(0) @binding(6) var<storage,read> cubeRoot:array<f32>;
@group(0) @binding(7) var<uniform> p:Params;
fn color(x:i32,y:i32)->u32 {
 let shift=u32((((y<<1)&14)+(x&1))<<1);let c=(p.core.z>>shift)&3u;return select(c,1u,c==3u);
}
fn raw(x:i32,y:i32)->i32 {let i=u32(clamp(y,0,i32(p.size.y)-1))*p.size.x+u32(clamp(x,0,i32(p.size.x)-1));return i32((mosaic[i>>1u]>>((i&1u)*16u))&65535u);}
fn localIndex(x:i32,y:i32)->u32 {return u32(clamp(y-i32(p.size.z),0,i32(p.size.w)-1))*p.size.x+u32(clamp(x,0,i32(p.size.x)-1));}
fn green(x:i32,y:i32,d:u32)->i32 {return i32((greens[localIndex(x,y)]>>(d*16u))&65535u);}
fn clipped(v:i32)->u32 {return u32(clamp(v,0,65535));}
fn packRGB(v:vec3u)->vec2u {return vec2u(v.x|(v.y<<16u),v.z);}
fn rgbAt(x:i32,y:i32,d:u32)->vec3u {let v=candidates[localIndex(x,y)];let a=v[d*2u];return vec3u(a&65535u,a>>16u,v[d*2u+1u]);}
fn signed16(v:u32)->i32 {return bitcast<i32>(v<<16u)>>16u;}
fn labAt(x:i32,y:i32,d:u32)->vec3i {let v=labs[localIndex(x,y)];return vec3i(signed16(v[d*2u]),signed16(v[d*2u]>>16u),signed16(v[d*2u+1u]));}
fn makeLab(v:vec3u)->vec2u {
 var xyz=vec3f(.5);
 for(var c=0u;c<3u;c++){xyz.x=xyz.x+p.xyz[0][c]*f32(v[c]);xyz.y=xyz.y+p.xyz[1][c]*f32(v[c]);xyz.z=xyz.z+p.xyz[2][c]*f32(v[c]);}
 xyz=vec3f(cubeRoot[u32(clamp(i32(xyz.x),0,65535))],cubeRoot[u32(clamp(i32(xyz.y),0,65535))],cubeRoot[u32(clamp(i32(xyz.z),0,65535))]);
 let lab=vec3i(vec3f(64.0*(116.0*xyz.y-16.0),32000.0*(xyz.x-xyz.y),12800.0*(xyz.y-xyz.z)));
 return vec2u((u32(lab.x)&65535u)|((u32(lab.y)&65535u)<<16u),u32(lab.z)&65535u);
}
@compute @workgroup_size(128) fn interpolateGreen(@builtin(global_invocation_id) id:vec3u) {
 let n=id.x;if(n>=p.size.x*p.size.w){return;}let x=i32(n%p.size.x);let y=i32(n/p.size.x+p.size.z);
 let center=raw(x,y);var h=center;var v=center;
 if(color(x,y)!=1u){
  let a=raw(x-1,y);let b=raw(x+1,y);h=clamp(((a+center+b)*2-raw(x-2,y)-raw(x+2,y))>>2u,min(a,b),max(a,b));
  let c=raw(x,y-1);let d=raw(x,y+1);v=clamp(((c+center+d)*2-raw(x,y-2)-raw(x,y+2))>>2u,min(c,d),max(c,d));
 }
 greens[n]=u32(h)|(u32(v)<<16u);
}
@compute @workgroup_size(128) fn interpolateColor(@builtin(global_invocation_id) id:vec3u) {
 let n=id.x;if(n>=p.size.x*p.size.w){return;}let x=i32(n%p.size.x);let y=i32(n/p.size.x+p.size.z);let own=color(x,y);
 var colors=vec4u(0);var labValues=vec4u(0);
 for(var d=0u;d<2u;d++) {
  var v=vec3u(0,u32(green(x,y,d)),0);var opposite=2u-own;
  if(own==1u){
   opposite=color(x,y+1);let horizontal=2u-opposite;
   v[horizontal]=clipped(raw(x,y)+((raw(x-1,y)+raw(x+1,y)-green(x-1,y,d)-green(x+1,y,d))>>1u));
   v[opposite]=clipped(raw(x,y)+((raw(x,y-1)+raw(x,y+1)-green(x,y-1,d)-green(x,y+1,d))>>1u));
  }else{
   let sum=raw(x-1,y-1)+raw(x+1,y-1)+raw(x-1,y+1)+raw(x+1,y+1);
   let gsum=green(x-1,y-1,d)+green(x+1,y-1,d)+green(x-1,y+1,d)+green(x+1,y+1,d);
   v[opposite]=clipped(green(x,y,d)+((sum-gsum+1)>>2u));
  }
  v[own]=u32(raw(x,y));let packed=packRGB(v);let lab=makeLab(v);
  colors[d*2u]=packed.x;colors[d*2u+1u]=packed.y;labValues[d*2u]=lab.x;labValues[d*2u+1u]=lab.y;
 }
 candidates[n]=colors;labs[n]=labValues;
}
@compute @workgroup_size(128) fn buildHomogeneity(@builtin(global_invocation_id) id:vec3u) {
 let n=id.x;if(n>=p.size.x*p.size.w){return;}let x=i32(n%p.size.x);let y=i32(n/p.size.x+p.size.z);
 var ld:array<vec4u,2>;var ab:array<vec4u,2>;
 let dx=array<i32,4>(-1,1,0,0);let dy=array<i32,4>(0,0,-1,1);
 for(var d=0u;d<2u;d++) {let center=labAt(x,y,d);for(var k=0u;k<4u;k++){
  let diff=center-labAt(x+dx[k],y+dy[k],d);ld[d][k]=u32(abs(diff.x));ab[d][k]=u32(diff.y*diff.y+diff.z*diff.z);
 }}
 let leps=min(max(ld[0].x,ld[0].y),max(ld[1].z,ld[1].w));
 let aeps=min(max(ab[0].x,ab[0].y),max(ab[1].z,ab[1].w));var h=vec2u(0);
 for(var d=0u;d<2u;d++){for(var k=0u;k<4u;k++){if(ld[d][k]<=leps&&ab[d][k]<=aeps){h[d]++;}}}
 homogeneity[n]=h.x|(h.y<<8u);
}
fn border(x:i32,y:i32)->vec3u {
 var sum=vec3u(0);var count=vec3u(0);
 for(var j=max(0,y-1);j<=min(i32(p.size.y)-1,y+1);j++){for(var i=max(0,x-1);i<=min(i32(p.size.x)-1,x+1);i++){
  let c=color(i,j);sum[c]+=u32(raw(i,j));count[c]++;
 }}
 var v=sum/max(count,vec3u(1));let own=color(x,y);v[own]=u32(raw(x,y));return v;
}
fn convertedPixel(n:u32)->vec3u {
 let x=i32(n%p.size.x);let y=i32(n/p.size.x+p.core.x);var v:vec3u;
 if(x<5||y<5||x>=i32(p.size.x)-5||y>=i32(p.size.y)-5){v=border(x,y);}else{
  var h=vec2u(0);for(var j=-1;j<=1;j++){for(var i=-1;i<=1;i++){let k=homogeneity[localIndex(x+i,y+j)];h+=vec2u(k&255u,k>>8u);}}
  let a=rgbAt(x,y,0u);let b=rgbAt(x,y,1u);v=select(select(a,b,h.y>h.x),(a+b)>>vec3u(1u),h.x==h.y);
 }
 var converted=vec3u(0);for(var c=0u;c<3u;c++){
  var value=0.0;for(var k=0u;k<3u;k++){value=value+p.camera[c][k]*f32(v[k]);}converted[c]=u32(clamp(i32(value),0,65535));
 }
 return converted;
}
@compute @workgroup_size(128) fn combineAndConvert(@builtin(global_invocation_id) id:vec3u) {
 let n=id.x*2u;if(n>=p.size.x*p.core.y){return;}
 let a=convertedPixel(n);var b=vec3u(0);if(n+1u<p.size.x*p.core.y){b=convertedPixel(n+1u);}
 let i=id.x*3u;outputRGB[i]=a.x|(a.y<<16u);outputRGB[i+1u]=a.z|(b.x<<16u);outputRGB[i+2u]=b.y|(b.z<<16u);
}
`;
