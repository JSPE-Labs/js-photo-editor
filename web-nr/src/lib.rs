use std::collections::BTreeMap;
use burn::tensor::{Device, FloatDType, Tensor, TensorData, wgpu::WgpuBackend};
use serde_json::{Value,json};
use wasm_bindgen::prelude::*;
#[path="../../native-nr/src/parity.rs"]
mod parity;
#[path="../../native-nr/src/model.rs"]
mod model;

const MANIFEST:&str="3a56d706ee2e6f06a55293b9ea4b10372bc5bd126ef69077f19beb72f3c87b8e";
const PARAMETER_BYTES:usize=15_282_866*4;
fn error(e:impl std::fmt::Display)->JsValue{JsValue::from_str(&e.to_string())}
fn decoded(blob:&parity::Blob,bytes:&[u8])->Result<Vec<f32>,JsValue>{
    if bytes.len()!=blob.bytes || bytes.len()%4!=0 || parity::hash(bytes)!=blob.sha256 {return Err(error("Weight bytes/hash mismatch"))}
    let expected=blob.shape.iter().try_fold(4usize,|n,d|n.checked_mul(*d)).ok_or_else(||error("Weight shape overflow"))?;
    if expected!=bytes.len(){return Err(error("Weight shape/bytes mismatch"))}
    let values:Vec<f32>=bytes.chunks_exact(4).map(|b|f32::from_le_bytes(b.try_into().unwrap())).collect();
    if values.iter().any(|v|!v.is_finite()){return Err(error("Nonfinite weight"))}Ok(values)
}

/// One Worker owns one session. There is no default/native/network fallback.
#[wasm_bindgen]
pub struct WebAinr {
    manifest:Vec<u8>,
    specs:BTreeMap<String,parity::Blob>,
    pending:BTreeMap<String,Vec<u8>>,
    model:Option<model::Model>,
    device:Option<Device>,
    binding_limit:u64,
    working_budget:u64,
}
#[wasm_bindgen]
impl WebAinr {
    #[wasm_bindgen(constructor)]
    pub fn new(manifest:Vec<u8>,working_budget:u32)->Result<WebAinr,JsValue>{
        if manifest.len()>2*1024*1024||parity::hash(&manifest)!=MANIFEST{return Err(error("Exact selected weight manifest required"))}
        if working_budget as usize <= PARAMETER_BYTES{return Err(error("Explicit working budget required"))}
        let value:Value=serde_json::from_slice(&manifest).map_err(error)?;
        let specs:BTreeMap<String,parity::Blob>=serde_json::from_value(value["tensors"].clone()).map_err(error)?;
        if specs.len()!=141 || specs.values().map(|b|b.bytes).sum::<usize>()!=PARAMETER_BYTES{return Err(error("Selected tensor population/size differs"))}
        Ok(Self{manifest,specs,pending:BTreeMap::new(),model:None,device:None,binding_limit:0,working_budget:working_budget as u64})
    }
    pub fn add_tensor(&mut self,name:String,bytes:Vec<u8>)->Result<(),JsValue>{
        if self.model.is_some()||self.pending.contains_key(&name){return Err(error("Model already initialized or tensor duplicated"))}
        let spec=self.specs.get(&name).ok_or_else(||error("Unknown selected tensor"))?;
        decoded(spec,&bytes)?;self.pending.insert(name,bytes);Ok(())
    }
    pub async fn initialize(&mut self)->Result<String,JsValue>{
        if self.model.is_some(){return Err(error("Session already initialized"))}
        if self.pending.len()!=self.specs.len(){return Err(error("Weight closure incomplete"))}
        let (mut device,setup)=Device::wgpu_options().graphics_api(WgpuBackend::WebGpu).tasks_max(8).init_with_setup_async().await.map_err(error)?;
        device.configure(FloatDType::F32).map_err(error)?;
        let info=setup.adapter.get_info();
        let name=info.name.to_ascii_lowercase();
        if format!("{:?}",info.device_type)=="Cpu"||name.contains("swiftshader")||name.contains("llvmpipe"){return Err(error("Software adapter is not GPU acceleration"))}
        let binding=setup.device.limits().max_storage_buffer_binding_size as u64;
        let mut by_file:BTreeMap<String,Vec<f32>>=BTreeMap::new();
        for (name,spec) in &self.specs {
            let bytes=self.pending.remove(name).ok_or_else(||error("Weight disappeared"))?;
            if by_file.insert(spec.file.clone(),decoded(spec,&bytes)?).is_some(){return Err(error("Duplicate weight file"))}
        }
        let mut loaded=model::Model::from_reader(&self.manifest,&device,binding,|blob|by_file.remove(&blob.file).ok_or_else(||anyhow::anyhow!("Weight missing"))).map_err(error)?;
        if !by_file.is_empty(){return Err(error("Unused weight payload"))}
        loaded.stream_neighbours(16).map_err(error)?;
        self.binding_limit=binding;self.device=Some(device);self.model=Some(loaded);
        Ok(json!({"backend":"burn-webgpu-f32","manifestSha256":MANIFEST,"tensors":141,"dtype":"f32","bindingLimitBytes":binding,"workingBudgetBytes":self.working_budget,"hardwareQualified":false,"adapter":{"name":info.name,"backend":format!("{:?}",info.backend),"deviceType":format!("{:?}",info.device_type)},"neighbourRows":16,"core":256,"halo":128}).to_string())
    }
    /// Caller extracts an aligned window on the same globally padded grid.
    /// This is model RAW4, not WB/demosaic/output RGB.
    pub async fn infer_tile(&self,input:Vec<f32>,height:u32,width:u32)->Result<Vec<f32>,JsValue>{
        let h=height as usize;let w=width as usize;
        if h<4||w<4||h>512||w>512||h%4!=0||w%4!=0||h.checked_mul(w).and_then(|n|n.checked_mul(8))!=Some(input.len())||input.iter().any(|v|!v.is_finite()){return Err(error("Finite aligned NCHW1x8 tile required"))}
        let largest=((h.min(44)) as u64).checked_mul(w as u64).and_then(|n|n.checked_mul(800*4)).ok_or_else(||error("Tile overflow"))?;
        // Conservative explicit scheduling estimate, never a measured VRAM claim.
        let estimated=largest.checked_mul(8).and_then(|n|n.checked_add(PARAMETER_BYTES as u64)).ok_or_else(||error("Budget overflow"))?;
        if largest>self.binding_limit||estimated>self.working_budget{return Err(error("Tile exceeds selected binding/working budget; no halo or precision reduction"))}
        let device=self.device.as_ref().ok_or_else(||error("Session not initialized"))?;
        let tensor=Tensor::<4>::from_data(TensorData::new(input,[1,8,h,w]),device);
        let output=self.model.as_ref().unwrap().forward(tensor).map_err(error)?;
        let data=output.into_data_async().await.map_err(error)?;
        let values=data.to_vec::<f32>().map_err(error)?;
        if values.len()!=4*h*w||values.iter().any(|v|!v.is_finite()){return Err(error("Model output shape/range mismatch"))}Ok(values)
    }
}

mod mixed_input;
mod mixed_model;
mod mixed_runtime;
mod mixed_schedule;
pub use mixed_runtime::WebMixedAinr;
