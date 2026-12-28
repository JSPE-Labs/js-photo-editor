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
  function freeze(value){if(value&&typeof value==='object'){Object.values(value).forEach(freeze);Object.freeze(value);}return value;}
  async function run(gpu,{timeoutMs=2000,forceFailure=false}={}){
    const started=performance.now(),checks=[],population=fixture.primitive.expected.length+fixture.cases.reduce((n,c)=>n+c.expected.length,0);
    gpu.stats.probeRuns++;const resources=[],allocate=(bytes,usage)=>{const b=gpu.buffer(bytes,usage);resources.push(b);return b;};let timer;
    const core=(async()=>{
      const maxBytes=Math.max(fixture.primitive.input.length,...fixture.cases.map(c=>c.input.length))*4;
      const source=allocate(maxBytes,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST),output=allocate(maxBytes,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC),uniform=allocate(240,GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST),curves=allocate(10256,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST),color=allocate(7424,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST);
      const upload=(buffer,data)=>{gpu.device.queue.writeBuffer(buffer,0,data);gpu.stats.probeUploadBytes+=data.byteLength;};upload(curves,new Float32Array(2564));let last=null;
      const jobs=[{...fixture.primitive,settings:fixture.cases[0].settings,primitive:true},...fixture.cases];
      for(const job of jobs){const prepared=SceneColor.oklab.prepare({processingModel:SceneColor.model,...job.settings}),values=Float32Array.from(job.input),count=values.length/4;upload(source,values);if(prepared!==last){upload(color,prepared.packed);last=prepared;}
        gpu.parameters(uniform,count,1,null,{matrix:[[1,0,0],[0,1,0],[0,0,1]]},prepared,-1,job.primitive?1:0);gpu.stats.probeUploadBytes+=240;
        const encoder=gpu.device.createCommandEncoder();gpu.pass(encoder,source,output,uniform,{input:'f32',output:'f32',oklab:prepared},count,curves,color);gpu.device.queue.submit([encoder.finish()]);gpu.stats.probeDispatches++;
        const actual=new Float32Array(await gpu.read(output,values.byteLength));gpu.stats.probeReadbackBytes+=values.byteLength;let outside=0,maxError=0;
        for(let i=0;i<actual.length;i++){const error=Math.abs(actual[i]-job.expected[i]);maxError=Math.max(maxError,error);if(!Number.isFinite(actual[i])||error>2e-6+2e-5*Math.abs(job.expected[i]))outside++;}
        checks.push({kind:job.primitive?'normalized-fma-two-sum':job.settings.vectorNodes?'vector-nodes-output':job.settings.wheelModel?'wheel-output':'oklab-output',population:actual.length,GREEN:actual.length-outside,RED:outside,uninspected:0,maxError});
      }
    })().finally(()=>gpu.retire(resources));
    let reason='';try{await Promise.race([core,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Oklab GPU precision probe timeout')),timeoutMs);})]);if(checks.some(c=>c.RED))reason='Oklab GPU precision probe mismatch';if(forceFailure)reason='Forced Oklab GPU precision probe rejection';if(gpu.failed||gpu.disposed)reason='Oklab GPU device lost during precision probe';}catch(error){reason=String(error.message||error);}finally{clearTimeout(timer);}
    const inspected=checks.reduce((n,c)=>n+c.population,0),result={version:fixture.version,deviceGeneration:gpu.deviceGeneration,supported:!reason,verdict:reason?'NOT-SUPPORTED':'GREEN',reason,population,GREEN:checks.reduce((n,c)=>n+c.GREEN,0),RED:checks.reduce((n,c)=>n+c.RED,0),uninspected:population-inspected,forcedFailure:forceFailure,checks:checks.map(c=>({...c})),wallMs:performance.now()-started};gpu.stats.probeMs=result.wallMs;return result;
  }
  root.SceneOklabProbe={fixture:freeze(fixture),run};
})(globalThis);
