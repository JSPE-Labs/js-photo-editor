import { existsSync } from 'node:fs';

// Optional local sample RAW inputs for local development.
// Public source checkouts ship without bundled personal photos; open your own files in the app.
export const defaultRawInputs = [];

export function buildDefaultRawCatalog(inputs = defaultRawInputs, exists = existsSync) {
  const photos = [], routes = new Map();
  const placeholder = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="200"><rect width="300" height="200" fill="#282828"/><text x="150" y="105" text-anchor="middle" fill="#aaa" font-size="28">RAW</text></svg>');
  for (const input of inputs) {
    if (!exists(input.source)) continue;
    const rawUrl = `/raw-samples/${input.id}.arw`, jpegUrl = `/raw-samples/${input.id}.jpg`;
    const hasJpeg = exists(input.jpeg), thumbnail = hasJpeg ? jpegUrl : placeholder;
    routes.set(rawUrl, { path: input.source, type: 'application/octet-stream' });
    if (hasJpeg) routes.set(jpegUrl, { path: input.jpeg, type: 'image/jpeg' });
    photos.push({
      id: input.id, number: input.number, filename: input.filename, folder: input.folder,
      width: input.width, height: input.height, originalWidth: input.width, originalHeight: input.height,
      url: thumbnail, thumbnail, rawUrl, defaultRaw: true, jpegThumbnail: hasJpeg
    });
  }
  return { photos, routes };
}
