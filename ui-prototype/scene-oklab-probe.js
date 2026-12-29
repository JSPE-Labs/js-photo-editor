(function(root){
  const fixture={
  "version": "p7-num01-wheel-rgb-v2",
  "primitive": {
    "input": [
      100000000,
      1,
      100000000,
      1,
      1.000244140625,
      1.000244140625,
      1.00048828125,
      16777216,
      1,
      2.9802322387695312e-8,
      2.9802322387695312e-8,
      33554432
    ],
    "expected": [
      100000000,
      1,
      0,
      0,
      2.00048828125,
      0,
      1,
      0,
      1,
      1,
      0,
      0
    ]
  },
  "cases": [
    {
      "settings": {
        "saturation": 100,
        "vibrance": 100
      },
      "input": [
        12.537073135375977,
        5.561431407928467,
        5.91013240814209,
        1,
        5.1347222328186035,
        9.001056671142578,
        4.952885627746582,
        1,
        4.467211723327637,
        10.43879508972168,
        12.695782661437988,
        1,
        -0.30000001192092896,
        1.2000000476837158,
        0.4000000059604645,
        1,
        -0.18000000715255737,
        -0.18000000715255737,
        -0.18000000715255737,
        1,
        16,
        8,
        4,
        1,
        9.99999993922529e-9,
        -1.999999987845058e-8,
        2.999999892949745e-8,
        1,
        0,
        0,
        0,
        1,
        0.18000000715255737,
        0.18000000715255737,
        0.18000000715255737,
        1
      ],
      "expected": [
        24.792519763436907,
        -0.25781963048708734,
        2.7042791444196848,
        1,
        0.04359270891419949,
        11.040802529909866,
        0.615145480743741,
        1,
        -0.136922065940146,
        15.25532375715792,
        27.421020147488797,
        1,
        -1.1279169093043633,
        1.777778611585869,
        0.04930575196555072,
        1,
        -0.18000002152654082,
        -0.17999998717526722,
        -0.1799999127049621,
        1,
        30.39144869301892,
        0.8241821772825012,
        -1.4812292573256378,
        1,
        4.7555298785634923e-7,
        8.847727109583427e-8,
        0.000002592232172425529,
        1,
        0,
        0,
        0,
        1,
        0.18000002152654082,
        0.17999998717526722,
        0.1799999127049621,
        1
      ]
    },
    {
      "settings": {
        "wheelModel": "scene-oklab-wheels-v1",
        "wheels": [
          {
            "id": "global",
            "hue": 25,
            "strength": 35,
            "blend": 60,
            "balance": 15,
            "brightness": 10,
            "r": 0,
            "g": 0,
            "b": 0
          }
        ]
      },
      "input": [
        12.537073135375977,
        5.561431407928467,
        5.91013240814209,
        1,
        5.1347222328186035,
        9.001056671142578,
        4.952885627746582,
        1,
        4.467211723327637,
        10.43879508972168,
        12.695782661437988,
        1,
        -0.30000001192092896,
        1.2000000476837158,
        0.4000000059604645,
        1,
        -0.18000000715255737,
        -0.18000000715255737,
        -0.18000000715255737,
        1,
        16,
        8,
        4,
        1,
        9.99999993922529e-9,
        -1.999999987845058e-8,
        2.999999892949745e-8,
        1,
        0,
        0,
        0,
        1,
        0.18000000715255737,
        0.18000000715255737,
        0.18000000715255737,
        1
      ],
      "expected": [
        13.461995906300563,
        5.606227570163119,
        5.941514347597322,
        1,
        5.753380792888152,
        9.174050119464262,
        4.971154868947337,
        1,
        5.004455012674254,
        10.654442550130213,
        12.76643344227096,
        1,
        -0.282083683261513,
        1.2303003156526284,
        0.4005706643394307,
        1,
        -0.17979564623835081,
        -0.1924346475390145,
        -0.19450322656524371,
        1,
        17.262312969089624,
        8.075613515126886,
        4.007061266609881,
        1,
        1.0210297894609768e-8,
        -2.1066539385338946e-8,
        2.8643667163993647e-8,
        1,
        0,
        0,
        0,
        1,
        0.1956309957003494,
        0.18282751090548144,
        0.18093247024688064,
        1
      ]
    }
  ]
};
  fixture.cases.push({settings:{wheelModel:'scene-linear-dwg-rgb-wheels-v2',wheels:[{id:'global',kind:'linear-dwg-offset-v2',rgbOffset:[.25,-.5,1],blend:100,balance:0}]},input:[0,0,0,1,.18,.18,.18,.7,-.3,1.2,.4,1,16,8,4,1],expected:[.25,-.5,1,1,.43,-.32,1.18,.7,-.05,.7,1.4,1,16.25,7.5,5,1]});
  fixture.cases.push({settings:{vectorNodes:[{id:'probe-warm',h:.08,s:.42,beta:.125,gamma:.3,dH:.06,dS:.35,dL:.8},{id:'probe-cool',h:.48,s:.38,beta:.15,gamma:.35,dH:-.05,dS:-.25,dL:-.6},{id:'probe-seam',h:.99,s:.5,beta:.125,gamma:.35,dH:.04,dS:.2,dL:.4}]},input:fixture.cases[0].input.slice(),expected:[20.696694888705043,7.439653307654325,5.589016358832068,1,4.599690917283198,6.538361621454481,3.3743865214030944,1,4.041676300916098,9.252194217478948,10.62411523660069,1,-0.3000000119209294,1.2000000476837163,0.4000000059604653,1,-0.18000000715255726,-0.18000000715255732,-0.18000000715255723,1,18.52384637682304,9.308793081338953,3.9132325549998863,1,9.999999939225244e-9,-1.9999999878450528e-8,2.9999998929497584e-8,1,0,0,0,1,0.18000000715255726,0.18000000715255732,0.18000000715255723,1]});
  // 4-quadrant vector pin rotation probe: exercises negative & positive quadrants (-0.25, -0.15, -0.05, +0.05, +0.15, +0.25) and multi-pin theta = -0.375 / +0.375.
  fixture.cases.push({kind:'vector-nodes-4quadrant',settings:{vectorNodes:[{id:'q4-0',h:.0817,s:.5934,beta:.06,gamma:.25,dH:-.25,dS:-.1,dL:.2},{id:'q4-1',h:.3012,s:.5462,beta:.06,gamma:.25,dH:-.15,dS:.1,dL:-.2},{id:'q4-2',h:.4326,s:.6289,beta:.06,gamma:.25,dH:-.05,dS:-.1,dL:.2},{id:'q4-3',h:.5403,s:.5855,beta:.06,gamma:.25,dH:.05,dS:.1,dL:-.2},{id:'q4-4',h:.7343,s:.7098,beta:.06,gamma:.25,dH:.15,dS:-.1,dL:.2},{id:'q4-5',h:.9171,s:.732,beta:.06,gamma:.25,dH:.25,dS:.1,dL:-.2}]},input:[.8,.15,.12,1,.75,.65,.08,1,.12,.72,.22,1,.1,.68,.72,1,.14,.22,.85,1,.65,.14,.78,1,1.8,.45,.2,1,.2,.8,2.2,1],expected:[0.5853744745254517,0.47590526938438416,1.2650420665740967,1,1.1668909788131714,0.32952654361724854,0.09081507474184036,1,0.31246164441108704,0.7134420871734619,0.0986984521150589,1,0.11073251068592072,0.6252225637435913,0.9415159225463867,1,0.295580118894577,0.12160225212574005,0.5102792382240295,1,0.6882469654083252,-0.02243286371231079,-0.032052814960479736,1,1.9295774698257446,0.48525679111480713,0.5332428216934204,1,0.19999998807907104,0.7999999523162842,2.1999998092651367,1]});
  fixture.cases.push({kind:'vector-nodes-4quadrant-multi',settings:{vectorNodes:[{id:'neg-a',h:.0817,s:.5934,beta:.1,gamma:.3,dH:-.1875,dS:0,dL:0},{id:'neg-b',h:.0817,s:.5934,beta:.1,gamma:.3,dH:-.1875,dS:0,dL:0},{id:'pos-a',h:.5403,s:.5855,beta:.1,gamma:.3,dH:.1875,dS:0,dL:0},{id:'pos-b',h:.5403,s:.5855,beta:.1,gamma:.3,dH:.1875,dS:0,dL:0}],effectStrength:200},input:[.8,.15,.12,1,.75,.65,.08,1,.12,.72,.22,1,.1,.68,.72,1,.14,.22,.85,1,.65,.14,.78,1,1.8,.45,.2,1,.2,.8,2.2,1],expected:[0.29127416014671326,0.560604989528656,1.354173183441162,1,0.7499999403953552,0.6499999165534973,0.0799999013543129,1,0.11999998986721039,0.7199999690055847,0.21999993920326233,1,0.7910605072975159,0.35585886240005493,0.8823723196983337,1,0.14000000059604645,0.2199999839067459,0.8499998450279236,1,0.6499999761581421,0.13999997079372406,0.7799999117851257,1,0.8994618654251099,1.2688170671463013,3.0899319648742676,1,0.19999998807907104,0.7999999523162842,2.1999998092651367,1]});
  // Full-range vector pin probe: ±180° (dH=±0.5, Magenta->Green), full desat (dS=-4 -> 6.25%, 200% -> 1/256), vivid sat (dS=+2.5), custom beta [1/36, 0.5] & gamma [0.06, 0.85].
  fixture.cases.push({kind:'vector-nodes-fullrange',settings:{vectorNodes:[{id:'fr-mag-to-green',h:.9171,s:.732,beta:.5,gamma:.85,dH:.5,dS:0,dL:0},{id:'fr-desat-4',h:.0817,s:.5934,beta:1/36,gamma:.06,dH:-.5,dS:-4,dL:0},{id:'fr-sat-25',h:.4326,s:.6289,beta:.12,gamma:.3,dH:.35,dS:2.5,dL:.5},{id:'fr-neg180',h:.7343,s:.7098,beta:.15,gamma:.4,dH:-.5,dS:-2.5,dL:-.5}]},input:[.8,.15,.12,1,.75,.65,.08,1,.12,.72,.22,1,.1,.68,.72,1,.14,.22,.85,1,.65,.14,.78,1,1.8,.45,.2,1,.2,.8,2.2,1],expected:[0.4550061821937561,0.3413022458553314,0.3640376329421997,1,0.46595436334609985,0.8083708882331848,0.21138006448745728,1,9.597900390625,4.1732025146484375,58.10238265991211,1,0.2147456258535385,0.7271802425384521,1.4207695722579956,1,0.06952259689569473,0.13762541115283966,0.2273305356502533,1,-0.019624968990683556,0.36121422052383423,0.006797707639634609,1,0.3395853340625763,1.2013558149337769,0.5523502230644226,1,0.2334432452917099,0.489752858877182,0.8423163890838623,1]});
  fixture.cases.push({kind:'vector-nodes-fullrange-200',settings:{vectorNodes:[{id:'fr200-desat',h:.0817,s:.5934,beta:.2,gamma:.5,dH:.5,dS:-4,dL:0},{id:'fr200-boost',h:.5403,s:.5855,beta:.2,gamma:.5,dH:-.5,dS:2.5,dL:1.5}],effectStrength:200},input:[.8,.15,.12,1,.75,.65,.08,1,.12,.72,.22,1,.1,.68,.72,1,.14,.22,.85,1,.65,.14,.78,1,1.8,.45,.2,1,.2,.8,2.2,1],expected:[0.3812004029750824,0.3789997398853302,0.3784986734390259,1,0.7499999403953552,0.6499999165534973,0.0799999013543129,1,14.310758590698242,-2.2326958179473877,14.13160514831543,1,-2.257594585418701,14.217164993286133,34.85179901123047,1,0.13911017775535583,0.22410725057125092,0.8670986890792847,1,0.5679268836975098,0.10419711470603943,0.21459993720054626,1,0.9539255499839783,0.9460139274597168,0.9463880062103271,1,5.176722526550293,-2.2878217697143555,-11.685673713684082,1]});
  function freeze(value){if(value&&typeof value==='object'){Object.values(value).forEach(freeze);Object.freeze(value);}return value;}
  async function run(gpu,{timeoutMs=2000,forceFailure=false}={}){
    const started=performance.now(),checks=[],population=fixture.primitive.expected.length+fixture.cases.reduce((n,c)=>n+c.expected.length,0);
    gpu.stats.probeRuns++;const resources=[],allocate=(bytes,usage)=>{const b=gpu.buffer(bytes,usage);resources.push(b);return b;};
    let timer,cancelled=false,retired=false,rejectCancel=null;
    const cancelPromise=new Promise((_,reject)=>{rejectCancel=reject;});
    cancelPromise.catch(()=>{});
    const retireOnce=()=>{if(retired||!resources.length)return;retired=true;try{gpu.retire(resources);}catch{}};
    const abortProbe=error=>{if(cancelled)return;cancelled=true;rejectCancel?.(error);};
    const core=(async()=>{
      const maxBytes=Math.max(fixture.primitive.input.length,...fixture.cases.map(c=>c.input.length))*4;
      const source=allocate(maxBytes,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST),output=allocate(maxBytes,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC),uniform=allocate(240,GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST),curves=allocate(10256,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST),color=allocate(7424,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST);
      const upload=(buffer,data)=>{gpu.device.queue.writeBuffer(buffer,0,data);gpu.stats.probeUploadBytes+=data.byteLength;};upload(curves,new Float32Array(2564));let last=null;
      const jobs=[{...fixture.primitive,settings:fixture.cases[0].settings,primitive:true},...fixture.cases];
      for(const job of jobs){
        if(cancelled||gpu.failed||gpu.disposed)break;
        const rawSetting={processingModel:SceneColor.model,...job.settings},effectiveSetting=job.settings.effectStrength!=null?SceneColor.effectiveSettings(rawSetting):rawSetting,prepared=SceneColor.oklab.prepare(effectiveSetting),values=Float32Array.from(job.input),count=values.length/4;upload(source,values);if(prepared!==last){upload(color,prepared.packed);last=prepared;}
        gpu.parameters(uniform,count,1,null,{matrix:[[1,0,0],[0,1,0],[0,0,1]]},prepared,-1,job.primitive?1:0);gpu.stats.probeUploadBytes+=240;
        const encoder=gpu.device.createCommandEncoder();gpu.pass(encoder,source,output,uniform,{input:'f32',output:'f32',oklab:prepared},count,curves,color);gpu.device.queue.submit([encoder.finish()]);gpu.stats.probeDispatches++;
        const readP=Promise.resolve(gpu.read(output,values.byteLength));
        readP.catch(()=>{});
        const raw=await Promise.race([readP,cancelPromise]);
        if(cancelled||gpu.failed||gpu.disposed)break;
        const actual=new Float32Array(raw);gpu.stats.probeReadbackBytes+=values.byteLength;
        let outside=0,maxError=0;
        for(let i=0;i<actual.length;i++){const error=Math.abs(actual[i]-job.expected[i]);maxError=Math.max(maxError,error);if(!Number.isFinite(actual[i])||error>2e-6+2e-5*Math.abs(job.expected[i]))outside++;}
        checks.push({kind:job.kind||(job.primitive?'normalized-fma-two-sum':job.settings.vectorNodes?'vector-nodes-output':job.settings.wheelModel?'wheel-output':'oklab-output'),population:actual.length,GREEN:actual.length-outside,RED:outside,uninspected:0,maxError});
      }
    })().finally(retireOnce);
    core.catch(()=>{});
    let reason='';
    try{
      timer=setTimeout(()=>abortProbe(Error('Oklab GPU precision probe timeout')),timeoutMs);
      await Promise.race([core,cancelPromise]);
      if(checks.some(c=>c.RED))reason='Oklab GPU precision probe mismatch';
      if(forceFailure)reason='Forced Oklab GPU precision probe rejection';
      if(gpu.failed||gpu.disposed)reason='Oklab GPU device lost during precision probe';
    }catch(error){
      abortProbe(error);
      reason=String(error?.message||error);
    }finally{
      clearTimeout(timer);
      retireOnce();
    }
    const inspected=checks.reduce((n,c)=>n+c.population,0),result={version:fixture.version,deviceGeneration:gpu.deviceGeneration,supported:!reason,verdict:reason?'NOT-SUPPORTED':'GREEN',reason,population,GREEN:checks.reduce((n,c)=>n+c.GREEN,0),RED:checks.reduce((n,c)=>n+c.RED,0),uninspected:population-inspected,forcedFailure:forceFailure,checks:checks.map(c=>({...c})),wallMs:performance.now()-started};gpu.stats.probeMs=result.wallMs;return result;
  }
  root.SceneOklabProbe={fixture:freeze(fixture),run};
})(globalThis);
