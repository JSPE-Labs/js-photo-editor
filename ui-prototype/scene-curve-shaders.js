(function(root){
  const inverseC=1/Math.fround(.07329248);
  // Five curves, each two header vec4s followed by at most 31 segment pairs.
  root.SceneCurveShaders=`
  @group(0) @binding(3) var<storage,read> curveData:array<vec4f>;
  fn cvExpRatio(x:f32)->f32{
    if(abs(x)<.01){return 1.0+x*(.5+x*(1.0/6.0+x*(1.0/24.0+x/120.0)));}
    return (exp(x)-1.0)/x;
  }
  // Match SceneCurves' f32 checkpoints. The exponent is rounded before
  // exp2, but the offset is subtracted before rounding its result.
  fn cvEncode(x:f32)->f32{
    if(x<=.00262409){return 10.44426855*x;}
    return .07329248*(cvLog2(x+.0075)+7.0)+3.43560350308e-10;
  }
  fn cvDecode(u:f32)->f32{
    if(u<=.0274067006593695){return dsDiv(ds(u),ds(10.44426855)).x;}
    let x=(u-.0274067006593695)*9.457275569880366;
    if(abs(x)<.01){return .00262409+.01012409*x*cvExpRatio(x);}
    let base=u-3.43560350308e-10;
    let exponent=fma(base,${Math.fround(inverseC)},base*${Math.fround(inverseC-Math.fround(inverseC))})-7.0;
    return dsAdd(cvExp2(exponent),ds(-.0075)).x;
  }
  fn cvSample(k:u32,u:f32)->f32{
    let head=curveData[k*64u];let slopes=curveData[k*64u+1u];
    if(head.w==0){return u;}
    if(u<=0){return head.y+slopes.x*u;}if(u>=1){return head.z+slopes.y*(u-1.0);}
    var i=0u;let count=u32(head.x);
    while(i+1u<count && u>curveData[k*64u+2u+(i+1u)*2u].x){i++;}
    let a=curveData[k*64u+2u+i*2u];let b=curveData[k*64u+3u+i*2u];
    let v=dsDiv(ds(u-a.x),ds(a.y)).x;
    return fma((a.z*v+a.w)*v+b.x,v,b.y);
  }
  fn cvQRatio(u:f32)->f32{
    let head=curveData[256u];let slopes=curveData[257u];if(u<=0){return slopes.x;}
    let a=curveData[258u];let b=curveData[259u];
    if(u<=a.y){let v=u/a.y;return (b.x+v*(a.w+v*a.z))/a.y;}
    return (cvSample(4u,u)-head.y)/u;
  }
  fn cvDecodeRatio(a:f32,du:f32,black:f32)->f32{
    let cut=.0274067006593695;let k=9.457275569880366;
    if(du==0){if(a<=cut){return 1.0/10.44426855;}return (black+.0075)*k;}
    let end=a+du;
    if(a<=cut && end<=cut){return 1.0/10.44426855;}
    if(a>=cut && end>=cut){return (black+.0075)*k*cvExpRatio(du*k);}
    let first=cut-a;let second=du-first;
    if(a<cut){return (first/10.44426855+.01012409*(second*k)*cvExpRatio(second*k))/du;}
    return ((black+.0075)*(first*k)*cvExpRatio(first*k)+second/10.44426855)/du;
  }
  fn cvApply(value:vec3f)->vec3f{
    var rgb=value;
    for(var k=0u;k<3u;k++){
      if(curveData[0].w!=0 || curveData[(k+1u)*64u].w!=0){
        rgb[k]=cvDecode(cvSample(k+1u,cvSample(0u,cvEncode(rgb[k]))));
      }
    }
    if(curveData[256u].w!=0){
      let r=fma(rgb.r,.27411851,0.0);let g=fma(rgb.g,.87363190,0.0);let b=fma(rgb.b,-.14775041,0.0);let y=fma(1.0,r,g)+b;
      let u=cvEncode(y);let qr=cvQRatio(u);var er=10.44426855;if(y>.00262409){er=u/y;}
      let black=cvDecode(curveData[256u].y);
      let scale=cvDecodeRatio(curveData[256u].y,u*qr,black)*qr*er;
      rgb=rgb*scale+vec3f(black);
    }
    let warpHead=curveData[512u];
    let warpCount=u32(warpHead.x);
    let warpMask=u32(warpHead.y);
    let prefixMask=u32(warpHead.z);
    let combinedMask=warpMask|prefixMask;
    if(combinedMask!=0u){
      for(var k=0u;k<3u;k++){
        let bit=1u<<k;
        if((combinedMask&bit)==0u){continue;}
        let u0=cvEncode(rgb[k]);
        if(u0>0.0 && u0<1.0){
          var u=u0;
          if((prefixMask&bit)!=0u){
            u=clamp(cvSample(5u+k,u),0.0,1.0);
          }
          if(warpCount>0u && (warpMask&bit)!=0u){
            let chCode=k+1u;
            for(var w=0u;w<warpCount;w++){
              let op=curveData[513u+w];
              let tgt=u32(op.x);
              if(tgt!=0u && tgt!=chCode){continue;}
              let p=op.z;
              let strength=op.w;
              if(op.y<0.5){
                let d=select(1.0-p,p,u<p);
                let t=dsDiv(ds(abs(u-p)),ds(d)).x;
                let omt=1.0-t;
                u=clamp(u+(strength*(u-p))*(omt*omt),0.0,1.0);
              }else{
                let d=min(min(p,1.0-p),0.125);
                let lo=p-d;let hi=p+d;
                if(u>lo && u<hi){
                  let s=dsDiv(ds(min(u-lo,hi-u)),ds(d)).x;
                  let q=s*(2.0-s);
                  u=clamp(u+((strength*d)*0.5)*(q*q),0.0,1.0);
                }
              }
            }
          }
          rgb[k]=cvDecode(u);
        }
      }
    }
    return rgb;
  }`;
})(globalThis);
