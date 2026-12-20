(function(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ViewportPreview = api;
})(globalThis, function() {
  const ratios = [1, 1 / 2, 1 / 3, 1 / 4];
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  function normalizeRatio(value) {
    const n = Number(value);
    return ratios.find(r => Math.abs(n - r) < 1e-8) || 1 / 3;
  }
  function dimensions(width, height, settings) {
    const sizes = [{width, height}];
    for (const item of settings) {
      const previous = sizes.at(-1), crop = item.crop;
      sizes.push(crop ? {width:Math.max(1, Math.round(previous.width * crop.w)), height:Math.max(1, Math.round(previous.height * crop.h))} : {...previous});
    }
    return sizes;
  }
  function basePlan({width,height,sourceWidth=width,sourceHeight=height,viewportWidth,viewportHeight,ratio=1/3,dpr=1}) {
    const budget = Math.max(sourceWidth,sourceHeight) * normalizeRatio(ratio);
    const screenScale = Math.min(Math.max(1,viewportWidth)/width,Math.max(1,viewportHeight)/height) * (Number.isFinite(dpr) && dpr>0 ? dpr : 1);
    const scale = Math.min(1,budget/Math.max(width,height),screenScale);
    return {width:Math.max(1,Math.floor(width*scale+1e-7)),height:Math.max(1,Math.floor(height*scale+1e-7)),budget,scale};
  }
  function plan({width, height, sourceWidth = width, sourceHeight = height, image, viewport, ratio = 1 / 3, dpr = 1}) {
    if (![width, height, image.width, image.height, dpr].every(v => Number.isFinite(v) && v > 0)) return null;
    const left = Math.max(image.left, viewport.left), top = Math.max(image.top, viewport.top);
    const right = Math.min(image.right, viewport.right), bottom = Math.min(image.bottom, viewport.bottom);
    if (right <= left || bottom <= top) return null;
    // Integer boundaries preserve source pixel alignment at 1:1 and higher zoom.
    const x = clamp(Math.floor((left - image.left) / image.width * width), 0, width - 1);
    const y = clamp(Math.floor((top - image.top) / image.height * height), 0, height - 1);
    const endX = clamp(Math.ceil((right - image.left) / image.width * width), x + 1, width);
    const endY = clamp(Math.ceil((bottom - image.top) / image.height * height), y + 1, height);
    const region = {x, y, width:endX - x, height:endY - y};
    const budget = Math.max(sourceWidth, sourceHeight) * normalizeRatio(ratio);
    const screenScale = Math.min(image.width / width, image.height / height) * dpr;
    // A fitted-preview limit must not reduce a visible 1:1 crop on high-DPI screens.
    // Allow one layout subpixel of rounding, retaining the tile renderer's output cap.
    const native = image.width * dpr >= width - dpr / 64 && image.height * dpr >= height - dpr / 64;
    const scale = native && region.width * region.height <= 8388608 ? 1
      : Math.min(1, budget / Math.max(region.width, region.height), screenScale);
    // Neighbours use the visible sampling density, never a wider buffer's cap.
    const prefetchLeft = Math.max(0, Math.floor(x - region.width / 2));
    const prefetchRight = Math.min(width, Math.ceil(endX + region.width / 2));
    return {region, width:Math.max(1, Math.floor(region.width * scale + 1e-7)), height:Math.max(1, Math.floor(region.height * scale + 1e-7)), scale,
      prefetchRegion:{x:prefetchLeft,y,width:prefetchRight-prefetchLeft,height:region.height},
      zoom:screenScale * 100, pixelExact:scale >= 1 - 1e-8,
      placement:{left:x / width, top:y / height, width:region.width / width, height:region.height / height}};
  }
  return {ratios, normalizeRatio, dimensions, basePlan, plan};
});
