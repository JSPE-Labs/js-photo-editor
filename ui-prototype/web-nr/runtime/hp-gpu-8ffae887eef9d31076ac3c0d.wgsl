// Selected v14 three-stage rules. f64 noise/sigma arithmetic remains on CPU.
// Derived CPU/native source notices are retained in web-nr/hotpixel-provenance.
struct Params { height:u32, width:u32, radius:u32, reserved:u32, gains:vec4<f32> }
@group(0) @binding(0) var<uniform> p:Params;
@group(0) @binding(1) var<storage,read> src:array<f32>;
@group(0) @binding(2) var<storage,read_write> moments:array<vec2<f32>>;
@group(0) @binding(3) var<storage,read> sigma_map:array<f32>;
@group(0) @binding(4) var<storage,read_write> candidates:array<f32>;
@group(0) @binding(5) var<storage,read_write> final_mask:array<f32>;
@group(0) @binding(6) var<storage,read_write> corrected:array<f32>;
fn plane_size()->u32 {return p.height*p.width;}
fn channel(y:i32,x:i32)->u32 {let phase=(y&1)*2+(x&1);if phase==2{return 3u;}if phase==3{return 2u;}return u32(phase);}
fn raw_index(y0:i32,x0:i32)->u32 {let y=clamp(y0,0,i32(2u*p.height)-1);let x=clamp(x0,0,i32(2u*p.width)-1);return channel(y,x)*plane_size()+u32(y/2)*p.width+u32(x/2);}
fn position(i:u32)->vec3<i32> {let n=plane_size();let c=i/n;var phase=c;if c==2u{phase=3u;}if c==3u{phase=2u;}return vec3<i32>(i32(c),i32(2u*((i%n)/p.width)+phase/2u),i32(2u*(i%p.width)+phase%2u));}
fn site(y:i32,x:i32)->f32 {return src[raw_index(y,x)];}
fn marked(y:i32,x:i32)->bool {return final_mask[raw_index(y,x)]>0.0f;}
fn bright(y:i32,x:i32)->bool {let i=raw_index(y,x);return src[i]>0.0f&&src[i]>moments[i].x+3.0f*sigma_map[i];}

@compute @workgroup_size(128)
fn stats_main(@builtin(global_invocation_id) gid:vec3<u32>) {
 let i=gid.x;let size=plane_size();if i>=4u*size{return;}
 let y=(i%size)/p.width;let x=i%p.width;let n=i32(p.radius);
 moments[i]=vec2<f32>(0.0f);
 if y<p.radius||x<p.radius||y>=p.height-p.radius||x>=p.width-p.radius{return;}
 var sum=0.0f;var squares=0.0f;var hi1=-3.402823466e38f;var hi2=hi1;var lo1=3.402823466e38f;var lo2=lo1;
 for(var dy=-n;dy<=n;dy++){for(var dx=-n;dx<=n;dx++){if dy!=0||dx!=0{
  let value=src[u32(i32(i)+dy*i32(p.width)+dx)];sum=sum+value;squares=squares+value*value;
  hi2=max(hi2,min(hi1,value));hi1=max(hi1,value);lo2=min(lo2,max(lo1,value));lo1=min(lo1,value);
 }}}
 var count=f32((2*n+1)*(2*n+1)-1);sum=sum-(hi1+lo1);squares=squares-(hi1*hi1+lo1*lo1);count=count-2.0f;
 if n>=2{sum=sum-(hi2+lo2);squares=squares-(hi2*hi2+lo2*lo2);count=count-2.0f;}
 let mean=sum/count;let variance=max(0.0f,squares/count-mean*mean);moments[i]=vec2<f32>(mean,variance);
}

@compute @workgroup_size(128)
fn candidate_main(@builtin(global_invocation_id) gid:vec3<u32>) {
 let i=gid.x;let size=plane_size();if i>=4u*size{return;}candidates[i]=0.0f;
 let yy=(i%size)/p.width;let xx=i%p.width;let edge=p.radius+1u;
 if yy<edge||xx<edge||yy>=p.height-edge||xx>=p.width-edge{return;}
 let pos=position(i);let c=u32(pos.x);let y=pos.y;let x=pos.z;let value=src[i];let mean=moments[i].x;let sigma=sigma_map[i];
 let z=(value-mean)/sigma;let delta=value-mean;let ratio=value/max(mean,1e-9f);let centre=value*p.gains[c];
 let temperature=max(1.10f*max(0.02f/6.0f,value*0.125f+sigma),0.30f*max(mean,0.0f))*p.gains[c];var denominator=1.0f;
 for(var dy=-1;dy<=1;dy++){for(var dx=-1;dx<=1;dx++){if dy!=0||dx!=0{let other=site(y+dy,x+dx)*p.gains[channel(y+dy,x+dx)];denominator=denominator+exp(clamp((other-centre)/temperature,-20.0f,20.0f));}}}
 if 1.0f/denominator>0.9f{candidates[i]=1.0f;return;}
 if value<=0.02f||delta<=0.02f||z<=8.0f{return;}if ratio<4.0f&&delta*p.gains[c]<0.1f{return;}
 var white=0u;var neighbour_max=0.0f;
 for(var dy=-1;dy<=1;dy++){for(var dx=-1;dx<=1;dx++){if dy!=0||dx!=0{let other=site(y+dy,x+dx);let normalized=other*p.gains[channel(y+dy,x+dx)];neighbour_max=max(neighbour_max,normalized);if other>=0.9f{white=white+1u;}if (dy==0||dx==0)&&normalized>=0.5f*centre{return;}}}}
 if white>=4u{return;}
 if src[i-p.width]>=mean+0.02f*delta&&src[i+p.width]>=mean+0.02f*delta&&src[i-1u]>=mean+0.02f*delta&&src[i+1u]>=mean+0.02f*delta{return;}
 if bright(y-1,x)||bright(y+1,x)||bright(y,x-1)||bright(y,x+1){return;}
 if !(ratio>=16.0f&&neighbour_max<0.5f*centre){
  var flags:array<bool,25>;
  for(var dy=-2;dy<=2;dy++){for(var dx=-2;dx<=2;dx++){flags[u32((dy+2)*5+dx+2)]=bright(y+dy,x+dx);}}
  for(var sy=1;sy<=3;sy++){for(var sx=1;sx<=3;sx++){if flags[u32(sy*5+sx)]{var degree=0u;for(var dy=-1;dy<=1;dy++){for(var dx=-1;dx<=1;dx++){if (dy!=0||dx!=0)&&flags[u32((sy+dy)*5+sx+dx)]{degree=degree+1u;}}}if degree>=2u{return;}}}}
 }
 let t=clamp((z-8.0f)/1.5f,0.0f,1.0f);candidates[i]=t*t*(3.0f-2.0f*t);
}

fn median_same(y:i32,x:i32)->f32 {
 var values:array<f32,9>;var k=0u;
 for(var dy=-2;dy<=2;dy=dy+2){for(var dx=-2;dx<=2;dx=dx+2){values[k]=site(y+dy,x+dx);k=k+1u;}}
 for(var j=1u;j<9u;j=j+1u){let value=values[j];var i=j;loop{if i==0u{break;}if values[i-1u]<=value{break;}values[i]=values[i-1u];i=i-1u;}values[i]=value;}
 return values[4];
}
fn residual(y:i32,x:i32)->f32 {return site(y,x)-median_same(y,x);}
fn hot20(y:i32,x:i32)->bool {let value=residual(y,x);if value<=0.0f{return false;}var sum=0.0f;for(var dy=-2;dy<=2;dy++){for(var dx=-2;dx<=2;dx++){if dy!=0||dx!=0{sum=sum+abs(residual(y+dy,x+dx));}}}return value>(5.0f/24.0f)*sum;}

@compute @workgroup_size(128)
fn gate_main(@builtin(global_invocation_id) gid:vec3<u32>) {
 let i=gid.x;if i>=4u*plane_size(){return;}final_mask[i]=0.0f;if candidates[i]<=0.0f{return;}
 let pos=position(i);let y=pos.y;let x=pos.z;let value=src[i];if value<=0.02f||!hot20(y,x){return;}
 let dy=array<i32,4>(-2,2,0,0);let dx=array<i32,4>(0,0,-2,2);var quarter=0u;
 for(var k=0u;k<4u;k++){if site(y+dy[k],x+dx[k])<value*0.25f{quarter=quarter+1u;}}
 if quarter>=3u{final_mask[i]=1.0f;return;}
 var bad=0u;var low=true;for(var k=0u;k<4u;k++){if hot20(y+dy[k],x+dx[k]){bad=bad+1u;}else if site(y+dy[k],x+dx[k])>=value*0.5f{low=false;}}
 if bad==1u&&low{final_mask[i]=2.0f;}
}
fn pair(y:i32,x:i32,dy:i32,dx:i32,distance:f32)->vec2<f32> {
 if marked(y-dy,x-dx)||marked(y+dy,x+dx){return vec2<f32>(0.0f);}let a=site(y-dy,x-dx);let b=site(y+dy,x+dx);let weight=distance/(abs(a-b)+1.0f/65535.0f);return vec2<f32>(weight*(a+b),weight);
}
@compute @workgroup_size(128)
fn repair_main(@builtin(global_invocation_id) gid:vec3<u32>) {
 let i=gid.x;if i>=4u*plane_size(){return;}let value=src[i];corrected[i]=value;if final_mask[i]<=0.0f{return;}
 let pos=position(i);let c=pos.x;let y=pos.y;let x=pos.z;var diag=2;var distance=0.35355339f;if c==1||c==3{diag=1;distance=0.70710678f;}
 var sums=pair(y,x,2,0,0.5f);sums=sums+pair(y,x,0,2,0.5f);sums=sums+pair(y,x,diag,diag,distance);sums=sums+pair(y,x,diag,-diag,distance);
 var estimate=value;var has_estimate=false;
 if sums.y>0.0f{estimate=sums.x/(2.0f*sums.y);has_estimate=true;}else{
  var total=0.0f;var count=0u;for(var dy=-2;dy<=2;dy=dy+2){for(var dx=-2;dx<=2;dx=dx+2){if (dy!=0||dx!=0)&&!marked(y+dy,x+dx){total=total+site(y+dy,x+dx);count=count+1u;}}}if count>0u{estimate=total/f32(count);has_estimate=true;}
 }
 var cap=0.0f;var has_cap=false;let dy=array<i32,8>(-2,2,0,0,-diag,-diag,diag,diag);let dx=array<i32,8>(0,0,-2,2,-diag,diag,-diag,diag);
 for(var k=0u;k<8u;k++){if !marked(y+dy[k],x+dx[k]){let v=site(y+dy[k],x+dx[k]);if v<value*0.25f{cap=max(cap,v);has_cap=true;}}}
 if !has_cap&&!has_estimate{return;}var repaired_value=cap;if has_estimate{repaired_value=estimate;}if has_cap{repaired_value=max(repaired_value,cap);}repaired_value=min(value,max(0.0f,repaired_value));if repaired_value<value{corrected[i]=repaired_value;}
}
