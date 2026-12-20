(function(root){
const vertex=`
struct Vertex { @builtin(position) position:vec4f, @location(0) uv:vec2f };
@vertex fn vs(@builtin(vertex_index) i:u32)->Vertex {
 let pos=array<vec2f,3>(vec2f(-1,-1),vec2f(3,-1),vec2f(-1,3));
 var v:Vertex;v.position=vec4f(pos[i],0,1);v.uv=vec2f((pos[i].x+1)*.5,(1-pos[i].y)*.5);return v;
}`;
const color=`
struct Params { p:array<vec4f,5> };
@group(0) @binding(0) var<storage,read> source:array<vec4f>;
@group(0) @binding(1) var<storage,read_write> outputPixels:array<vec4f>;
@group(0) @binding(2) var<uniform> u:Params;
fn hsl(c:vec3f)->vec3f {
 let hi=max(c.r,max(c.g,c.b));let lo=min(c.r,min(c.g,c.b));let d=hi-lo;let l=(hi+lo)*.5;
 if(d<1e-9){return vec3f(0,0,l);}
 var h:f32;if(hi==c.r){h=((c.g-c.b)/d+select(0.0,6.0,c.g<c.b))/6;}
 else if(hi==c.g){h=((c.b-c.r)/d+2)/6;}else{h=((c.r-c.g)/d+4)/6;}
 return vec3f(h,d/(1-abs(2*l-1)),l);
}
fn rgb(v:vec3f)->vec3f {
 let h=fract(v.x);let s=clamp(v.y,0,1);let l=clamp(v.z,0,1);
 let c=(1-abs(2*l-1))*s;let x=c*(1-abs((h*6)%2-1));let m=l-c*.5;
 var r:vec3f;if(h<1.0/6){r=vec3f(c,x,0);}else if(h<2.0/6){r=vec3f(x,c,0);}
 else if(h<3.0/6){r=vec3f(0,c,x);}else if(h<4.0/6){r=vec3f(0,x,c);}
 else if(h<5.0/6){r=vec3f(x,0,c);}else{r=vec3f(c,0,x);}return r+vec3f(m);
}
@compute @workgroup_size(256) fn main(@builtin(global_invocation_id) id:vec3u){
 let i=id.x;if(i>=u32(u.p[0].x*u.p[0].y)){return;}
 let original=source[i];if(u.p[0].z>0){outputPixels[i]=original;return;}
 var c=original.rgb*u.p[1].rgb;let y=clamp(dot(c,vec3f(.2126,.7152,.0722)),0,1);
 let tone=u.p[2].x*pow(1-y,2)+u.p[2].y*pow(y,2)+u.p[2].z*pow(y,6)+u.p[2].w*pow(1-y,6)-u.p[3].x;
 c=(c+vec3f(tone-.5))*u.p[1].w+vec3f(.5+u.p[3].y);
 let low=min(0,min(c.r,min(c.g,c.b)));let span=max(1,max(c.r,max(c.g,c.b)))-low;
 var v=hsl((c-vec3f(low))/span);v.y*=1+u.p[3].z+u.p[3].w*(1-v.y);
 c=rgb(v)*span+vec3f(low);outputPixels[i]=vec4f(c,original.a);
}`;
const present=vertex+`
struct Display { size:vec4f, options:vec4f, mappingA:vec4f, mappingB:vec4f };
@group(0) @binding(0) var<storage,read> pixels:array<vec4f>;
@group(0) @binding(1) var<uniform> d:Display;
${root.DisplayMapping.wgsl}
${root.DisplayMapping.displayStore}
fn decode_display(x:f32)->f32 {let a=abs(x);return sign(x)*select(pow((a+.055)/1.055,2.4),a/12.92,a<=.04045);}
fn encode_display(x:f32)->f32 {let a=abs(x);return sign(x)*select(1.055*pow(a,1.0/2.4)-.055,12.92*a,a<=.0031308);}
@fragment fn fs(v:Vertex)->@location(0) vec4f {
 let p=clamp(vec2u(v.uv*d.size.xy),vec2u(0),vec2u(d.size.xy)-vec2u(1));
 let c=pixels[p.y*u32(d.size.x)+p.x];var rgb=c.rgb;if(d.options.y>0){rgb=clamp(rgb,vec3f(0),vec3f(1));}
 // Skip the lossy decode/encode round trip for identity HDR mapping.
 if(d.options.z>0&&d.mappingA.x==1&&d.mappingA.y==0&&d.mappingA.z==0){return display_half(vec4f(rgb,c.a));}
 rgb=map_display(vec3f(decode_display(rgb.r),decode_display(rgb.g),decode_display(rgb.b)),d.mappingA,d.mappingB);
 let encoded=vec4f(encode_display(rgb.r),encode_display(rgb.g),encode_display(rgb.b),c.a);
 if(d.options.z>0){return display_half(encoded);}
 return encoded;
}`;
const wave=`
struct Wave { size:vec4u, view:vec4u };
@group(0) @binding(0) var<storage,read> pixels:array<vec4f>;
@group(0) @binding(1) var<storage,read_write> counts:array<u32>;
@group(0) @binding(2) var<uniform> u:Wave;
var<workgroup> bins:array<atomic<u32>,1024>;
fn byte(x:f32)->f32 {let v=clamp(x*255,0,255);let f=floor(v);let r=v-f;if(r==.5){return f+f32(u32(f)%2);}return floor(v+.5);}
fn scale(x:f32)->f32 {let v=clamp(x,0,1);if(u.view.x==0){return v;}let l=log(1+9*v)/log(10.0);if(u.view.x==1){return l;}return (v+l)*.5;}
@compute @workgroup_size(64) fn main(@builtin(workgroup_id) group:vec3u,@builtin(local_invocation_index) lane:u32){
 for(var i=lane;i<1024;i+=64){atomicStore(&bins[i],0);}workgroupBarrier();
 let col=group.x;let width=u.size.x;let height=u.size.y;let columns=u.size.z;
 let left=(col*width+columns-1)/columns;let right=((col+1)*width+columns-1)/columns;
 let span=right-left;
 for(var n=lane;n<span*height;n+=64){let c=pixels[(n/span)*width+left+n%span];let r=byte(c.r);let g=byte(c.g);let b=byte(c.b);
  atomicAdd(&bins[u32(floor(scale(r/255)*255+.5))],1);
  atomicAdd(&bins[256+u32(floor(scale(g/255)*255+.5))],1);
  atomicAdd(&bins[512+u32(floor(scale(b/255)*255+.5))],1);
  atomicAdd(&bins[768+u32(floor(scale((.2126*r+.7152*g+.0722*b)/255)*255+.5))],1);
 }
 workgroupBarrier();for(var i=lane;i<1024;i+=64){counts[(i/256)*columns*256+col*256+i%256]=atomicLoad(&bins[i]);}
}`;
const wavePresent=vertex+`
struct Wave { size:vec4u, view:vec4u };
@group(0) @binding(0) var<storage,read> counts:array<u32>;
@group(0) @binding(1) var<uniform> u:Wave;
fn cell(x:u32,y:u32)->vec3f{
 let colors=array<vec3f,4>(vec3f(215,102,102),vec3f(112,181,138),vec3f(113,155,210),vec3f(221));var c=vec3f(0);
 for(var k=0u;k<4;k++){if((u.view.y==1&&k<3)||(u.view.y==2&&k==3)){continue;}
 var density=f32(counts[k*u.size.z*256+x*256+(255-y)]);
 if(u.size.z>u.size.w){let span=f32(u.size.z)/f32(u.size.w);let lo=max(0,f32(x)+.5-span*.5);let hi=min(f32(u.size.z),f32(x)+.5+span*.5);density=0;
  for(var column=u32(floor(lo));column<u32(ceil(hi));column++){let overlap=min(hi,f32(column+1))-max(lo,f32(column));density+=f32(counts[k*u.size.z*256+column*256+(255-y)])*overlap;}
 }
 if(y==0u||y==255u){c+=colors[k]*(.006*density);}else{c+=colors[k]*(1-exp(-.006*density));}}
 if(y==0u||y==255u){c/=1+max(c.r,max(c.g,c.b))/230;}
 return clamp(round(c),vec3f(0),vec3f(255))/255;
}
@fragment fn fs(v:Vertex)->@location(0) vec4f {
 let w=f32(u.view.z);let h=f32(u.view.w);let pos=v.uv*vec2f(w,h);
 if(pos.x<42||pos.x>=w-8||pos.y<12||pos.y>=h-18){return vec4f(vec3f(25.0/255),1);}
 let uv=(pos-vec2f(42,12))/vec2f(w-50,h-30);let p=clamp(uv*vec2f(f32(u.size.z),256)-vec2f(.5),vec2f(0),vec2f(f32(u.size.z-1),255));
 let a=vec2u(floor(p));let b=min(a+vec2u(1),vec2u(u.size.z-1,255));let t=fract(p);
 let c=mix(mix(cell(a.x,a.y),cell(b.x,a.y),t.x),mix(cell(a.x,b.y),cell(b.x,b.y),t.x),t.y);
 return vec4f(min(vec3f(1),c+vec3f(25.0/255)),1);
}`;
root.JSPhotoGpuShaders={color,present,wave,wavePresent};
})(globalThis);
