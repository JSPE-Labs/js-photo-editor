use crate::{json, response, Response, Value};
use std::{
    collections::HashMap,
    env,
    fs::File,
    io::{Read, Seek, SeekFrom},
    path::{Path, PathBuf},
};

fn directory(key: &str, default: &str) -> Option<PathBuf> {
    env::var_os(key)
        .map(PathBuf::from)
        .or_else(|| Some(env::current_exe().ok()?.parent()?.join(default)))
}

// All names and ranges come from the packaged manifest, never the request path.
fn locate(root: &Path, part: &Value) -> Option<(File, u64)> {
    let root = root.canonicalize().ok()?;
    let open = |name: &str, size: &str| {
        let path = root.join(part[name].as_str()?).canonicalize().ok()?;
        if path == root || !path.starts_with(&root) {
            return None;
        }
        let file = File::open(path).ok()?;
        let meta = file.metadata().ok()?;
        (meta.is_file() && meta.len() == part[size].as_u64()?).then_some(file)
    };
    if let Some(file) = open("name", "bytes") {
        return Some((file, 0));
    }
    Some((open("flat", "size")?, part["offset"].as_u64()?))
}

pub fn serve(route: &str, head: bool, parts: &Value) -> Response<Vec<u8>> {
    let models = directory("JSPE_AI_MODELS_DIR", "ai-models");
    let ort = directory("JSPE_ORT_WEB_DIST", "vendor/onnxruntime-web");
    let lookup = |part: &Value| {
        let dir = if part["runtime"] == true {
            &ort
        } else {
            &models
        };
        locate(dir.as_deref()?, part)
    };
    if route == "/ai-models/availability.json" {
        let mut ready = HashMap::new();
        let mut wasm = true;
        for part in parts.as_object().unwrap().values() {
            if part["runtime"] == true {
                wasm &= lookup(part).is_some();
            } else {
                *ready
                    .entry(part["modelId"].as_str().unwrap())
                    .or_insert(true) &= lookup(part).is_some();
            }
        }
        let count = ready.values().filter(|&&v| v).count();
        let data = json!({"available":count > 0 && count == ready.len(), "ortWasmAvailable":wasm, "modelCount":count});
        return response(
            200,
            "application/json",
            if head {
                vec![]
            } else {
                data.to_string().into_bytes()
            },
        );
    }
    let part = &parts[route];
    let Some((mut file, offset)) = lookup(part) else {
        return response(404, "text/plain", vec![]);
    };
    let bytes = part["bytes"].as_u64().unwrap() as usize;
    let mut body = vec![0; if head { 0 } else { bytes }];
    if file
        .seek(SeekFrom::Start(offset))
        .and_then(|_| file.read_exact(&mut body))
        .is_err()
    {
        return response(500, "text/plain", vec![]);
    }
    let mut reply = response(200, "application/octet-stream", body);
    reply.headers_mut().insert("Content-Length", bytes.into());
    reply
}

#[cfg(test)]
mod tests {
    use super::*;
    use sha2::{Digest, Sha256};

    #[test]
    fn both_chunk_and_flat_paths_must_stay_in_their_directory() {
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
        let size = root.join("../Cargo.toml").metadata().unwrap().len();
        let mut part = json!({"name":"../Cargo.toml", "bytes":size,
            "flat":"../Cargo.toml", "size":size, "offset":0});
        assert!(locate(&root, &part).is_none());
        part["flat"] = json!("ai_delivery.rs");
        part["size"] = json!(root.join("ai_delivery.rs").metadata().unwrap().len());
        assert!(locate(&root, &part).is_some());
    }

    #[test]
    fn packaged_routes_are_pinned_and_reject_unknown_paths() {
        let inputs: Value = serde_json::from_slice(
            crate::FRONTEND
                .get_file("local-inputs.json")
                .unwrap()
                .contents(),
        )
        .unwrap();
        let parts = &inputs["aiParts"];
        assert_eq!(parts.as_object().unwrap().len(), 35);
        assert_eq!(serve("/ai-models/foo", false, parts).status(), 404);
        assert_eq!(
            serve("/ai-models/../index.html", false, parts).status(),
            404
        );
        let response = serve("/ai-models/availability.json", false, parts);
        assert_eq!(response.headers()["cache-control"], "no-store");
        let status: Value = serde_json::from_slice(response.body()).unwrap();
        assert!(status["modelCount"].is_number());
        if env::var_os("JSPE_VERIFY_AI_PARTS").is_some() {
            assert_eq!(
                status,
                json!({"available":true, "modelCount":16, "ortWasmAvailable":true})
            );
            for (url, part) in parts.as_object().unwrap() {
                let head = serve(url, true, parts);
                assert_eq!(head.status(), 200);
                assert!(head.body().is_empty());
                let data = serve(url, false, parts);
                assert_eq!(data.status(), 200);
                assert_eq!(data.body().len() as u64, part["bytes"].as_u64().unwrap());
                assert_eq!(format!("{:x}", Sha256::digest(data.body())), part["sha256"]);
            }
        }
    }
}
