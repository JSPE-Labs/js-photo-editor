import {RawGpuDeveloper} from './raw-gpu-develop.js';
self.postMessage({type:'initializing'});
const developer=new RawGpuDeveloper();
const ready=developer.ready();ready.catch(error=>self.postMessage({error:String(error.message||error)}));
let busy=false;
self.onmessage=async({data:{image,metadata}})=>{
  if(busy){self.postMessage({error:'GPU RAW worker already used'});return;}busy=true;
  try{await ready;const result=await developer.develop(image,metadata);self.postMessage(result,[result.image.data.buffer]);}
  catch(error){self.postMessage({error:String(error.message||error)});}
  finally{developer.dispose();}
};
