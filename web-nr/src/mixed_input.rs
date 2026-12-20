use crate::parity;
use anyhow::{Result, ensure};
use serde::Deserialize;
use std::collections::BTreeSet;
pub const TABLE_SHA: &str = "31410d52c53be54a9b60d5c03210ee132161e490c76bce17b628b37637d7e2c7";
pub const TABLE: &[u8] = include_bytes!("mixed-bindings.json");
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Mode {
    Normal,
    Mini,
    Nano,
}
impl Mode {
    pub fn parse(s: &str) -> Result<Self> {
        Ok(match s {
            "normal" => Self::Normal,
            "mini" => Self::Mini,
            "nano" => Self::Nano,
            _ => anyhow::bail!("Explicit selected mixed mode required"),
        })
    }
    pub fn name(self) -> &'static str {
        match self {
            Self::Normal => "normal",
            Self::Mini => "mini",
            Self::Nano => "nano",
        }
    }
    pub fn strategy(self) -> &'static str {
        match self {
            Self::Normal => "selected-half-resident-head-recompute",
            Self::Mini => "selected-w8-materialized-half-up1-b3-windowed",
            Self::Nano => "selected-w8-half-host-feature-skip",
        }
    }
}
#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Binding {
    pub mode: String,
    pub name: String,
    pub shape: Vec<usize>,
    pub storage_dtype: String,
    pub bytes: usize,
    pub sha256: String,
    pub verdict: String,
    pub compute_qualified: bool,
}
impl Binding {
    pub fn check_bytes(&self, bytes: &[u8]) -> Result<()> {
        ensure!(
            bytes.len() == self.bytes && parity::hash(bytes) == self.sha256,
            "Selected {} bytes/hash mismatch",
            self.name
        );
        let width = match self.storage_dtype.as_str() {
            "float16-le" => 2,
            "float32-le" => 4,
            _ => anyhow::bail!("Selected storage dtype"),
        };
        ensure!(
            self.shape
                .iter()
                .try_fold(width, |n: usize, v| n.checked_mul(*v))
                == Some(bytes.len()),
            "Parameter shape mismatch"
        );
        if width == 2 {
            ensure!(
                bytes
                    .chunks_exact(2)
                    .all(|b| u16::from_le_bytes([b[0], b[1]]) & 0x7c00 != 0x7c00),
                "Nonfinite Half parameter"
            );
        } else {
            ensure!(
                bytes
                    .chunks_exact(4)
                    .all(|b| f32::from_le_bytes(b.try_into().unwrap()).is_finite()),
                "Nonfinite Float parameter"
            );
        }
        Ok(())
    }
}
pub fn selected(mode: Mode) -> Result<Vec<Binding>> {
    ensure!(
        parity::hash(TABLE) == TABLE_SHA,
        "Selected IO table identity"
    );
    #[derive(Deserialize)]
    struct Table {
        bindings: Vec<Binding>,
    }
    let table: Table = serde_json::from_slice(TABLE)?;
    let rows: Vec<_> = table
        .bindings
        .into_iter()
        .filter(|r| r.mode == mode.name())
        .collect();
    ensure!(
        rows.len() == 136 && rows.iter().map(|r| &r.name).collect::<BTreeSet<_>>().len() == 136,
        "Selected semantic role closure"
    );
    ensure!(
        rows.iter()
            .filter(|r| r.storage_dtype == "float16-le")
            .count()
            == 74
            && rows
                .iter()
                .filter(|r| r.storage_dtype == "float32-le")
                .count()
                == 62
            && rows.iter().all(|r| !r.compute_qualified),
        "Selected precision/qualification differs"
    );
    Ok(rows)
}
