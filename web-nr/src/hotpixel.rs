// Sequential Web reference of the selected v14 candidate -> gate -> repair.
// Source provenance and GPL notices remain in reference/hotpixel_cpu.cpp.
// exp uses Rust f32::exp, not CUDA __expf; threshold parity is measured separately.
#[derive(Clone, Copy)]
pub struct Parameters { pub h: usize, pub w: usize, pub radius: usize, pub a: f64, pub b: f64, pub strength: f64, pub gains: [f32;4] }
pub struct Filter { pub p: Parameters, pub input: Vec<f32>, pub candidate: Vec<f32>, pub mask: Vec<f32>, pub output: Vec<f32>, pub changed: usize }
fn channel(y: i32,x:i32)->usize { match (y&1)*2+(x&1) {2=>3,3=>2,v=>v as usize} }
fn position(i:usize,p:Parameters)->(usize,i32,i32) { let n=p.h*p.w;let c=i/n;let phase=match c {2=>3,3=>2,v=>v};(c,(2*((i%n)/p.w)+phase/2) as i32,(2*(i%p.w)+phase%2) as i32) }
fn site(s:&[f32],y:i32,x:i32,p:Parameters)->f32 { let y=y.clamp(0,(2*p.h-1)as i32);let x=x.clamp(0,(2*p.w-1)as i32);s[channel(y,x)*p.h*p.w+(y as usize/2)*p.w+x as usize/2] }
fn stats(s:&[f32],i:usize,p:Parameters)->(f32,f32) {
 let (mut sum,mut sq,mut hi1,mut hi2,mut lo1,mut lo2)=(0f32,0f32,f32::NEG_INFINITY,f32::NEG_INFINITY,f32::INFINITY,f32::INFINITY);
 let n=p.radius as isize;
 for dy in -n..=n {for dx in -n..=n {if dy!=0||dx!=0 {let u=s[(i as isize+dy*p.w as isize+dx)as usize];sum+=u;sq+=u*u;hi2=hi2.max(hi1.min(u));hi1=hi1.max(u);lo2=lo2.min(lo1.max(u));lo1=lo1.min(u);}}}
 let mut count=((2*n+1)*(2*n+1)-1)as f32;sum-=hi1+lo1;sq-=hi1*hi1+lo1*lo1;count-=2.;
 if n>=2 {sum-=hi2+lo2;sq-=hi2*hi2+lo2*lo2;count-=2.;}
 let mean=sum/count;let variance=(sq/count-mean*mean).max(0.);let sigma=variance.max((p.a*mean.max(0.)as f64+p.b)as f32).max(1e-20).sqrt();(mean,sigma)
}
fn bright(s:&[f32],y:i32,x:i32,p:Parameters)->bool {let i=channel(y,x)*p.h*p.w+(y as usize/2)*p.w+x as usize/2;if s[i]<=0.{return false}let(m,sigma)=stats(s,i,p);s[i]>m+3.*sigma}
fn candidate(s:&[f32],i:usize,p:Parameters)->f32 {
 let n=p.h*p.w;let yy=i%n/p.w;let xx=i%p.w;
 if yy<p.radius+1||xx<p.radius+1||yy>=p.h-p.radius-1||xx>=p.w-p.radius-1{return 0.}
 let(c,y,x)=position(i,p);let v=s[i];let(mean,sigma)=stats(s,i,p);let z=(v-mean)/sigma;let delta=v-mean;let ratio=v/mean.max(1e-9);let centre=v*p.gains[c];
 let temperature=(1.10f32*(0.02f32/6.).max(v*0.125+sigma)).max(0.30*mean.max(0.))*p.gains[c];let mut denominator=1f32;
 for dy in -1..=1 {for dx in -1..=1 {if dy!=0||dx!=0 {let other=site(s,y+dy,x+dx,p)*p.gains[channel(y+dy,x+dx)];denominator+=((other-centre)/temperature).clamp(-20.,20.).exp();}}}
 if 1./denominator>0.9{return 1.}
 if v<=0.02||delta<=0.02||z<=8.||ratio<4.&&delta*p.gains[c]<0.1{return 0.}
 let mut white=0;let mut maximum=0f32;
 for dy in -1..=1 {for dx in -1..=1 {if dy!=0||dx!=0 {let other=site(s,y+dy,x+dx,p);let normalized=other*p.gains[channel(y+dy,x+dx)];maximum=maximum.max(normalized);if other>=0.9{white+=1}if (dy==0||dx==0)&&normalized>=0.5*centre{return 0.}}}}
 if white>=4{return 0.}
 if [s[i-p.w],s[i+p.w],s[i-1],s[i+1]].iter().all(|u|*u>=mean+0.02*delta){return 0.}
 for (dy,dx) in [(-1,0),(1,0),(0,-1),(0,1)] {if bright(s,y+dy,x+dx,p){return 0.}}
 if !(ratio>=16.&&maximum<0.5*centre) {
  let mut mask=[[false;5];5];for dy in -2..=2 {for dx in -2..=2 {mask[(dy+2)as usize][(dx+2)as usize]=bright(s,y+dy,x+dx,p);}}
  for sy in 1..=3 {for sx in 1..=3 {if mask[sy][sx] {let mut degree=0;for dy in -1..=1 {for dx in -1..=1 {if (dy!=0||dx!=0)&&mask[(sy as i32+dy)as usize][(sx as i32+dx)as usize]{degree+=1;}}}if degree>=2{return 0.}}}}
 }
 let t=((z-8.)/1.5).clamp(0.,1.);t*t*(3.-2.*t)
}
fn median(s:&[f32],y:i32,x:i32,p:Parameters)->f32 {let mut a=[0f32;9];let mut k=0;for dy in [-2,0,2]{for dx in [-2,0,2]{a[k]=site(s,y+dy,x+dx,p);k+=1;}}for j in 1..9 {let v=a[j];let mut i=j;while i>0&&a[i-1]>v {a[i]=a[i-1];i-=1;}a[i]=v;}a[4]}
fn residual(s:&[f32],y:i32,x:i32,p:Parameters)->f32 {site(s,y,x,p)-median(s,y,x,p)}
fn hot(s:&[f32],y:i32,x:i32,p:Parameters)->bool {let v=residual(s,y,x,p);if v<=0.{return false}let mut sum=0f32;for dy in -2..=2 {for dx in -2..=2 {if dy!=0||dx!=0{sum+=residual(s,y+dy,x+dx,p).abs();}}}v>(5f32/24.)*sum}
fn gate(s:&[f32],i:usize,p:Parameters,candidate:f32)->f32 {
 if candidate<=0.{return 0.}let(_,y,x)=position(i,p);let v=s[i];if v<=0.02||!hot(s,y,x,p){return 0.}
 let cardinal=[(-2,0),(2,0),(0,-2),(0,2)];if cardinal.iter().filter(|(dy,dx)|site(s,y+dy,x+dx,p)<v*0.25).count()>=3{return 1.}
 let mut bad=0;let mut low=true;for(dy,dx)in cardinal {if hot(s,y+dy,x+dx,p){bad+=1}else if site(s,y+dy,x+dx,p)>=v*0.5{low=false;}}
 if bad==1&&low{2.}else{0.}
}
fn repair(s:&[f32],mask:&[f32],i:usize,p:Parameters)->Option<(f32,f32)> {
 if mask[i]<=0.{return None}let(c,y,x)=position(i,p);let v=s[i];let diag=if c==1||c==3{1}else{2};let distance=if diag==1{0.70710678f32}else{0.35355339f32};let(mut sum,mut norm)=(0f32,0f32);
 for(dy,dx,d)in [(2,0,0.5),(0,2,0.5),(diag,diag,distance),(diag,-diag,distance)] {if site(mask,y-dy,x-dx,p)>0.||site(mask,y+dy,x+dx,p)>0.{continue}let a=site(s,y-dy,x-dx,p);let b=site(s,y+dy,x+dx,p);let weight=d/((a-b).abs()+1f32/65535.);sum+=weight*(a+b);norm+=weight;}
 let mut estimate=if norm>0.{Some(sum/(2.*norm))}else{None};
 if estimate.is_none(){let mut total=0f32;let mut count=0;for dy in [-2,0,2]{for dx in [-2,0,2]{if (dy!=0||dx!=0)&&site(mask,y+dy,x+dx,p)<=0.{total+=site(s,y+dy,x+dx,p);count+=1;}}}if count>0{estimate=Some(total/count as f32);}}
 let mut cap=None;for(dy,dx)in [(-2,0),(2,0),(0,-2),(0,2),(-diag,-diag),(-diag,diag),(diag,-diag),(diag,diag)]{if site(mask,y+dy,x+dx,p)<=0.{let u=site(s,y+dy,x+dx,p);if u<v*0.25{cap=Some(cap.unwrap_or(0f32).max(u));}}}
 let target=match(estimate,cap){(None,None)=>return None,(Some(e),None)=>e,(None,Some(c))=>c,(Some(e),Some(c))=>e.max(c)}.max(0.).min(v);
 if target>=v{return None}Some((target,(3.1*(p.strength/100.)*(p.a*target as f64+p.b).sqrt())as f32))
}
impl Filter {
 pub fn new(input:Vec<f32>,p:Parameters)->Result<Self,&'static str>{
  let n=p.h.checked_mul(p.w).ok_or("shape overflow")?;
  if !(1..=8).contains(&p.radius)||p.h<2*p.radius+4||p.w<2*p.radius+4||input.len()!=8*n||!p.a.is_finite()||!p.b.is_finite()||p.a<0.||p.b<0.||!p.strength.is_finite()||p.strength<=0.||p.strength>200.||p.gains.iter().any(|v|!v.is_finite()||*v<=0.)||input.iter().any(|v|!v.is_finite()){return Err("invalid hotpixel input")}
  Ok(Self{output:input.clone(),input,p,candidate:vec![0.;4*n],mask:vec![0.;4*n],changed:0})
 }
 pub fn stage(&mut self,stage:u32,start:usize,end:usize){let n=self.p.h*self.p.w;assert!(start<=end&&end<=4*n);for i in start..end {match stage {0=>self.candidate[i]=candidate(&self.input,i,self.p),1=>self.mask[i]=gate(&self.input,i,self.p,self.candidate[i]),2=>if let Some((v,sigma))=repair(&self.input,&self.mask,i,self.p){self.output[i]=v;self.output[i+4*n]=sigma;self.changed+=1;},_=>panic!("invalid stage")}}}
}
