use crate::{
    mixed_input::{self, Binding, Mode},
    mixed_model::MixedModel,
};
use burn::tensor::{Device, FloatDType, Tensor, TensorData, wgpu::WgpuBackend};
use serde_json::json;
use std::collections::BTreeMap;
use wasm_bindgen::prelude::*;
fn error(e: impl std::fmt::Display) -> JsValue {
    JsValue::from_str(&e.to_string())
}
/// Diagnostic-only selected mixed engine, deliberately not a production provider.
/// Input preparation, GPU feature support and compute qualification stay separate.
#[wasm_bindgen]
pub struct WebMixedAinr {
    mode: Mode,
    specs: Vec<Binding>,
    pending: BTreeMap<String, Vec<u8>>,
    model: Option<MixedModel>,
    device: Option<Device>,
    binding: u64,
    budget: u64,
    initializing: bool,
}
#[wasm_bindgen]
impl WebMixedAinr {
    #[wasm_bindgen(constructor)]
    pub fn new(mode: String, working_budget: u32) -> Result<Self, JsValue> {
        let mode = Mode::parse(&mode).map_err(error)?;
        let specs = mixed_input::selected(mode).map_err(error)?;
        let bytes: usize = specs.iter().map(|s| s.bytes).sum();
        if working_budget as usize <= bytes {
            return Err(error("Explicit mixed working budget required"));
        }
        Ok(Self {
            mode,
            specs,
            pending: BTreeMap::new(),
            model: None,
            device: None,
            binding: 0,
            budget: working_budget as u64,
            initializing: false,
        })
    }
    pub fn add_tensor(&mut self, name: String, bytes: Vec<u8>) -> Result<(), JsValue> {
        if self.initializing || self.model.is_some() || self.pending.contains_key(&name) {
            return Err(error("Duplicate or late mixed weight"));
        }
        let spec = self
            .specs
            .iter()
            .find(|b| b.name == name)
            .ok_or_else(|| error("Unknown mixed role"))?;
        spec.check_bytes(&bytes).map_err(error)?;
        self.pending.insert(name, bytes);
        Ok(())
    }
    pub async fn initialize(&mut self) -> Result<String, JsValue> {
        if self.initializing || self.pending.len() != 136 {
            return Err(error("Incomplete/used mixed session"));
        }
        self.initializing = true;
        let (mut device, setup) = Device::wgpu_options()
            .graphics_api(WgpuBackend::WebGpu)
            .tasks_max(8)
            .init_with_setup_async()
            .await
            .map_err(error)?;
        device.configure(FloatDType::F32).map_err(error)?;
        if !device.supports_dtype(FloatDType::F16) {
            return Err(error(
                "Selected mixed graph requires actual F16 storage/conversion/arithmetic; no F32 alias",
            ));
        }
        let info = setup.adapter.get_info();
        let name = info.name.to_ascii_lowercase();
        if format!("{:?}", info.device_type) == "Cpu"
            || name.contains("swiftshader")
            || name.contains("llvmpipe")
        {
            return Err(error("Software adapter is not mixed GPU"));
        }
        self.binding = setup.device.limits().max_storage_buffer_binding_size as u64;
        self.model = Some(
            MixedModel::from_selected(self.mode, &self.specs, &mut self.pending, &device)
                .map_err(error)?,
        );
        self.device = Some(device);
        Ok(json!({"backend":"burn-webgpu-selected-mixed-v1","mode":self.mode.name(),"strategy":self.mode.strategy(),"bindingTableSha256":mixed_input::TABLE_SHA,"parameters":136,"parameterF16":74,"parameterF32":62,"parameterBytes":self.specs.iter().map(|s|s.bytes).sum::<usize>(),"originalLineage":{"population":136,"GREEN":self.specs.iter().filter(|b|b.verdict=="GREEN").count(),"UNKNOWN":self.specs.iter().filter(|b|b.verdict=="UNKNOWN").count(),"RED":0,"uninspected":0},"compileInputLineage":"UNKNOWN","computeQualified":false,"available":false,"f16DeviceSupport":true,"features":format!("{:?}",setup.device.features()),"bindingLimitBytes":self.binding,"workingBudgetBytes":self.budget,"memoryScope":"Conservative scheduling bound; no measured peak or mobile qualification","offsetSamplingFinalSum":"F32","neighbourRows":16,"externalHalo":128,"adapter":{"name":info.name,"backend":format!("{:?}",info.backend),"deviceType":format!("{:?}",info.device_type)}}).to_string())
    }
    pub async fn infer_tile(
        &self,
        input: Vec<f32>,
        height: u32,
        width: u32,
    ) -> Result<Vec<f32>, JsValue> {
        let (h, w) = (height as usize, width as usize);
        if h < 4
            || w < 4
            || h > 512
            || w > 512
            || h % 4 != 0
            || w % 4 != 0
            || h.checked_mul(w).and_then(|n| n.checked_mul(8)) != Some(input.len())
            || input.iter().any(|v| !v.is_finite())
        {
            return Err(error("Finite aligned full-window NCHW1x8 required"));
        }
        let largest = (h.min(44) * w * 800 * 4) as u64;
        let parameters = self.specs.iter().map(|s| s.bytes as u64).sum::<u64>();
        // F32 sampling remains live even where persistent activations use F16.
        let estimate = largest * 8 + parameters + (h * w * 8 * 4) as u64;
        if largest > self.binding || estimate > self.budget {
            return Err(error(
                "Mixed tile exceeds explicit budget; no precision/halo reduction",
            ));
        }
        let device = self
            .device
            .as_ref()
            .ok_or_else(|| error("Mixed session not initialized"))?;
        let output = self
            .model
            .as_ref()
            .unwrap()
            .forward(Tensor::from_data(
                TensorData::new(input, [1, 8, h, w]),
                device,
            ))
            .await
            .map_err(error)?;
        let data = output.into_data_async().await.map_err(error)?;
        let values = data.to_vec::<f32>().map_err(error)?;
        if values.len() != 4 * h * w || values.iter().any(|v| !v.is_finite()) {
            return Err(error("Mixed output shape/nonfinite"));
        }
        Ok(values)
    }
}
