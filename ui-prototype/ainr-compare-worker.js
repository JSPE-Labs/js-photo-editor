// One serial, viewport-sized Work evaluator per open AI panel.
importScripts('/color-engine.js','/scene-tone.js','/scene-balance.js','/scene-curves.js',
  '/scene-oklab.js','/scene-wheels.js','/scene-film.js','/scene-effects.js','/scene-optics.js','/scene-lut.js','/raw-default-profile.js',
  '/scene-color.js','/ainr-execution.js','/raw-delta-work.js','/scene-source-wb.js',
  '/scene-work.js','/display-mapping.js','/scene-analysis.js','/display-color.js','/scene-presentation.js');

function develop(frame,settings,preferences,scene){
  const {originalWidth:width,originalHeight:height,region:r,contentRegion:c}=frame;
  // Keep the inspection grid in sensor pixels. Photo-space masks must still
  // address the original photograph, including the spatial filter margins.
  const crop={x:r.x/width,y:r.y/height,w:r.width/width,h:r.height/height,rotation:0};
  frame.maskGeometry={width,height,crops:[{width,height,crop}]};
  const result=scene?SceneWork.reference(frame,settings,{storage:'f16'}):AdvancedColorEngine.render(frame,settings);
  if(c.width!==r.width||c.height!==r.height){
    const data=new result.data.constructor(c.width*c.height*4);
    for(let y=0;y<c.height;y++){
      const offset=((c.y-r.y+y)*r.width+c.x-r.x)*4;
      data.set(result.data.subarray(offset,offset+c.width*4),y*c.width*4);
    }
    Object.assign(result,{width:c.width,height:c.height,data});
  }
  return scene?ScenePresentation.display(result,preferences):result;
}

self.onmessage=({data:{frames,settings,preferences,scene}})=>{
  try{
    const copies=frames.map(frame=>develop(frame,settings,preferences,scene));
    self.postMessage({copies},copies.map(copy=>copy.data.buffer));
  }catch(error){self.postMessage({error:error.message});}
};
