(function(root, factory) {
  const node = typeof module === 'object' && module.exports;
  const api = factory(node ? require('./color-engine.js') : root.AdvancedColorEngine,
    node ? require('./scene-color.js') : root.SceneColor,
    node ? require('./scene-lut-document.js') : root.SceneLutDocument);
  if (node) module.exports = api;
  else root.StyleTransfer = api;
})(globalThis, function(E, S, Lut) {
  'use strict';
  const t = (key, params, fallback) => {
    if (globalThis.JSPEi18n?.t) return globalThis.JSPEi18n.t(key, params, fallback);
    const base = typeof fallback === 'string' ? fallback : (fallback?.other ?? key);
    return String(base).replace(/\{([\w]+)\}/g, (m, k) => (params && Object.hasOwn(params, k) ? params[k] ?? m : m));
  };
  const clamp = (v, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
  const mix = (a, b, t) => a + (b - a) * t;
  const smooth = (a, b, x) => {
    const t = clamp((x - a) / (b - a));
    return t * t * (3 - 2 * t);
  };
  const degrees = (a, b) => (Math.atan2(b, a) * 180 / Math.PI + 360) % 360;
  const zones = ['shadows', 'midtones', 'highlights'];
  const weights = y => {
    const s = smooth(.38, .12, y), h = smooth(.62, .88, y);
    return [s, 1 - s - h, h];
  };
  // Y' is display-referred Rec.709 luma. Use linear sRGB only for Oklab.
  const luma = (r, g, b) => .2126*r + .7152*g + .0722*b;
  const linear = Float64Array.from({length:256}, (_, i) => S.decode(i / 255));
  function lab(r, g, b) {
    const l = Math.cbrt(.4122214708*r + .5363325363*g + .0514459929*b);
    const m = Math.cbrt(.2119034982*r + .6806995451*g + .1073969566*b);
    const s = Math.cbrt(.0883024619*r + .2817188376*g + .6299787005*b);
    return [.2104542553*l + .793617785*m - .0040720468*s,
      1.9779984951*l - 2.428592205*m + .4505937099*s,
      .0259040371*l + .7827717662*m - .808675766*s];
  }
  function rgb(L, a, b) {
    const l = (L + .3963377774*a + .2158037573*b)**3;
    const m = (L - .1055613458*a - .0638541728*b)**3;
    const s = (L - .0894841775*a - 1.291485548*b)**3;
    return [4.0767416621*l - 3.3077115913*m + .2309699292*s,
      -1.2684380046*l + 2.6097574011*m - .3413193965*s,
      -.0041960863*l - .7034186147*m + 1.707614701*s].map(v => clamp(S.encode(v)));
  }

  const bands = E.colorMixBands.map(b => b.id);
  const anchors = S.oklab.anchors;
  // Crossfade neighbouring Oklab anchors, including magenta through red.
  function sector(hue) {
    let i = anchors.length - 1;
    while (i > 0 && hue < anchors[i]) i--;
    if (hue < anchors[0]) { i = anchors.length - 1; hue += 360; }
    const j = (i + 1) % anchors.length, end = anchors[j] + (j ? 0 : 360);
    return [i, j, smooth(anchors[i], end, hue), hue - anchors[i], hue - end];
  }
  function quantile(hist, total, fraction) {
    let sum = 0;
    for (let i = 0; i < hist.length; i++) {
      sum += hist[i];
      if (sum >= total * fraction) return i / (hist.length - 1);
    }
    return 1;
  }
  const percentiles = [1, 5, 15, 25, 50, 75, 85, 95, 99];
  const neutral = [0, .05, .15, .25, .48, .75, .85, .95, 1];
  const standardChroma = .085;

  function analyzeFrames(frames) {
    const ys = new Float64Array(4097), cs = new Float64Array(4097);
    const tints = zones.map(() => ({a:0, b:0, weight:0}));
    const stats = bands.map(() => ({weight:0, pull:0, chroma:0, y:0}));
    let total = 0, sumChroma = 0;
    function accumulate(i, w, offset, c, y) {
      const band = stats[i];
      band.weight += w;
      band.pull += w * offset;
      band.chroma += w * c;
      band.y += w * y;
    }
    for (const {width, height, data} of frames) {
      if (!data || data.length !== width * height * 4 || data.BYTES_PER_ELEMENT !== 1)
        throw Error(t('style.analysis.rgbaError', null, '8비트 RGBA 프레임이 필요합니다.'));
      for (let k = 0; k < data.length; k += 4) {
        const alpha = data[k + 3] / 255;
        if (!alpha) continue;
        const r = data[k], g = data[k+1], b = data[k+2];
        const y = luma(r, g, b) / 255;
        const [, a, z] = lab(linear[r], linear[g], linear[b]);
        const c = Math.sqrt(a*a + z*z);
        total += alpha;
        sumChroma += alpha*c;
        ys[Math.round(y*4096)] += alpha;
        cs[Math.round(c*4096)] += alpha;
        // Tukey biweight rejects colourful objects. Cap the remaining vectors.
        const robust = alpha * Math.max(0, 1 - (c / .13)**2)**2;
        const scale = .06 / Math.max(.06, c), w = weights(y);
        for (let i = 0; i < 3; i++) {
          const weight = w[i] * robust, t = tints[i];
          t.a += a * scale * weight;
          t.b += z * scale * weight;
          t.weight += weight;
        }
        if (c > .015) {
          const [i, j, blend, left, right] = sector(degrees(a, z));
          const weight = alpha * smooth(.015, .065, c);
          accumulate(i, weight * (1-blend), left, c, y);
          accumulate(j, weight * blend, right, c, y);
        }
      }
    }
    if (!total) throw Error(t('style.analysis.opaqueError', null, '분석할 불투명 픽셀이 없습니다.'));
    const q = percentiles.map(p => quantile(ys, total, p / 100));
    const quantiles = Object.fromEntries(percentiles.map((p, i) => ['p' + String(p).padStart(2, '0'), q[i]]));
    const blackLift = clamp(q[0], 0, .25), whiteCeiling = clamp(q[8], .75, 1);
    // Retain some slope even for flat scenes or clipped percentiles.
    const curve = neutral.map((x, i) => ({x, y:mix(mix(blackLift, whiteCeiling, x),
      clamp(q[i], blackLift, whiteCeiling), .75)}));
    const tint = Object.fromEntries(zones.map((name, i) => {
      const t = tints[i], denom = Math.max(total*.003, t.weight);
      const a = t.a / denom, b = t.b / denom, chroma = Math.hypot(a, b);
      const swatch = rgb([.34, .61, .89][i], a, b);
      const hex = '#' + swatch.map(v => Math.round(255*v).toString(16).padStart(2,'0')).join('');
      return [name, {a, b, chroma, hue:chroma < 1e-6 ? 0 : degrees(a,b), hex}];
    }));
    const colorMixer = Object.fromEntries(stats.map((s, i) => {
      const id = bands[i], density = s.weight / total, n = s.weight || 1;
      const confidence = smooth(0, .035, density) * (id === 'orange' ? .35 : id === 'red' ? .7 : 1);
      const chroma = s.chroma/n, huePull = s.pull/n;
      return [id, {density, chroma, huePull, hueShift:clamp(huePull*.4,-9,9)*confidence,
        saturationScale:1 + clamp((chroma/standardChroma - 1)*.22,-.2,.2)*confidence,
        luminanceShift:clamp((s.y/n - .48)*.13,-.045,.045)*confidence}];
    }));
    const meanChroma = sumChroma / total, p75Chroma = quantile(cs, total, .75);
    return {frameCount:frames.length, quantiles, blackLift, whiteCeiling, curve, tint, colorMixer,
      contrastRatio:(q[6]-q[2]) / (neutral[6]-neutral[2]), midtoneBias:q[4]-.48,
      meanChroma, p75Chroma, saturation:clamp((meanChroma/standardChroma-1)*.6,-.6,.45),
      vibrance:clamp((p75Chroma/standardChroma-1)*.25,-.25,.25)};
  }

  function toneTransfer(profile, strength = 1) {
    const curve = S.curves.prepareCurve(profile.curve);
    return y => mix(y, S.curves.sample(curve, y), clamp(strength));
  }

  function generateCubeLUT(profile, {size = 33, strength = 1, title = 'JSPE Style', metadata = true} = {}) {
    if (!Number.isInteger(size) || size < 2 || size > 65 || !Number.isFinite(strength)) throw RangeError(t('style.analysis.lutError', null, 'LUT 크기 또는 강도를 확인하세요.'));
    const tone = toneTransfer(profile), amount = clamp(strength);
    const colors = bands.map(id => profile.colorMixer[id]);
    const srgb = {gamut:'srgb', transfer:'srgb', white:'D65', reference:'display-relative'};
    const lines = ['TITLE "' + String(title).replace(/["\r\n]/g,' ').slice(0,120) + '"'];
    if (metadata) lines.push(Lut.marker + JSON.stringify(Lut.descriptor(srgb, srgb, {provenance:{origin:'reference-style'}})));
    lines.push('LUT_3D_SIZE ' + size, 'DOMAIN_MIN 0 0 0', 'DOMAIN_MAX 1 1 1');
    function grade(r, g, b) {
      const y = luma(r,g,b), target = tone(y);
      const [L, a, z] = lab(S.decode(r), S.decode(g), S.decode(b));
      const c = Math.hypot(a,z), [i,j,f] = sector(degrees(a,z));
      const band = key => mix(colors[i][key], colors[j][key], f);
      const angle = band('hueShift') * Math.PI / 180;
      const gain = band('saturationScale') * (1 + profile.saturation) *
        (1 + profile.vibrance * (1 - smooth(0,.16,c)));
      const w = weights(target);
      const tint = key => zones.reduce((sum, zone, k) => sum + w[k]*profile.tint[zone][key], 0);
      // A lightness delta preserves the source hue and avoids division at black.
      const light = L + Math.cbrt(S.decode(target)) - Math.cbrt(S.decode(y));
      return rgb(clamp(light + band('luminanceShift')*smooth(.01,.08,c)),
        gain*(a*Math.cos(angle) - z*Math.sin(angle)) + tint('a'),
        gain*(z*Math.cos(angle) + a*Math.sin(angle)) + tint('b'));
    }
    for (let b = 0; b < size; b++) for (let g = 0; g < size; g++) for (let r = 0; r < size; r++) {
      const input = [r/(size-1), g/(size-1), b/(size-1)];
      const output = amount ? grade(...input) : input;
      lines.push(input.map((v,i) => mix(v, output[i], amount).toFixed(7)).join(' '));
    }
    return lines.join('\n') + '\n';
  }

  function toWorkRecipe(profile, {strength = 1, isScene = true} = {}) {
    const amount = clamp(strength), slider = v => Math.round(clamp(v*amount,-100,100));
    const {blackLift, whiteCeiling, quantiles:q, contrastRatio, tint} = profile;
    // Master is DaVinci Intermediate in Scene Work. Leave HDR headroom above SDR white.
    const axis = x => isScene ? S.curves.encodeDouble(S.decode(x)) : x;
    const master = profile.curve.map(({x,y}) => ({x:axis(x), y:axis(mix(x,y,amount))}));
    if (isScene) master.push({x:1,y:1});
    const wheels = [E.wheel('global'), ...zones.map((zone,i) => {
      const t = tint[zone], wheel = E.wheel(i === 1 ? 'mids' : zone);
      const swatch = rgb(.65,t.a,t.b);
      const legacyHue = E.wheelPosition({...wheel,r:swatch[0],g:swatch[1],b:swatch[2]}).hue;
      return {...wheel, hue:isScene ? t.hue : legacyHue, blend:100,
        strength:slider(t.chroma * (isScene ? 100/(.08*[.38,.6,.88][i]) : 550))};
    })];
    const colorMixer = E.createColorMixer();
    for (const id of bands) {
      const band = profile.colorMixer[id];
      // Both mixers map their ±100 hue control to a ±60° rotation.
      Object.assign(colorMixer[id], {hue:slider(band.hueShift*100/60),
        saturation:slider((band.saturationScale-1)*100), luminance:slider(band.luminanceShift*200)});
    }
    return {contrast:slider((contrastRatio-1)*35), blacks:slider(blackLift*100),
      whites:slider((whiteCeiling-1)*100), shadows:slider((q.p15-.15)*65),
      highlights:slider((q.p85-.85)*65), saturation:slider(profile.saturation*100),
      vibrance:slider(profile.vibrance*100), curves:{master}, wheels, colorMixer,
      ...(isScene ? {processingModel:S.model, toneModel:S.tone.model, curveModel:S.curves.model,
        wheelModel:S.wheels.model, oklabModel:S.oklab.model} : {})};
  }
  function capture(source, width, height) {
    if (!width || !height) throw Error(t('style.analysis.dimensionsError', null, '프레임 크기를 읽을 수 없습니다.'));
    const canvas = document.createElement('canvas'), scale = Math.min(1, 512 / Math.max(width, height));
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const ctx = canvas.getContext('2d', {colorSpace:'srgb', willReadFrequently:true});
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
    return ctx.getImageData(0, 0, canvas.width, canvas.height);
  }

  function waitVideo(video, event, signal) {
    return new Promise((resolve, reject) => {
      const listeners = new AbortController(), options = {signal:listeners.signal};
      const timer = setTimeout(() => finish(Error(t('style.analysis.timeoutError', null, '영상을 읽는 시간이 초과됐습니다.'))), 15000);
      function finish(error) {
        clearTimeout(timer);
        listeners.abort();
        if (error) reject(error); else resolve();
      }
      video.addEventListener(event, () => finish(), options);
      video.addEventListener('error', () => finish(Error(t('style.analysis.videoError', null, '영상을 읽을 수 없습니다. 파일 형식과 코덱을 확인하세요.'))), options);
      signal?.addEventListener('abort', () => finish(signal.reason), options);
    });
  }

  async function readFrames(file, signal) {
    signal?.throwIfAborted();
    if (!file.type.startsWith('video/') && !/\.(mp4|webm|mov)$/i.test(file.name)) {
      const bitmap = await createImageBitmap(file);
      try {
        signal?.throwIfAborted();
        return [capture(bitmap, bitmap.width, bitmap.height)];
      } finally { bitmap.close(); }
    }
    const video = document.createElement('video'), url = URL.createObjectURL(file);
    video.muted = video.playsInline = true;
    video.preload = 'auto';
    try {
      const ready = waitVideo(video, 'loadeddata', signal);
      video.src = url;
      await ready;
      const snap = () => capture(video, video.videoWidth, video.videoHeight);
      const duration = video.duration;
      if (!Number.isFinite(duration) || duration < .25 || !video.seekable.length) return [snap()];
      const frames = [];
      for (const fraction of [.1,.3,.5,.7,.9]) {
        signal?.throwIfAborted();
        const seeked = waitVideo(video, 'seeked', signal);
        video.currentTime = duration * fraction;
        await seeked;
        frames.push(snap());
      }
      return frames;
    } finally {
      video.removeAttribute('src');
      video.load();
      URL.revokeObjectURL(url);
    }
  }
  return {analyzeFrames, readFrames, toneTransfer, generateCubeLUT, toWorkRecipe};
});
