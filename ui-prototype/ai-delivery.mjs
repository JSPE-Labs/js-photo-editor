import { realpathSync, statSync, openSync, readSync, closeSync } from 'node:fs';
import { join, dirname, relative, isAbsolute, sep } from 'node:path';
import { createHash } from 'node:crypto';
import catalog from './ai-model-manifest.js';
import loader from './ai-ort-loader.js';

const models = catalog.MODELS;
const wasm = loader.ASYNCIFY_WASM_MANIFEST;
export const routes = new Map();
for (const model of [...models, wasm]) {
  let offset = 0;
  for (const part of [...model.parts, ...(model.externalData || [])]) {
    const runtime = model === wasm;
    const name = part.url.slice(runtime ? '/vendor/onnxruntime-web/'.length : '/ai-models/'.length);
    const flat = runtime ? 'ort-wasm-simd-threaded.asyncify.wasm' :
      name.endsWith('.bin') ? dirname(name) + '.onnx' : name;
    if (routes.has(part.url) || part.bytes > 20 * 1024 ** 2) throw Error(part.url);
    routes.set(part.url, { ...part, modelId:model.modelId, runtime, name, flat, offset: flat === name ? 0 : offset,
      size: flat === name ? part.bytes : model.bytes });
    offset += part.bytes;
  }
}

// Resolve junctions as well as symlinks. Open the checked canonical path.
export function containedFile(dir, name, bytes) {
  if (!dir) return null;
  try {
    const root = realpathSync.native(dir);
    const file = realpathSync.native(join(root, name));
    const rel = relative(root, file);
    if (!rel || isAbsolute(rel) || rel === '..' || rel.startsWith('..' + sep)) return null;
    const stat = statSync(file);
    return stat.isFile() && (bytes === undefined || stat.size === bytes) ? file : null;
  } catch {
    return null;
  }
}

export function locate(part, dirs) {
  const dir = part.runtime ? dirs.ort : dirs.models;
  const file = containedFile(dir, part.name, part.bytes);
  if (file) return { file, start: 0 };
  if (part.flat === part.name) return null;
  const flat = containedFile(dir, part.flat, part.size);
  return flat ? { file: flat, start: part.offset } : null;
}

export function availability(dirs) {
  const ready = model => [...model.parts, ...(model.externalData || [])].every(p => locate(routes.get(p.url), dirs));
  const modelCount = models.filter(ready).length;
  return { available: modelCount === models.length, ortWasmAvailable: ready(wasm), modelCount };
}

export function addVerifiedParts(files, dirs) {
  for (const model of [...models, wasm]) {
    const hash = createHash('sha256');
    for (const part of [...model.parts, ...(model.externalData || [])]) {
      const source = locate(routes.get(part.url), dirs);
      if (!source) throw Error('Missing or wrong size: ' + part.url);
      const bytes = Buffer.alloc(part.bytes);
      const fd = openSync(source.file, 'r');
      try {
        let n = 0;
        while (n < bytes.length) {
          const count = readSync(fd, bytes, n, bytes.length - n, source.start + n);
          if (!count) throw Error('Unexpected EOF: ' + part.url);
          n += count;
        }
      } finally { closeSync(fd); }
      if (createHash('sha256').update(bytes).digest('hex') !== part.sha256) throw Error('SHA-256: ' + part.url);
      if (model.parts.includes(part)) hash.update(bytes);
      files.set(part.url.slice(1), bytes);
    }
    if (hash.digest('hex') !== model.sha256) throw Error('SHA-256: ' + model.modelId);
  }
  files.set('ai-models/availability.json', Buffer.from(JSON.stringify(availability(dirs))));
}
