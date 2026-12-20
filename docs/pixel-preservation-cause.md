# 픽셀 보존 기준과 축소 경로 원인 분석

2026-10-19 기준의 고정 소스 분석이다. 제품을 수정하거나 전체 성능 벤치마크를 실행하지 않았다.

## 결론

- native 최대차이 2.147338867은 기존 baseline에도 존재한다. 색 관리 이전 PNG 정수값을 색 변환·float16 저장 뒤의 작업 샘플과 직접 비교한 기준 차이를 새 HQ 회귀로 해석하면 안 된다. 작은 독립 재현에서도 같은 최대차이가 나왔다.
- 첫 HQ의 coarse 평균 약138은 기준 차이만으로 설명되지 않는 실제 처리 의미 변화다. 작업용 encoded-sRGB로 변환한 뒤 평균하던 경로를, 광색역 backing에서 먼저 필터링하고 sRGB로 읽는 경로로 바꾸면서 발생했다. 출력 Canvas만 sRGB로 바꿔도 해결되지 않는다. 아래 작은 실험이 이 순서 의존성을 구별한다.
- local working surface에서 전체 mip와 다른 타일값이 나온 문제는 실제 불일치다. 최신 코드는 전역 working-sRGB mip를 한 번 만들고 타일을 같은 mip에서 직접 읽으므로 독립적인 부분 축소의 경계·위상 차이를 피한다. 다만 과거 중간 구현 소스가 snapshot에 없으므로 내부 resampler phase/경계 support/브라우저 mip 최적화 중 단일 원인을 확정할 수 없다.
- 최신 고정 자료의 검증은 5개가 아니라 **2개 합성 PNG 입력에서 14개 GREEN, RED0, 미검사0**이다. 이 분모는 해당 검사 목록에 한정한다. 임의 ICC·투명도·실JPEG·모든 zoom·표시 byte·물리 HDR 보존을 검증했다는 뜻이 아니다.

분석은 아래 고정 입력 시점의 코드와 결과를 대상으로 한다. 현재 통합 제품의 성능·품질 결과는 [JPEG 미리보기 검증](../ui-prototype/evidence/viewport-perf-20261019/README.md)을 따른다.

## 1. 입력과 증거 분모

고정 입력: [보존한 입력 명세](evidence/pixel-preservation-20261019/manifest.json).
선언 파일10개를 읽고 SHA256을 재계산했다. manifest 일치10, 불일치0, 미검사0. baseline/current 소스2개, 검사코드1개, README1개, 결과JSON6개다. 아래 결과는 새로 전체 검사한 값이 아니라 이 고정 JSON을 확인한 값이다.

| 결과 파일(results/ 아래) | 선언 검사 수 | GREEN | RED | 미검사 | 의미 |
| --- | ---: | ---: | ---: | ---: | --- |
| source-quality-baseline-naive.json | 5 | 4 | 1 | 0 | 원본 정수값 직접 비교가 기존 경로에서도 실패 |
| source-quality.json | 5 | 3 | 2 | 0 | 첫 HQ: native naive 차이 및 coarse 평균 실패 |
| source-quality-output-srgb-failure.json | 5 | 3 | 2 | 0 | 출력 context sRGB만으로 평균 복원 실패 |
| source-quality-local-working-failure.json | 5 | 2 | 3 | 0 | 작업공간 선변환으로 평균 복원, 부분표면 타일3건 실패 |
| source-quality-baseline.json | 12 | 11 | 1 | 0 | 새 참조 기준의 baseline; wide 마지막 타일 1.2207e-4 차이 |
| source-quality-after.json | 14 | 14 | 0 | 0 | 최신 working-sRGB/global-mip 경로 |

독립 참조는 별도 Canvas/입력 decode를 구성한 코드 경로 독립성이다. 같은 브라우저의 같은 ICC 변환·HQ resampler를 사용하므로 외부 CMM이나 수학적 색 정확도의 독립 검증은 아니다. 특히 whole HQ 참조는 채택한 정책 자체를 다시 구성해 일관성을 검사한다.

검사 정의·입력이 겹치고 중간에 바뀌므로 위 행을 합쳐 독립 표본 수나 성공률로 계산하지 않는다. baseline에는 HQ full-mip 참조 검사2개가 판정 목록에 없고, after에는 추가되어 있다. 보고된 14/14와 12/12를 단순 전후 성공률로 비교하지 않는다.

핵심 고정 수치:

- naive native 오차: baseline과 첫 HQ 모두 2.1473388671875.
- checker coarse R평균: baseline 128.0336438203 → 첫 HQ 138.2671007686 → 출력sRGB만 138.6493789237 → local working 128.0324558419 → 최신 global working 128.0324558419.
- local working 타일/full-mip 최대차이: 42.6452636719, 42.7075195313, 28.0151367188. 중립 평균이 맞아도 타일 보존은 실패했다.
- 최신은 native 참조/재변환 뒤 native/전체 HQ mip 참조/지정 타일의 각 최대차이가0. wide 입력 native/coarse 첫RGBA는 모두 `[278.6572265625,-57.8045654296875,-36.7620849609375,255]`.
- baseline checker가 최신 HQ 참조와 보인 최대차이22.54220581은 기존 면적 평균과 HQ resampler 커널의 차이다. 참조 자체가 HQ 정책이므로 이를 baseline의 색 오류라고 판정하면 안 된다.

## 2. 무엇을 보존하는가

| 계층 | 적절한 보존 기준 | 현재 자료로 말할 수 없는 것 |
| --- | --- | --- |
| 파일의 PNG/JPEG 숫자 | 디코더·ICC 적용 전 원래 샘플/메타데이터 | 색 관리 후에도 같은 RGB 정수여야 한다는 주장 |
| ICC 적용·Canvas 저장 뒤 원본 작업 샘플 | 같은 decode/colorSpace/colorType 정책으로 독립 생성한 sRGB float16 readback 참조 | 다른 CMM/브라우저나 실제 색도계 기준의 절대 색 정확도 |
| native 정수1:1 공급 | 같은 작업 샘플의 해당 좌표와 bit-exact | 소수 ROI나 축소에서도 원본 픽셀 복제가 가능하다는 주장 |
| 축소 결과 | 명시한 필터 색공간·커널·전역 격자의 전체 결과와 타일 일치 | 다른 필터 커널과 모든 출력 픽셀이 같다는 주장 |
| Float32 편집/표시 byte | 각 단계의 단위·양자화·톤매핑 정책에 맞는 비교 | float16→Float32가 원래 정밀도를 복원한다는 주장 |
| 모니터 표시/HDR | 디스플레이 색 관리·합성·캡처 한계·실측 | 작업배열 검사만으로 화면 bit-exact/HDR nits 보장 |

float16으로 저장된 값은 Float32로 복사해도 이미 생긴 반올림·색 변환 차이가 사라지지 않는다. 원본→광색역 backing→sRGB readback의 최대2.1473 차이가 어디서 얼마나 생기는지까지 분해한 자료는 없다. 이번 실험은 그 전체 왕복에서 차이가 생기고, 작업-sRGB 표면에 넣고 다시 읽는 추가 왕복은 해당 opaque 표본에서 차이0이라는 것만 확인한다.

표준은 getImageData에서 지정 색공간과 backing 색공간이 다르면 변환이 적용됨을 설명한다. `high`는 구현에 맡겨진 품질 선호이므로 동일 커널·선형광 평균을 보장하는 이름으로 쓰지 않는다. 공식 참조: [HTML Canvas](https://html.spec.whatwg.org/multipage/canvas.html), [ImageData.colorSpace](https://developer.mozilla.org/en-US/docs/Web/API/ImageData/colorSpace). 실제 지원은 getContextAttributes로 확인해야 한다.

## 3. coarse 평균 변화의 원인

baseline의 축소 순서는 `wide source → getImageData(sRGB float16) → JS encoded-sRGB 면적 평균`이다. 최신은 `wide source → getImageData(sRGB float16) → working-sRGB putImageData → 전체 HQ mip → 타일 readback`이다.

첫 HQ 계열은 정확한 중간 소스가 snapshot에 없으므로 세부 draw 호출까지 재구성하지 않았다. 고정 README와 결과, 아래 직접 실험은 `wide 입력을 먼저 필터링 → sRGB로 읽기`와 `입력을 working-sRGB로 바꾼 뒤 필터링`의 차이를 가리킨다. 비선형 색 변환 T와 평균/필터 F는 일반적으로 `T(F(x)) = F(T(x))`를 만족하지 않는다. 출력 context만 바꾸는 수정은 입력 필터 도메인을 고정하지 않아 실패할 수 있다.

최신은 working 변환을 필터 앞에 명시적으로 배치해 도메인 혼합을 제거했다. 이것은 기존 encoded 작업공간과의 일관성을 복원한 것이며, 물리적으로 정확한 scene-linear RAW 현상으로 전환한 것은 아니다. 또한 HQ와 면적 평균은 여전히 다른 커널이다. 평균128 근처 통과만으로 영상 전체 동등성을 선언하면 안 된다.

### 최소 독립 재현(전체 benchmark 아님)

제품 모듈을 로딩하지 않는 메모리상의 localhost 테스트 페이지 한 개에서 128×64 opaque sRGB8 PNG를 만들었다. R은32/224 checker, G=64+x%128, B=48+y%160. PNG를 decode해 광색역 float16 Canvas에 그린 뒤 아래 세 경로를 각1회 측정했다. 실행 페이지에는 결과 JSON을 표시했고 파일 출력은 이 보고서만 남긴다.

실제 광색역 context는 display-p3/float16, working context는 srgb/float16이었다. 두 context의 실제 toneMapping.mode는 요청extended와 달리 standard로 보고됐다. 따라서 이 재현은 extended/HDR 동작 증거가 아니다. 처음 rec2020을 직접 요청한 시도는 enum TypeError로 실행되지 않았고, 제품과 같은 지원색공간 fallback 후 display-p3로 재현했다. 이 설정 실패를 픽셀 보존 실패로 집계하지 않는다.

| 경로 | 출력 R | G | B |
| --- | ---: | ---: | ---: |
| wide에서 HQ 축소→wide 출력→sRGB read | 137.4609375 | 128.7451171875 | 79.9365234375 |
| wide에서 HQ 축소→sRGB 출력→sRGB read | 139.32861328125 | 129.11865234375 | 81.741943359375 |
| sRGB read→working sRGB put→HQ 축소 | 127.998046875 | 127.5 | 79.500732421875 |

동일 입력의 wide→sRGB native 샘플 R평균은128.0331341922, 입력 PNG 숫자와 native의 최대차이는2.1473388671875. working 표면으로 옮기기 전후 전체8192픽셀 RGBA 최대차이는0이었다. 세 경로 비교3건에서 input-domain 변경 효과가 관찰됐고, case 판정을 위한 사전 허용오차를 새로 설정하지 않았으므로 정식 pass count로 합산하지 않는다. native/coarse 데이터를 저장 배열 단위로 직접 비교했으며 화면 스크린샷을 숫자 참조로 쓰지 않았다.

재현 핵심 절차(격리된 테스트 페이지):

```js
// source: 128x64 sRGB/unorm8, ImageData에 checker를 put한 뒤 PNG convertToBlob
// bitmap: createImageBitmap(PNG); wide: 지원되는 광색역/float16 Canvas
wideContext.drawImage(bitmap,0,0);
const pixels=wideContext.getImageData(0,0,128,64,
  {colorSpace:'srgb',pixelFormat:'rgba-float16'});
workingSrgbFloat16Context.putImageData(pixels,0,0);
// 각 경로의 source Canvas를1x1 high-quality drawImage로 축소하고
// getImageData(srgb,rgba-float16).data*255를 비교한다.
// source wide/destination wide, source wide/destination srgb,
// source working srgb/destination srgb 세 조합을 동일 입력으로 실행한다.
```

이 재현은 고정 checker와 다른 크기/패턴 범위이므로 137.46을 과거138.267과 같은 측정이라고 쓰지 않는다. 방향과 입력/출력 위치의 인과를 가르는 재현이다. 실제 CMM의 어느 곡선/행렬/내부 저장 단계가 몇 단위를 기여했는지는 여전히 미분해다.

## 4. local tile/full-grid 문제와 최신안의 범위

`source-quality-local-working-failure.json`은 평균 문제를 고친 뒤에도 타일3곳이 크게 달랐음을 보여준다. 그러나 local-working-failure와 output-srgb-failure 시점의 소스는 manifest에 없다. 그러므로 특정 line/좌표 산식을 원인으로 확정하거나 내부 mip 선택 때문이라고 단정할 수 없다. 원인 범주는 **부분표면을 개별 축소하는 연산이 단일 전체 격자 축소의 crop과 동등하지 않았음**으로 한정한다. 고정자료의 설명과 맞는 가설은 표면별 필터 footprint·경계 support·phase/내부 축소 선택 차이이며, 이들 중 우선순위는 UNKNOWN이다.

최신 코드가 주는 명확한 구조적 보장은 다음과 같다.

- aligned 레벨에서 mw/mh로 전역 mip를 한 번 만든다. key는 mip 크기이며 source 수명 안에서 사용한다.
- 타일은 같은 mip에 대해 정수 ox/oy를 getImageData로 읽는다. 타일별 drawImage/독립 resample을 하지 않으므로 동일 mip에 대한 crop 동등성은 직접 확보된다.
- aligned 조건을 만족하지 않거나 mip64MiB 예산을 넘으면 기존 area 경로로 돌아간다. 이 fallback을 최신 HQ full-grid 보존 결과로 포함하면 안 된다.
- mip 준비 전 native1:1은 기존 source context의 direct read, 준비 후에는 working-sRGB context의 direct read다. 두 합성 입력의 지정63×47패치는 전후 최대차이0. 작은 독립재현의 전체128×64 opaque 작업 샘플도 차이0이다.
- 최신 wide 정색 입력에서255초과·음수 성분이 축소 후 남았다. 하지만 한 정색 입력은 다양한 광색역 색·투명도·HDR tone mapping의 검증을 대신하지 않는다.

과거 baseline의 wide 마지막 타일 0.0001220703125 차이는 checker0.000061035 수준보다 크고 검사한계1e-4를 넘었다. 이 작은 차이는 float 누적/계산경로 차이와 일치하는 크기지만 그 세부 원인을 실측 분해하지 않았다. 이를42단위의 local표면 문제와 같은 규모·원인이라고 묶지 않는다. 최신의0은 같은 글로벌 mip에서 읽는 구조와 일치한다.

## 5. 판정·남은 검증

고정 코드/자료 범위의 판정:

- **GREEN**: naive PNG숫자 차이를 새 HQ 회귀와 분리할 근거가 있다. coarse domain 순서 문제는 결과 및 작은 구별 실험이 지지한다. 최신 aligned/global-mip 경로의 지정14검사는 통과했고 확대 native 참조와 타일 참조가 유지된다.
- **UNKNOWN**: 과거 local표면 문제의 내부 원인 단일화, ICC왕복 차이의 단계별 기여, 실제 toneMapping/HDR 표시·전체 픽셀·모든 브라우저 결과.
- **NOT-YET**: 제품 전체의 픽셀 보존/화질·실JPEG/비정렬 fallback·투명도·모든 작업 스택을 포괄하는 보증. 이 분석은 구현/병합 승인이나 전체 성능 재검증을 대신하지 않는다.

판정 모집단은 위 서술 범주3개: GREEN1, UNKNOWN1, NOT-YET1, RED/NOT-SUPPORTED/BLOCKED0, 미검사0이다.

위 판정 대상은 서술한 세 범주로 한정하며, 개별 픽셀/카메라 전체의 판정 분모를 뜻하지 않는다. 추가 실행은 가장 작은 미검증 경계를 고를 때만 한다. 우선순위는 (1) active fallback인지 실제 attributes 기록, (2) aligned/unaligned·예산 fallback을 분리한 색 정책 비교, (3) alpha와 extended 패턴이다. 이미 검증한2개 합성입력의14검사를 단순 반복하는 것보다 이 차이를 가르는 사례가 유용하다.

문서 인수 시 재확인할 exact current SHA256은 `c4cb8ac894e14ef5e784cdd61f327d7eed7f60972b8a619ab68f6ef65438c1c1`, baseline은 `1849458cf3e7f5239c6d9e495e14cdc2340262c1e42bddbcbd4e433e4ecec5d4`다. 고정 입력은 변경하지 않았다. 이 보고서 외의 제품·보고 파일은 새 작업 루트에서 쓰지 않았다.
