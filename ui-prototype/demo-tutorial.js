/**
 * JS Photo Editor — Non-Blocking Demo Guided Tutorial Engine
 * Activates ONLY when window.editorMode === 'demo' and URL has ?tutorial=<basic|color|mask|lut|ai>.
 * Leaves normal Free Demo (/editor/?demo=1) and Desktop/Work mode 100% untouched.
 */

export const TUTORIAL_PHOTO_SLOTS = {
  basic: 'demo-058',
  color: 'demo-012',
  mask: 'demo-041',
  lutPrimary: 'demo-031',
  lutSecondary: 'demo-032',
  aiNr: 'demo-067', // DSC08634.ARW (야간 벚꽃, ISO 3200)
  aiPatch: 'demo-042',
  aiMask: 'demo-041',
};

export const TUTORIAL_TRACK_IDS = Object.freeze(['basic', 'color', 'mask', 'lut', 'ai']);

function t(key, params, fallback) {
  if (globalThis.JSPEi18n?.t) return globalThis.JSPEi18n.t(key, params, fallback);
  const base = typeof fallback === 'string' ? fallback : (fallback?.other ?? key);
  return String(base).replace(/\{([\w]+)\}/g, (m, k) => (params && Object.hasOwn(params, k) ? params[k] ?? m : m));
}

function makeSceneCard(ctx, id, name, patch) {
  const settings = { ...ctx.ColorEngine.createSettings(), processingModel: ctx.SceneWork.model };
  if (patch) patch(settings, ctx);
  if (ctx.SceneColor.tone.validate(settings)) settings.toneModel = ctx.SceneColor.tone.model;
  if (ctx.SceneColor.balance.validate(settings)) settings.balanceModel = ctx.SceneColor.balance.model;
  if (ctx.SceneColor.curves.validate(settings)) settings.curveModel = ctx.SceneColor.curves.model;
  if (ctx.SceneColor.oklab.validate(settings)) settings.oklabModel = ctx.SceneColor.oklab.model;
  if (ctx.SceneColor.wheels.validate(settings, { requireModel: false }) || settings.wheels?.some(ctx.SceneColor.wheels.isRGB)) {
    settings.wheelModel = ctx.SceneColor.wheels.requiredModel(settings.wheels, settings.wheelModel);
  }
  return ctx.WorkProperties.created({ id, name, settings, icons: [] });
}

function buildSeededWork(ctx, cardsOldestFirst, activeIndexFromOldest = cardsOldestFirst.length - 1) {
  const base = ctx.SceneWork.create();
  const built = cardsOldestFirst.map((card, i) => makeSceneCard(ctx, i + 1, card.name, card.patch));
  const activeStep = built[Math.max(0, Math.min(built.length - 1, activeIndexFromOldest))];
  return {
    ...base,
    steps: built.slice().reverse(),
    activeId: activeStep.id,
    nextId: built.length + 1,
  };
}

function isToneCurveChanged(curves, channels = ['master', 'r', 'g', 'b']) {
  if (!curves) return false;
  for (const ch of channels) {
    const pts = curves[ch];
    if (!Array.isArray(pts) || !pts.length) continue;
    if (pts.length !== 2) return true;
    if (pts.some(p => Math.abs((p.y ?? 0) - (p.x ?? 0)) > 0.008)) return true;
  }
  return false;
}

function isAdvancedCurveChanged(curves, channels = ['ls', 'hh', 'hs', 'hl', 'ss', 'sl']) {
  if (!curves) return false;
  for (const ch of channels) {
    const pts = curves[ch];
    if (!Array.isArray(pts) || !pts.length) continue;
    if (pts.length !== 2) return true;
    if (pts.some(p => Math.abs((p.y ?? 0.5) - 0.5) > 0.008)) return true;
  }
  return false;
}

function isWheelChanged(wheels) {
  if (!Array.isArray(wheels)) return false;
  return wheels.some(w => (
    Math.abs(w.strength || 0) > 0.001 ||
    Math.abs(w.brightness || 0) > 0.001 ||
    Math.abs(w.r || 0) > 0.001 ||
    Math.abs(w.g || 0) > 0.001 ||
    Math.abs(w.b || 0) > 0.001 ||
    (Array.isArray(w.rgbOffset) && w.rgbOffset.some(v => Math.abs(v || 0) > 0.001))
  ));
}

function isColorMixerChanged(mixer) {
  if (!mixer || typeof mixer !== 'object') return false;
  return Object.values(mixer).some(band => (
    band && (
      Math.abs(band.hue || 0) > 0.01 ||
      Math.abs(band.saturation || 0) > 0.01 ||
      Math.abs(band.luminance || 0) > 0.01
    )
  ));
}

function hasAnyStepAdjustment(work, predicate) {
  if (!work?.steps) return false;
  return work.steps.some(step => step.enabled !== false && predicate(step.settings, step));
}

function maskSteps(work) {
  if (!work?.steps) return [];
  return work.steps.filter(step => step.enabled !== false && (step.settings?.masks?.length > 0 || step.settings?.maskScope));
}

function hasMaskToneChange(step) {
  const s = step?.settings;
  if (!s) return false;
  return (
    Math.abs(s.exposure || 0) > 0.01 ||
    Math.abs(s.brightness || 0) > 0.5 ||
    Math.abs(s.highlights || 0) > 0.5 ||
    Math.abs(s.shadows || 0) > 0.5 ||
    Math.abs(s.contrast || 0) > 0.5 ||
    Math.abs(s.whites || 0) > 0.5 ||
    Math.abs(s.blacks || 0) > 0.5 ||
    Math.abs(s.temperature || 0) > 0.5 ||
    Math.abs(s.saturation || 0) > 0.5
  );
}

function hasMaskBrighten(step) {
  const s = step?.settings;
  if (!s) return false;
  return (s.exposure || 0) > 0.02 || (s.brightness || 0) > 1 || (s.shadows || 0) > 1 || (s.highlights || 0) > 1 || (s.whites || 0) > 1;
}

function hasMaskDarken(step) {
  const s = step?.settings;
  if (!s) return false;
  return (s.exposure || 0) < -0.02 || (s.brightness || 0) < -1 || (s.shadows || 0) < -1 || (s.highlights || 0) < -1 || (s.blacks || 0) < -1;
}

export function getTutorialTrack(trackId) {
  switch (trackId) {
    case 'basic':
      return {
        id: 'basic',
        zeroIndexed: false,
        title: () => t('tutorial.basic.title', null, '기본 데모'),
        goal: () => t('tutorial.basic.goal', null, '작업 스택 카드 개념, 기본 밝기·화이트 밸런스 보정, 프리셋 저장을 익힙니다.'),
        initialPhotoId: null, // Step 1 asks the user to click demo-058 or load a photo
        resetPhotoId: TUTORIAL_PHOTO_SLOTS.basic,
        seed: null,
        steps: [
          {
            id: 'basic-load',
            title: () => t('tutorial.basic.step1.title', null, '사진 선택 또는 불러오기'),
            desc: () => t('tutorial.basic.step1.desc', null, '하단 필름스트립에서 예제 사진(demo-058)을 클릭하거나 라이브러리에서 사진을 불러오세요.'),
            target: () => `.sample[data-photo-key="${TUTORIAL_PHOTO_SLOTS.basic}"], .filmstrip`,
            focus(bridge) {
              const target = document.querySelector(`.sample[data-photo-key="${TUTORIAL_PHOTO_SLOTS.basic}"]`);
              target?.scrollIntoView({ block: 'nearest', inline: 'center' });
              target?.focus?.({ preventScroll: true });
            },
            check: ({ bridge }) => Boolean(bridge.getSelectedPhotoId()),
          },
          {
            id: 'basic-tone',
            title: () => t('tutorial.basic.step2.title', null, '노출과 기본 밝기 조정'),
            desc: () => t('tutorial.basic.step2.desc', null, '오른쪽 [기본] 탭에서 노출, 대비, 밝은 영역 또는 어두운 영역 슬라이더를 움직여 보세요.'),
            target: () => (document.querySelector('[data-setting="exposure"]') ? '[data-setting="exposure"]' : '#tool-tab-basic'),
            focus(bridge) {
              bridge.setActiveTool('basic');
              bridge.query('[data-setting="exposure"]')?.scrollIntoView({ block: 'nearest' });
            },
            check: ({ work }) => hasAnyStepAdjustment(work, s => (
              Math.abs(s.exposure || 0) > 0.01 ||
              Math.abs(s.brightness || 0) > 0.5 ||
              Math.abs(s.contrast || 0) > 0.5 ||
              Math.abs(s.highlights || 0) > 0.5 ||
              Math.abs(s.shadows || 0) > 0.5
            )),
          },
          {
            id: 'basic-wb',
            title: () => t('tutorial.basic.step3.title', null, '화이트 밸런스 조정'),
            desc: () => t('tutorial.basic.step3.desc', null, '[기본] 탭의 색 온도(Temperature) 또는 색조(Tint)를 조절해 사진의 분위기를 맞춰 보세요.'),
            target: () => (document.querySelector('[data-setting="temperature"]') ? '[data-setting="temperature"]' : '#tool-tab-basic'),
            focus(bridge) {
              bridge.setActiveTool('basic');
              bridge.query('[data-setting="temperature"]')?.scrollIntoView({ block: 'nearest' });
            },
            check: ({ work }) => hasAnyStepAdjustment(work, s => (
              Math.abs(s.temperature || 0) > 0.5 || Math.abs(s.tint || 0) > 0.5
            )),
          },
          {
            id: 'basic-crop',
            title: () => t('tutorial.basic.step4.title', null, '새 스택 카드 추가 후 자르기'),
            desc: () => t('tutorial.basic.step4.desc', null, '왼쪽 작업 스택의 [+ 작업 추가]로 새 카드를 만든 뒤, [자르기] 탭에서 구도나 회전을 적용하세요.'),
            target: ({ work }) => (!work || work.steps.length < 2 ? '.add-step' : '#tool-tab-crop'),
            focus(bridge, { work }) {
              if (!work || work.steps.length < 2) {
                bridge.query('.add-step')?.focus?.({ preventScroll: true });
              } else {
                bridge.setActiveTool('crop');
              }
            },
            check: ({ work }) => Boolean(work && work.steps.length >= 2 && hasAnyStepAdjustment(work, s => Boolean(s.crop))),
          },
          {
            id: 'basic-preset',
            title: () => t('tutorial.basic.step5.title', null, '프리셋으로 저장하기'),
            desc: () => t('tutorial.basic.step5.desc', null, '왼쪽 프리셋 패널의 [＋ 작업] 또는 [＋ 스택] 버튼을 눌러 지금까지의 보정을 프리셋으로 저장해 보세요.'),
            target: () => '.preset-save-stack, .preset-save',
            focus(bridge) {
              bridge.query('.preset-save-stack')?.scrollIntoView({ block: 'nearest' });
              bridge.query('.preset-save-stack')?.focus?.({ preventScroll: true });
            },
            check: ({ state, bridge }) => state.events.presetSaved > 0 || bridge.getPresetCount() > state.initialPresetCount,
          },
        ],
      };

    case 'color':
      return {
        id: 'color',
        zeroIndexed: false,
        title: () => t('tutorial.color.title', null, '컬러 그레이딩 데모'),
        goal: () => t('tutorial.color.goal', null, '기본 톤이 맞춰진 상태에서 톤 커브·컬러 휠·8색 도구·고급 커브(L→C)를 차례로 익힙니다.'),
        initialPhotoId: TUTORIAL_PHOTO_SLOTS.color,
        resetPhotoId: TUTORIAL_PHOTO_SLOTS.color,
        seed(bridge) {
          bridge.seedWork(TUTORIAL_PHOTO_SLOTS.color, ctx => buildSeededWork(ctx, [
            {
              name: t('tutorial.seed.colorBase', null, '기본 톤 보정'),
              patch(s) {
                s.exposure = 0.25;
                s.contrast = 12;
                s.highlights = -24;
                s.shadows = 22;
                s.whites = 6;
                s.blacks = -8;
              },
            },
            {
              name: t('tutorial.seed.colorGrade', null, '컬러 그레이딩'),
              patch: null,
            },
          ], 1));
        },
        steps: [
          {
            id: 'color-curve',
            title: () => t('tutorial.color.step1.title', null, '톤 커브로 전반적인 대비 잡기'),
            desc: () => t('tutorial.color.step1.desc', null, '오른쪽 [색상] 탭의 톤 커브 그래프에서 점을 찍어 부드러운 S-커브나 톤을 만들어 보세요.'),
            target: () => (document.querySelector('.standard-curves .editable-curve') ? '.standard-curves .editable-curve' : '#tool-tab-color'),
            focus(bridge) {
              bridge.setActiveTool('color');
              bridge.query('.standard-curves')?.scrollIntoView({ block: 'nearest' });
            },
            check: ({ work }) => hasAnyStepAdjustment(work, s => isToneCurveChanged(s.curves)),
          },
          {
            id: 'color-wheel',
            title: () => t('tutorial.color.step2.title', null, '컬러 휠로 암부·명부에 색감 넣기'),
            desc: () => t('tutorial.color.step2.desc', null, '컬러 휠에서 암부(Shadows)나 명부(Highlights)의 색상 핸들을 움직여 색 분위기를 입혀 보세요.'),
            target: () => (document.querySelector('.wheel-editor, .bottom-wheels') ? '.wheel-editor, .bottom-wheels' : '#tool-tab-color'),
            focus(bridge) {
              bridge.setActiveTool('color');
              bridge.query('.wheel-editor, .wheel-section')?.scrollIntoView({ block: 'nearest' });
            },
            check: ({ work }) => hasAnyStepAdjustment(work, s => isWheelChanged(s.wheels)),
          },
          {
            id: 'color-mixer',
            title: () => t('tutorial.color.step3.title', null, '8색 도구로 색상별 정밀 보정'),
            desc: () => t('tutorial.color.step3.desc', null, '[색상] 탭 상단의 Oklab 8색 도구에서 원하는 색 영역의 색상·채도·휘도를 조절해 보세요.'),
            target: () => (document.querySelector('.color-mixer') ? '.color-mixer' : '#tool-tab-color'),
            focus(bridge) {
              bridge.setActiveTool('color');
              bridge.query('.color-mixer')?.scrollIntoView({ block: 'nearest' });
            },
            check: ({ work }) => hasAnyStepAdjustment(work, s => isColorMixerChanged(s.colorMixer)),
          },
          {
            id: 'color-adv-curve',
            title: () => t('tutorial.color.step4.title', null, '고급 커브(L→C)로 저조도 채도 정리'),
            desc: () => t('tutorial.color.step4.desc', null, '하단 드로어 고급 커브에서 L→C(휘도→채도) 탭을 열고 왼쪽 암부 구간의 채도를 살짝 낮춰 보세요.'),
            target: () => (document.querySelector('[data-curve-channel="ls"]') ? '[data-curve-channel="ls"]' : '.bottom-drawer'),
            focus(bridge) {
              bridge.openBottomAdvancedCurve('ls');
              bridge.query('[data-curve-channel="ls"]')?.focus?.({ preventScroll: true });
            },
            check: ({ work }) => hasAnyStepAdjustment(work, s => isAdvancedCurveChanged(s.curves, ['ls']) || isAdvancedCurveChanged(s.curves)),
          },
        ],
      };

    case 'mask':
      return {
        id: 'mask',
        zeroIndexed: false,
        title: () => t('tutorial.mask.title', null, '마스킹 데모'),
        goal: () => t('tutorial.mask.goal', null, '마스크가 작업 스택 카드로 쌓이는 구조와 영역별 빛·비네팅 보정법을 익힙니다.'),
        initialPhotoId: TUTORIAL_PHOTO_SLOTS.mask,
        resetPhotoId: TUTORIAL_PHOTO_SLOTS.mask,
        seed(bridge) {
          bridge.seedWork(TUTORIAL_PHOTO_SLOTS.mask, ctx => buildSeededWork(ctx, [
            {
              name: t('tutorial.seed.maskBase', null, '기본 톤'),
              patch(s) {
                s.exposure = 0.2;
                s.contrast = 10;
                s.highlights = -18;
                s.shadows = 18;
              },
            },
          ], 0));
        },
        steps: [
          {
            id: 'mask-sky',
            title: () => t('tutorial.mask.step1.title', null, '1단계 마스크 · 하늘 톤 잡기'),
            desc: () => t('tutorial.mask.step1.desc', null, '[마스킹] 탭에서 하늘 또는 선형 그라데이션 마스크를 생성한 뒤, [기본] 탭에서 노출·하이라이트를 조절하세요.'),
            target: () => (document.querySelector('.right-mask-workspace') ? '.right-mask-workspace' : '#tool-tab-mask'),
            focus(bridge) {
              bridge.setActiveTool('mask');
            },
            check: ({ work }) => {
              const masks = maskSteps(work);
              return masks.length >= 1 && masks.some(hasMaskToneChange);
            },
          },
          {
            id: 'mask-subject',
            title: () => t('tutorial.mask.step2.title', null, '2단계 마스크 · 피사체에 빛 추가'),
            desc: () => t('tutorial.mask.step2.desc', null, '새 마스크(방사형 또는 피사체)를 하나 더 만들고, 노출이나 어두운 영역을 높여 피사체를 밝혀 보세요.'),
            target: () => (document.querySelector('.right-mask-workspace') ? '.right-mask-workspace' : '#tool-tab-mask'),
            focus(bridge) {
              bridge.setActiveTool('mask');
            },
            check: ({ work }) => {
              const masks = maskSteps(work);
              return masks.length >= 2 && masks.some(hasMaskBrighten);
            },
          },
          {
            id: 'mask-vignette',
            title: () => t('tutorial.mask.step3.title', null, '3단계 마스크 · 전반적인 비네팅 주기'),
            desc: () => t('tutorial.mask.step3.desc', null, '세 번째 마스크(방사형 + 반전 추천)를 추가하고 노출을 낮춰 주변부 시선 집중 비네팅을 완성하세요.'),
            target: () => (document.querySelector('.right-mask-workspace') ? '.right-mask-workspace' : '#tool-tab-mask'),
            focus(bridge) {
              bridge.setActiveTool('mask');
            },
            check: ({ work }) => {
              const masks = maskSteps(work);
              return masks.length >= 3 && masks.some(hasMaskDarken);
            },
          },
        ],
      };

    case 'lut':
      return {
        id: 'lut',
        zeroIndexed: false,
        title: () => t('tutorial.lut.title', null, '프리셋 · LUT 데모'),
        goal: () => t('tutorial.lut.goal', null, '다중 스택을 선별해 프리셋을 만들고, 레퍼런스 스타일 추출과 .cube LUT 변환·적용까지 체험합니다.'),
        initialPhotoId: TUTORIAL_PHOTO_SLOTS.lutPrimary,
        resetPhotoId: TUTORIAL_PHOTO_SLOTS.lutPrimary,
        seed(bridge) {
          bridge.seedWork(TUTORIAL_PHOTO_SLOTS.lutPrimary, ctx => buildSeededWork(ctx, [
            {
              name: t('tutorial.seed.lutTone', null, '기본 톤'),
              patch(s) {
                s.exposure = 0.2;
                s.contrast = 14;
                s.highlights = -22;
                s.shadows = 20;
              },
            },
            {
              name: t('tutorial.seed.lutBalance', null, '컬러 그레이딩'),
              patch(s) {
                s.temperature = 12;
                s.tint = 4;
              },
            },
            {
              name: t('tutorial.seed.lutColor', null, '색감 보정'),
              patch(s) {
                s.vibrance = 16;
                s.saturation = 6;
                s.colorMixer.blue = { ...s.colorMixer.blue, hue: -6, saturation: 10, luminance: -4 };
              },
            },
          ], 2));
        },
        steps: [
          {
            id: 'lut-save-stack',
            title: () => t('tutorial.lut.step1.title', null, '원하는 스택만 골라 프리셋 만들기'),
            desc: () => t('tutorial.lut.step1.desc', null, '프리셋 패널의 [＋ 스택]을 눌러 채워진 3개 카드 중 원하는 카드만 체크해 새 프리셋으로 저장하세요.'),
            target: () => '.preset-save-stack',
            focus(bridge) {
              bridge.query('.preset-save-stack')?.scrollIntoView({ block: 'nearest' });
              bridge.query('.preset-save-stack')?.focus?.({ preventScroll: true });
            },
            check: ({ state, bridge }) => state.events.presetSaved > 0 || bridge.getPresetCount() > state.initialPresetCount,
          },
          {
            id: 'lut-style-transfer',
            title: () => t('tutorial.lut.step2.title', null, '다른 사진에서 레퍼런스 스타일 추출'),
            desc: () => t('tutorial.lut.step2.desc', null, '필름스트립에서 다른 사진(demo-032)을 선택한 뒤 [스타일 추출 · LUT]에서 데모 레퍼런스를 골라 스타일을 적용하세요.'),
            target: ({ bridge }) => (
              bridge.getSelectedPhotoId() === TUTORIAL_PHOTO_SLOTS.lutPrimary
                ? `.sample[data-photo-key="${TUTORIAL_PHOTO_SLOTS.lutSecondary}"]`
                : '.style-import'
            ),
            focus(bridge) {
              if (bridge.getSelectedPhotoId() === TUTORIAL_PHOTO_SLOTS.lutPrimary) {
                void bridge.selectPhoto(TUTORIAL_PHOTO_SLOTS.lutSecondary);
              }
              bridge.query('.style-import')?.focus?.({ preventScroll: true });
            },
            check: ({ state }) => state.events.styleApplied > 0,
          },
          {
            id: 'lut-preset-to-cube',
            title: () => t('tutorial.lut.step3.title', null, '프리셋을 .cube LUT로 만들기'),
            desc: () => t('tutorial.lut.step3.desc', null, '저장한 프리셋을 클릭(또는 우클릭)해 [LUT(.cube)로 만들기]로 표준 33³ .cube 파일을 생성해 보세요.'),
            target: () => '.preset-list .preset-row:last-child .preset-apply, .preset-panel',
            focus(bridge) {
              const row = bridge.query('.preset-list .preset-row:last-child .preset-apply');
              row?.scrollIntoView({ block: 'nearest' });
              row?.focus?.({ preventScroll: true });
            },
            check: ({ state }) => state.events.presetLutExported > 0,
          },
          {
            id: 'lut-apply-sample',
            title: () => t('tutorial.lut.step4.title', null, '다른 LUT를 골라 사진에 적용하기'),
            desc: () => t('tutorial.lut.step4.desc', null, '[샘플 LUT] 버튼에서 내장 .cube LUT 3종 중 하나를 고르거나 [LUT 열기]로 사진에 LUT를 적용해 보세요.'),
            target: () => '.lut-sample-picker',
            focus(bridge) {
              bridge.query('.lut-sample-picker')?.scrollIntoView({ block: 'nearest' });
              bridge.query('.lut-sample-picker')?.focus?.({ preventScroll: true });
            },
            check: ({ state, work }) => state.events.lutApplied > 0 || hasAnyStepAdjustment(work, s => Boolean(s.lut)),
          },
        ],
      };

    case 'ai':
      return {
        id: 'ai',
        zeroIndexed: true,
        title: () => t('tutorial.ai.title', null, 'AI 기능 데모'),
        goal: () => t('tutorial.ai.goal', null, 'AI 환경 점검부터 저조도 AINR·AI 복구 패치·AI 마스크 핵심 흐름을 체험합니다.'),
        initialPhotoId: TUTORIAL_PHOTO_SLOTS.aiNr,
        resetPhotoId: TUTORIAL_PHOTO_SLOTS.aiNr,
        seed: null,
        steps: [
          {
            id: 'ai-setup',
            title: () => t('tutorial.ai.step0.title', null, '시작하기 전 환경 설정 확인'),
            desc: () => t('tutorial.ai.step0.desc', null, '오른쪽 [AI] 탭에서 [성능 · AI · 캐시 설정 열기]를 눌러 GPU/WebGPU 백엔드와 AI 트랙 상태를 먼저 확인하세요.'),
            target: () => (document.querySelector('#right-content[aria-labelledby="tool-tab-ai"] .tool-action') ? '#right-content[aria-labelledby="tool-tab-ai"] .tool-action' : '#tool-tab-ai'),
            focus(bridge) {
              bridge.setActiveTool('ai');
            },
            check: ({ state, bridge }) => state.events.perfSettingsOpened > 0 || bridge.isSettingsOpen('performance'),
          },
          {
            id: 'ai-nr',
            title: () => t('tutorial.ai.step1.title', null, '저조도 사진 AINR 노이즈 감소'),
            desc: () => t('tutorial.ai.step1.desc', null, '고감도 야간 벚꽃 예제 사진(demo-067 · DSC08634.ARW · ISO 3200)의 [AI] 탭에서 RAW 노이즈 감소(AINR)를 실행하거나 미리보기를 확인해 보세요.'),
            note: () => t('tutorial.ai.step1.note', null, '참고: AINR은 일반 보정 스택 앞단의 원본 RAW 센서 데이터에 직접 적용됩니다.'),
            target: () => (document.querySelector('.local-nr [data-nr-apply]') ? '.local-nr [data-nr-apply]' : '#tool-tab-ai'),
            focus(bridge) {
              if (bridge.getSelectedPhotoId() !== TUTORIAL_PHOTO_SLOTS.aiNr) {
                void bridge.selectPhoto(TUTORIAL_PHOTO_SLOTS.aiNr);
              }
              bridge.setActiveTool('ai');
            },
            check: ({ state, work, bridge }) => state.events.ainrTriggered > 0 || bridge.hasRawDelta(work) || Boolean(document.querySelector('.nr-compare-overlay, #ainr-modal[open]')),
          },
          {
            id: 'ai-patch',
            title: () => t('tutorial.ai.step2.title', null, 'AI 패치 도구로 잡티 제거'),
            desc: () => t('tutorial.ai.step2.desc', null, '사진(demo-042 추천)을 선택한 뒤 [AI] 탭의 [AI 복구 (힐링 스팟)]을 열어 영역을 지정하고 패치를 적용해 보세요.'),
            target: () => (document.querySelector('[data-ai-panel="heal"]') ? '[data-ai-panel="heal"]' : '#tool-tab-ai'),
            focus(bridge) {
              if (bridge.getSelectedPhotoId() !== TUTORIAL_PHOTO_SLOTS.aiPatch) {
                void bridge.selectPhoto(TUTORIAL_PHOTO_SLOTS.aiPatch);
              }
              bridge.setActiveTool('ai');
            },
            check: ({ state }) => state.events.aiHealTriggered > 0 || Boolean(document.querySelector('dialog.ai-heal-dialog[open]')),
          },
          {
            id: 'ai-mask',
            title: () => t('tutorial.ai.step3.title', null, 'AI 마스크로 영역 보정'),
            desc: () => t('tutorial.ai.step3.desc', null, '사진(demo-041 추천)에서 [AI] 탭의 [AI 마스크]로 피사체·인물·깊이 마스크를 생성해 영역 보정을 체험하세요.'),
            target: () => (document.querySelector('[data-ai-panel="mask"]') ? '[data-ai-panel="mask"]' : '#tool-tab-ai'),
            focus(bridge) {
              if (bridge.getSelectedPhotoId() !== TUTORIAL_PHOTO_SLOTS.aiMask) {
                void bridge.selectPhoto(TUTORIAL_PHOTO_SLOTS.aiMask);
              }
              bridge.setActiveTool('ai');
            },
            check: ({ state, work }) => (
              state.events.aiMaskTriggered > 0 ||
              Boolean(document.querySelector('dialog.ai-mask-dialog[open]')) ||
              maskSteps(work).some(step => step.settings?.masks?.some(m => m.kind === 'ai-mask'))
            ),
          },
        ],
      };

    default:
      return null;
  }
}

export function createTutorialController(track, bridge) {
  const state = {
    trackId: track.id,
    stepIndex: 0,
    completed: new Set(),
    collapsed: false,
    closed: false,
    userDragged: false,
    initialPresetCount: bridge.getPresetCount(),
    events: {
      presetSaved: 0,
      styleApplied: 0,
      presetLutExported: 0,
      lutApplied: 0,
      perfSettingsOpened: 0,
      ainrTriggered: 0,
      aiHealTriggered: 0,
      aiMaskTriggered: 0,
    },
  };

  let highlightedEl = null;
  let pollTimer = null;
  let autoAdvanceTimer = null;
  let resizeObserver = null;

  const root = document.createElement('aside');
  root.id = 'jspe-tutorial-coachmark';
  root.className = 'tutorial-coachmark';
  root.dataset.tutorialTrack = track.id;
  root.dataset.collapsed = 'false';
  root.setAttribute('role', 'region');

  const header = document.createElement('header');
  header.className = 'tutorial-coachmark-header';
  const badge = document.createElement('span');
  badge.className = 'tutorial-coachmark-badge';
  const titleEl = document.createElement('h2');
  titleEl.className = 'tutorial-coachmark-title';
  const collapseBtn = document.createElement('button');
  collapseBtn.type = 'button';
  collapseBtn.className = 'tutorial-coachmark-icon-btn tutorial-btn-collapse';
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'tutorial-coachmark-icon-btn tutorial-btn-close';
  closeBtn.textContent = '×';
  header.append(badge, titleEl, collapseBtn, closeBtn);

  const body = document.createElement('div');
  body.className = 'tutorial-coachmark-body';
  const goalEl = document.createElement('p');
  goalEl.className = 'tutorial-coachmark-goal';
  const stepper = document.createElement('div');
  stepper.className = 'tutorial-coachmark-steps';
  stepper.setAttribute('role', 'tablist');

  const stepCard = document.createElement('div');
  stepCard.className = 'tutorial-step-card';
  const stepHead = document.createElement('div');
  stepHead.className = 'tutorial-step-head';
  const stepCheck = document.createElement('span');
  stepCheck.className = 'tutorial-step-check';
  stepCheck.setAttribute('aria-hidden', 'true');
  stepCheck.textContent = '✓';
  const stepHeading = document.createElement('h3');
  stepHeading.className = 'tutorial-step-heading';
  stepHead.append(stepCheck, stepHeading);
  const stepDesc = document.createElement('p');
  stepDesc.className = 'tutorial-step-desc';
  const stepNote = document.createElement('p');
  stepNote.className = 'tutorial-step-note';
  stepNote.hidden = true;
  const stepStatus = document.createElement('p');
  stepStatus.className = 'tutorial-step-status';
  stepStatus.setAttribute('role', 'status');
  stepStatus.hidden = true;
  stepCard.append(stepHead, stepDesc, stepNote, stepStatus);

  const primaryActions = document.createElement('div');
  primaryActions.className = 'tutorial-coachmark-actions';
  const prevBtn = document.createElement('button');
  prevBtn.type = 'button';
  prevBtn.className = 'tutorial-btn-prev';
  const focusBtn = document.createElement('button');
  focusBtn.type = 'button';
  focusBtn.className = 'tutorial-btn-focus';
  const nextBtn = document.createElement('button');
  nextBtn.type = 'button';
  nextBtn.className = 'tutorial-btn-next tutorial-btn-primary';
  primaryActions.append(prevBtn, focusBtn, nextBtn);

  const secondaryActions = document.createElement('div');
  secondaryActions.className = 'tutorial-coachmark-secondary';
  const resetBtn = document.createElement('button');
  resetBtn.type = 'button';
  resetBtn.className = 'tutorial-btn-reset';
  const freeDemoBtn = document.createElement('button');
  freeDemoBtn.type = 'button';
  freeDemoBtn.className = 'tutorial-btn-free';
  secondaryActions.append(resetBtn, freeDemoBtn);

  body.append(goalEl, stepper, stepCard, primaryActions, secondaryActions);
  root.append(header, body);

  function clearHighlight() {
    if (highlightedEl) {
      highlightedEl.removeAttribute('data-tutorial-highlight');
      highlightedEl = null;
    }
  }

  function applyHighlight() {
    if (state.closed || state.collapsed) { clearHighlight(); return; }
    const step = track.steps[state.stepIndex];
    const work = bridge.getWork();
    const selector = typeof step?.target === 'function' ? step.target({ bridge, work, state }) : step?.target;
    const nextTarget = selector ? (bridge.query(selector) || document.querySelector(selector)) : null;
    if (nextTarget === highlightedEl) return;
    clearHighlight();
    if (nextTarget && nextTarget.isConnected) {
      nextTarget.setAttribute('data-tutorial-highlight', 'true');
      highlightedEl = nextTarget;
    }
  }

  function positionCoachmark() {
    if (state.userDragged || state.closed || !root.isConnected) return;
    const liveView = document.querySelector('.live-view');
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    if (!liveView) {
      root.style.right = '16px';
      root.style.bottom = '112px';
      root.style.left = 'auto';
      root.style.top = 'auto';
      return;
    }
    const rect = liveView.getBoundingClientRect();
    const right = Math.max(12, Math.round(vw - rect.right + 12));
    const bottom = Math.max(12, Math.round(vh - rect.bottom + 42));
    root.style.left = 'auto';
    root.style.top = 'auto';
    root.style.right = `${Math.min(right, Math.max(12, vw - 260))}px`;
    root.style.bottom = `${Math.min(bottom, Math.max(12, vh - 120))}px`;
  }

  function formatProgress(index) {
    if (track.zeroIndexed) {
      return `${index} / ${track.steps.length - 1}`;
    }
    return `${index + 1} / ${track.steps.length}`;
  }

  function render() {
    if (state.closed) return;
    const step = track.steps[state.stepIndex];
    const isDone = state.completed.has(step.id);
    const allDone = state.completed.size >= track.steps.length;

    root.dataset.collapsed = String(state.collapsed);
    root.dataset.stepIndex = String(state.stepIndex);
    root.dataset.stepId = step.id;
    root.setAttribute('aria-label', t('tutorial.ui.regionAria', { title: track.title() }, '{title} 가이드 튜토리얼'));

    badge.textContent = formatProgress(state.stepIndex);
    titleEl.textContent = track.title();
    collapseBtn.textContent = state.collapsed ? '▸' : '▾';
    collapseBtn.title = state.collapsed
      ? t('tutorial.ui.expand', null, '가이드 펼치기')
      : t('tutorial.ui.collapse', null, '가이드 접기');
    collapseBtn.setAttribute('aria-label', collapseBtn.title);
    collapseBtn.setAttribute('aria-expanded', String(!state.collapsed));

    closeBtn.title = t('tutorial.ui.close', null, '가이드 닫기');
    closeBtn.setAttribute('aria-label', closeBtn.title);

    goalEl.textContent = track.goal();

    stepper.replaceChildren(...track.steps.map((item, idx) => {
      const dot = document.createElement('button');
      dot.type = 'button';
      dot.className = 'tutorial-step-dot';
      dot.dataset.current = String(idx === state.stepIndex);
      dot.dataset.done = String(state.completed.has(item.id));
      dot.title = item.title();
      dot.setAttribute('aria-label', t('tutorial.ui.stepDotAria', { label: formatProgress(idx), title: item.title() }, '{label} · {title}'));
      dot.onclick = () => {
        clearTimeout(autoAdvanceTimer);
        state.stepIndex = idx;
        render();
      };
      return dot;
    }));

    stepCard.dataset.done = String(isDone);
    stepHeading.textContent = step.title();
    stepDesc.textContent = step.desc();

    const noteText = step.note?.();
    if (noteText) {
      stepNote.hidden = false;
      stepNote.textContent = noteText;
    } else {
      stepNote.hidden = true;
      stepNote.textContent = '';
    }

    if (allDone) {
      stepStatus.hidden = false;
      stepStatus.textContent = t('tutorial.ui.trackComplete', null, '모든 단계를 완료했습니다! 자유롭게 편집을 이어가세요.');
    } else if (isDone) {
      stepStatus.hidden = false;
      stepStatus.textContent = t('tutorial.ui.stepComplete', null, '단계 완료 감지됨');
    } else {
      stepStatus.hidden = true;
      stepStatus.textContent = '';
    }

    prevBtn.textContent = t('tutorial.ui.prev', null, '이전');
    prevBtn.disabled = state.stepIndex === 0;
    focusBtn.textContent = t('tutorial.ui.focusTarget', null, '대상 보기');
    nextBtn.textContent = state.stepIndex >= track.steps.length - 1
      ? t('tutorial.ui.finish', null, '완료')
      : t('tutorial.ui.next', null, '다음');
    resetBtn.textContent = t('tutorial.ui.reset', null, '초기 세팅 복원');
    freeDemoBtn.textContent = t('tutorial.ui.freeDemo', null, '자유 데모로');

    applyHighlight();
    positionCoachmark();
  }

  function evaluateProgress() {
    if (state.closed) return;
    const work = bridge.getWork();
    let changed = false;
    const currentStep = track.steps[state.stepIndex];
    for (const step of track.steps) {
      if (!state.completed.has(step.id)) {
        let passed = false;
        try {
          passed = Boolean(step.check({ bridge, work, state }));
        } catch {
          passed = false;
        }
        if (passed) {
          state.completed.add(step.id);
          changed = true;
          if (step === currentStep && state.stepIndex < track.steps.length - 1) {
            clearTimeout(autoAdvanceTimer);
            const expectedIndex = state.stepIndex;
            autoAdvanceTimer = setTimeout(() => {
              if (!state.closed && state.stepIndex === expectedIndex) {
                state.stepIndex++;
                render();
              }
            }, 450);
          }
        }
      }
    }
    if (changed) render();
    else applyHighlight();
  }

  async function applyInitialSetup() {
    clearTimeout(autoAdvanceTimer);
    state.stepIndex = 0;
    state.completed.clear();
    state.initialPresetCount = bridge.getPresetCount();
    for (const key of Object.keys(state.events)) state.events[key] = 0;

    if (track.initialPhotoId) {
      await bridge.ensureDemoPhotoLoaded(track.initialPhotoId);
      if (track.seed) track.seed(bridge);
      await bridge.selectPhoto(track.initialPhotoId);
    } else if (track.resetPhotoId) {
      await bridge.ensureDemoPhotoLoaded(track.resetPhotoId);
    }
    render();
    evaluateProgress();
  }

  async function resetTrack() {
    clearTimeout(autoAdvanceTimer);
    state.stepIndex = 0;
    state.completed.clear();
    state.initialPresetCount = bridge.getPresetCount();
    for (const key of Object.keys(state.events)) state.events[key] = 0;

    if (track.seed) {
      await bridge.ensureDemoPhotoLoaded(track.initialPhotoId);
      track.seed(bridge);
      await bridge.selectPhoto(track.initialPhotoId);
    } else if (track.resetPhotoId) {
      bridge.resetWork(track.resetPhotoId);
      if (track.initialPhotoId) {
        await bridge.selectPhoto(track.initialPhotoId);
      }
    }
    render();
    evaluateProgress();
  }

  function exitToFreeDemo() {
    destroy();
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete('tutorial');
      window.history.replaceState(null, '', url.toString());
    } catch { /* Non-fatal if history API restricted. */ }
  }

  const eventBindings = [
    ['jspe:preset-saved', () => { state.events.presetSaved++; evaluateProgress(); }],
    ['jspe:style-transfer-applied', () => { state.events.styleApplied++; evaluateProgress(); }],
    ['jspe:preset-lut-exported', () => { state.events.presetLutExported++; evaluateProgress(); }],
    ['jspe:lut-applied', () => { state.events.lutApplied++; evaluateProgress(); }],
    ['jspe:settings-performance-opened', () => { state.events.perfSettingsOpened++; evaluateProgress(); }],
    ['jspe:ainr-triggered', () => { state.events.ainrTriggered++; evaluateProgress(); }],
    ['jspe:ai-heal-triggered', () => { state.events.aiHealTriggered++; evaluateProgress(); }],
    ['jspe:ai-mask-triggered', () => { state.events.aiMaskTriggered++; evaluateProgress(); }],
  ];

  let unsubscribeLocale = null;

  function destroy() {
    state.closed = true;
    clearHighlight();
    clearTimeout(autoAdvanceTimer);
    if (pollTimer !== null) { clearInterval(pollTimer); pollTimer = null; }
    resizeObserver?.disconnect();
    resizeObserver = null;
    if (typeof unsubscribeLocale === 'function') { unsubscribeLocale(); unsubscribeLocale = null; }
    for (const [name, fn] of eventBindings) window.removeEventListener(name, fn);
    window.removeEventListener('resize', positionCoachmark);
    root.remove();
    if (window.jspeDemoTutorial === api) delete window.jspeDemoTutorial;
  }

  collapseBtn.onclick = () => {
    state.collapsed = !state.collapsed;
    render();
  };
  closeBtn.onclick = () => destroy();
  prevBtn.onclick = () => {
    clearTimeout(autoAdvanceTimer);
    if (state.stepIndex > 0) { state.stepIndex--; render(); }
  };
  nextBtn.onclick = () => {
    clearTimeout(autoAdvanceTimer);
    if (state.stepIndex < track.steps.length - 1) {
      state.stepIndex++;
      render();
    } else {
      destroy();
    }
  };
  focusBtn.onclick = () => {
    const step = track.steps[state.stepIndex];
    step.focus?.(bridge, { work: bridge.getWork(), state });
    setTimeout(() => { applyHighlight(); positionCoachmark(); }, 50);
  };
  resetBtn.onclick = () => { void resetTrack(); };
  freeDemoBtn.onclick = () => exitToFreeDemo();

  // Lightweight drag support on header so users can slide the card out of the way.
  header.addEventListener('pointerdown', event => {
    if (event.button !== 0 || event.target.closest('button')) return;
    event.preventDefault();
    const startRect = root.getBoundingClientRect();
    const offsetX = event.clientX - startRect.left;
    const offsetY = event.clientY - startRect.top;
    header.setPointerCapture(event.pointerId);
    header.style.cursor = 'grabbing';
    const onMove = moveEvent => {
      state.userDragged = true;
      const maxLeft = Math.max(8, window.innerWidth - root.offsetWidth - 8);
      const maxTop = Math.max(8, window.innerHeight - root.offsetHeight - 8);
      root.style.left = `${Math.max(8, Math.min(maxLeft, moveEvent.clientX - offsetX))}px`;
      root.style.top = `${Math.max(8, Math.min(maxTop, moveEvent.clientY - offsetY))}px`;
      root.style.right = 'auto';
      root.style.bottom = 'auto';
    };
    const onEnd = () => {
      header.style.cursor = '';
      header.removeEventListener('pointermove', onMove);
      header.removeEventListener('pointerup', onEnd);
      header.removeEventListener('pointercancel', onEnd);
    };
    header.addEventListener('pointermove', onMove);
    header.addEventListener('pointerup', onEnd);
    header.addEventListener('pointercancel', onEnd);
  });

  for (const [name, fn] of eventBindings) window.addEventListener(name, fn);
  window.addEventListener('resize', positionCoachmark);
  unsubscribeLocale = globalThis.JSPEi18n?.onChange?.(() => render()) || null;

  document.body.append(root);
  const liveView = document.querySelector('.live-view');
  if (liveView && typeof ResizeObserver === 'function') {
    resizeObserver = new ResizeObserver(() => positionCoachmark());
    resizeObserver.observe(liveView);
  }
  pollTimer = setInterval(evaluateProgress, 250);

  const api = {
    trackId: track.id,
    element: root,
    getState: () => ({
      trackId: state.trackId,
      stepIndex: state.stepIndex,
      completed: [...state.completed],
      collapsed: state.collapsed,
      closed: state.closed,
    }),
    setStep(index) {
      clearTimeout(autoAdvanceTimer);
      state.stepIndex = Math.max(0, Math.min(track.steps.length - 1, index));
      render();
    },
    evaluate: evaluateProgress,
    reset: resetTrack,
    exitToFreeDemo,
    destroy,
  };

  void applyInitialSetup();
  return api;
}

async function bootDemoTutorial() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  if (window.editorMode !== 'demo') return;
  const params = new URLSearchParams(window.location.search);
  const tutorialId = params.get('tutorial');
  if (!tutorialId || !TUTORIAL_TRACK_IDS.includes(tutorialId)) return;

  // Wait for window.jspeTutorialBridge to mount (inline script in index.html executes after module parse or before).
  let bridge = window.jspeTutorialBridge;
  for (let i = 0; i < 100 && !bridge; i++) {
    await new Promise(resolve => setTimeout(resolve, 25));
    bridge = window.jspeTutorialBridge;
  }
  if (!bridge) return;
  await bridge.ready();

  const track = getTutorialTrack(tutorialId);
  if (!track) return;
  window.jspeDemoTutorial = createTutorialController(track, bridge);
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => { void bootDemoTutorial(); }, { once: true });
  } else {
    void bootDemoTutorial();
  }
}
