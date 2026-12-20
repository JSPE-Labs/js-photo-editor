# 내보내기 색·HDR 계약

HDR/WCG 출력은 기존 작업공간·RAW 현상·미리보기 DSP를 바꾸지 않고 출력 변환만 확장한다. UI 동작은 product-spec.md, 전체 출력 수명은 export-integration.md를 따른다.

## 요청과 호환성

```js
// ExportSettings version1의 선택적 추가 필드
color: {
  mode: 'sdr',       // 'sdr' | 'pq' | 'linear'
  gamut: 'srgb',     // 'srgb' | 'display-p3' | 'rec2020'
  referenceWhite:203 // nit,80..500. HDR에서 선형1.0의 기준 백색
}
```

필드가 없는 과거 요청은 SDR/sRGB/203으로 해석한다. 기존 SDR 정수 양자화의 연산·반올림 순서를 유지한다. 잘못된 enum/형식/심도/기준 백색은 오류이며 SDR로 조용히 대체하지 않는다. 새 field는 세션의 current/quick/queue snapshot에 포함하지만 카탈로그·프리셋·표시 설정에는 저장하지 않는다.

| 모드 | 유효 형식·비트 심도 | 색 설명 |
| --- | --- | --- |
| SDR | JPEG/WebP8, PNG/TIFF8/16 | sRGB·Display P3·Rec.2020. 광색역은 맞는 ICC가 필수 |
| PQ HDR | PNG16 | Rec.2020, PQ, identity RGB, full range. cICP=[9,16,0,1] 필수. 충돌하는 SDR ICC는 넣지 않음 |
| 선형 HDR | OpenEXR HALF16/FLOAT32 | 세 색역 모두 가능. chromaticities와 whiteLuminance 기록. 기본 Rec.2020 |

UI에서 HDR PQ를 고르면 PNG16/Rec.2020으로 전환하며 양립하지 않는 선택지를 잠근다. 선형 HDR/EXR 선택은 선형 모드로 전환한다. SDR로 돌아가면 EXR 대신 PNG16을 선택한다. 변경된 형식/색역은 화면에 표시한다. 광색역 SDR의 ICC를 임의로 제거할 수 없다. EXR은 none/ZIP/RLE를 지원하며 미구현 PIZ와 JXL/AVIF는 실행하지 않는다.

## Scene DWG SDR 출력 (JSPE-F061 IO-1)

scene-dwg-v1은 기존 legacy encoded-sRGB×255 입력과 별도다. SceneWork.assertExportRequest는 PNG8/16·SDR·기존 세 색역·명시 scenePolicy:clip 또는 지원 mappingVersion의 map·ICC=true를 허용한다. 새 원본 f32 DWG 타일을 SceneColor.evaluate로 처리하고 scene-export.sceneConverter가 DWG→XYZ D65→target 행렬을 출력당 한번 준비한다. Clip은 target 선형값에서만0..1 clip하며 sRGB를 중간 경유해 clip하지 않는다. sRGB/P3는 sRGB TRC, Rec.2020은 기존 연속 Rec.2020 TRC를 적용한 f32 encoded checkpoint를 최종 정수로 반올림한다. 기존 sRGB checkpoint/정수 결과를 보존한다. straight alpha는0..1 유한값을 별도 양자화하고 RGB/alpha nonfinite는 오류다.

export-worker는 요청 color를 변환기에 전달하고 동일 gamut의 ExportColor.profile을 encoder에 전달한다. 이 ICC는 해당 TRC와 D50 colorants/chad를 포함하며 PNG profileName·EXIF/XMP 색상 설명도 같은 color를 사용한다. 원본 ICC나 표시 설정을 출력 ICC로 복사하지 않는다. scene Map은 scene-sdr-oklch-local-minde-v1의 출력 전용 local MINDE를 target-linear와 TRC 사이에 적용한다. target 내 색은 exact bypass, 밖의 색은 L/h 고정 채도 탐색과 정책상의 clip을 사용한다. L>=1/<=0은 흰색/검정, JND .02/epsilon .0001, 상한64/정체는 오류다. PQ/HLG와 미등록 scene format은 여전히 gate하며 선형 EXR은 아래 별도 보존 계약을 따른다. 향후 일반 입력의 실제 profile 읽기/소스→DWG 변환과 다른 Map 정책·HDR transfer 연결은 IMAGE/RENDER의 확정 계약을 별도로 소비해야 하며 이 SDR 확장을 그 구현으로 해석하지 않는다.

## 숫자와 색 변환

입력은 encoded-sRGB×255 Float32다. sourcePrecision이나 원본 raw_bps는 현재 frame의 전달함수나 HDR 유무를 뜻하지 않는다. RGB를 부호 보존 sRGB EOTF로 선형화하고 D65 RGB→XYZ→대상 RGB 행렬을 적용한다. 모든 대상 백색은 D65이므로 이 픽셀 변환에는 백색 적응이 없다.

- SDR: 대상 선형RGB를0..1로 clip한 뒤 sRGB/P3는 sRGB TRC, Rec.2020은 연속 BT.2020 TRC로 인코딩한다.8bit 또는16bit로 최종 반올림한다.16bit는8bit로 줄였다 늘리지 않는다.
- PQ: 대상 Rec.2020 선형값×referenceWhite를 cd/m²로 해석하고 ST2084 inverse EOTF로 인코딩한다. 범위는0..10000nit다. 작업 값255에서 미리 clip하지 않으므로 기준 백색을 넘는 하이라이트가 구별된다. 예:100nit≈0.50807842,203nit≈0.58068888,1000nit≈0.75182710. 원본 밝기를 물리 측정했다는 뜻은 아니며 출력 기준을 명시적으로 부여하는 정책이다.
- EXR: 대상 선형RGB의 음수·1 초과를 Float32 buffer에 보존하고 alpha만0..1로 제한한다. 저장 시 EXR 관례에 맞게 RGB를 alpha로 곱한다. HALF는 부호·subnormal·ties-to-even을 사용하며 ±65504 초과는 제한하고 경고한다. FLOAT32는 더 큰 유한 값을 보존한다. nonfinite 작업 결과는0으로 정리한다.

표시 HDR/미리보기 밝기·DPR·스코프8bit 투영·mask 빨간 범위는 이 변환에 넣지 않는다. 원래 SDR 작업과 노출 등 보정 의미도 바꾸지 않는다. 원본에 없는 장면 정보를 새로 복원하는 기능은 아니다. 선형 변환 결과가 FLOAT32 유한 범위를 넘으면 파일을 오류로 처리하며 Infinity를 정상 출력으로 저장하지 않는다.

## ICC와 컨테이너

Display P3/Rec.2020 SDR 프로파일은 export-color.js가 ICC v4.3 matrix/TRC로 생성한다. D65 primaries를 Bradford로 ICC PCS D50에 적응한 colorant·chad, 해당 TRC, white point·설명·저작권 태그를 포함한다. sRGB 기본 출력은 기존 export-srgb.icc를 사용한다. 픽셀을 변환하지 않고 원본 profile 이름만 붙이지 않는다.

PNG PQ는 cICP를 IDAT 전에 기록하며 full range16bit 코드값을 쓴다. 마스터링 디스플레이를 알 수 없으므로 mDCV/MaxCLL을 임의로 발명하지 않는다. HDR cICP를 이해하는 viewer가 필요하다. EXIF ColorSpace는 SDR/sRGB만1이고 광색역/HDR은65535(uncalibrated)다. 실제 해석은 ICC/cICP/EXR 색역 정보를 따른다. 알려진 XMP ColorSpace·ICCProfile 설명도 갱신한다.

EXR은 single-part scanline v2, RGBA, HALF/FLOAT 채널을 사용한다. header의 채널 순서는 A/B/G/R이고 data/display window는 최종 출력 치수다. chromaticities는 선택 RGB primaries+D65, whiteLuminance는 referenceWhite다. none은 한 행, RLE는 byte shuffle+predictor/한 행, ZIP은 같은 전처리+zlib/16행 block이다. 압축이 원래 block보다 커지면 규격대로 raw block을 저장한다. EXIF/GPS/XMP/IPTC 원문·ICC를 EXR에 옮겼다고 보고하지 않으며 제외를 job warning에 표시한다.

## 원본 읽기와 실패

JPEG/브라우저 이미지의 HDR/WCG 경로는 **직접 extended-sRGB Float16 canvas**로 디코딩하고 같은 색공간 Float16으로 읽는다. 실제 Float16 저장·읽기가 없거나 byte readback으로 내려가면 실패한다. 표시용 toneMapping 속성만으로 작업 샘플 범위를 판정하지 않는다. 통합 검증의 Chrome은 mode=standard를 보고했지만 Float16 읽기에서 P3의 음수·1 초과 값이 유지됐으며 같은 독립 허용치로 파일을 재검사했다. 색역이 넓다는 이유로 Rec.2020 중간 canvas를 사용하지 않는다. 실험에서는 포화 P3 빨강을 Rec.2020 canvas로 옮길 때 파랑 성분이 잘린 뒤 P3로 되돌아오면서 약0.016의 혼색이 생겼다. 직접 extended-sRGB는 음수/1 초과를 보존하며 독립 검사의0.003 허용치 안으로 돌아왔다. 기존 SDR/sRGB 입력 경로는 유지한다.

현재 RAW는 LibRaw의 bounded linear RGB16 sRGB 현상을 거쳐 작업 frame이 된다. 이 현상에서 이미 잘린 색/하이라이트·원본 WB/색변환 손실은 출력 P3/PQ/EXR로 복구되지 않는다. 편집 후 extended float 출력과 원본 RAW 센서 범위의 완전 보존을 구분한다. HDR gain-map 원본의 bit-exact 재구성이나 물리 디스플레이 nits는 이번 검증 범위가 아니다.

기존 순차 core/RAW lock/취소·cache 수명을 유지한다. 타일 cache는 변환 전의 작업 Float32이며 color는 그 뒤에 적용한다. 현재 cache는 파일/Worker마다 독립이다. 향후 서로 다른 decode 정책을 공유 cache에 합치면 원본 identity에 legacy-SDR/extended-sRGB decode 정책도 포함해야 한다. 정수 출력은 최대320MB, EXR용 Float32 RGBA는40MP에서 최대640MB이며 파일·인코더 임시 buffer/원본은 별도다. 다운로드 합계512MiB를 넘으면 폴더 저장이 필요하다. EXR은 허용 해상도 안에서도 메모리 부족으로 실패할 수 있으며 축소하거나 SDR로 바꿔 성공 처리하지 않는다.

## 소스와 검증

- [CSS Color4 변환 코드](https://www.w3.org/TR/css-color-4/#color-conversion-code): sRGB/P3/Rec2020 행렬과 부호 보존 선형화.
- [PNG Third Edition](https://www.w3.org/TR/png-3/): cICP와 HDR RGB 코드.
- [ITU-R BT.2100](https://www.itu.int/rec/R-REC-BT.2100): PQ 전달함수.
- [ITU-R BT.2408-8](https://www.itu.int/dms_pub/itu-r/opb/rep/R-REP-BT.2408-8-2024-PDF-E.pdf): HDR 기준 백색203cd/m².
- [OpenEXR file layout](https://openexr.com/en/latest/OpenEXRFileLayout.html), [standard attributes](https://openexr.com/en/latest/StandardAttributes.html): 파일 구조·chromaticities·whiteLuminance.

구현 source는 export-color.js/export-exr.mjs와 기존 export-render/worker/codecs/settings/UI다. ui-prototype/evidence/export-hdr/에 Node 수치 검사, 실제 브라우저 원본/RAW/encoder/UI, LittleCMS·OpenCV/OpenEXR·독립 PQ inverse 결과, 최초 실패와 canvas probe를 남긴다. SDR 회귀는 기존 export-engine 검사로 확인한다. 문서의 구현과 main 통합은 별개다.

## Scene 선형 EXR 보존 계약

request는format exr/color.mode linear, 기존3gamut,16/32bit,none/zip/rle,scenePolicy preserve,mappingVersion 없음,metadata.icc false다. ExportSettings v1은 preserve를 해당 조합에서만 직렬화하고 SceneWork는 공개하기 전 같은 계약을 검사한다. PNG Clip/Map·Map version은 EXR에 허용하지 않으며 잘못된 정책/범위를 오류로 처리한다.

scene-export는 새 원본 f32와 현재 동기 카드 평가 뒤 기존DWG→XYZ D65→target-linear 행렬을 요청당1회 준비한다. OETF/gamma/SDR mapper/0..1clip/referenceWhite 픽셀배율을 넣지 않는다. target 값을f32로 저장할 수 없으면 SCENE_EXR_RANGE, RGB/alpha nonfinite 또는 alpha범위 위반은 NONFINITE_SCENE다. straight RGBA를 기존 encode/exr에 그대로 주며 encoder가RGB×alpha를1회 적용한다. HALF는 이 최종associated 값의abs가65504를 넘으면 SCENE_EXR_HALF_RANGE/FLOAT32 안내로 중단한다. alpha가작으면 unassociated RGB가65504를 넘어도 최종associated 값이범위 안이면 허용한다. alpha0 hidden RGB 손실은 기존associated 표현의한계다. legacy EXR warning/clamp는변경하지 않는다.

기존 EXR A/B/G/R 채널·HALF RNE/Float32·none/RLE/ZIP·chromaticities·whiteLuminance를 사용하며 ICC/cICP/EXIF 원문은 넣지 않는다. 표시 HDR/물리밝기 보장이나 새 인코더·색수학·일반입력 지원으로 해석하지 않는다. H에는 source WB/NR 합류가 없고 그snapshot/재현상 결합은 다음 exact 포함 후보에서 별도 검증한다.

검증 범위/근거: [scene 선형 EXR 자료](../ui-prototype/evidence/acs-linear-exr-output-20261021/README.md). 작은 선정18조합과 원본 sRGB ZIP16/32 각1개를 구분한다. 원본색 비교는 파일별7개 f32 위치이며 전체RGB 참조·다른카메라/기기·WB/NR/native/물리HDR 검증이 아니다. 1회취소 뒤 정상저장과 단발시간·3초 관측메모리(실패조회 포함)를 별도 보고한다.

## 일반 입력의 scene 연결과정밀도

Native CMM이inputICC/컨테이너색정보를명시extended-sRGB Float16표면으로변환하고,그signed encoded값을한번선형화해DWG로옮긴다. 입력ICC v2/v4 matrix/TRC의구조/태그범위·PNG색메타CRC를검사하며알수없는ICC/LUTprofile을sRGB로조용히대체하지않는다. untagged/container기반입력은browser-managed해석과전체파일SHA를provenance에명시한다. JPEGsRGB/P3/Rec2020·PNG/WebPalpha·GIF/BMP·명시nclx1/13/1 AVIF선정사례를독립색표/방향기준과대조한다. AVIF의명시sRGBtransfer태그검사는Rec.709 LUT해석결정과무관하다.

실제CMMreadback은Float16이고그후계산/저장은f32다. 이경로를원본16bit나모든ICC의bitexactdecoder로설명하지않는다. alpha0 hiddenRGB·HDRgainmap재구성·CMYK/LUT형ICC는명시한계다. JPEG/TIFF/WebP등출력은동일target-linear정책/transfer/ICC를소비하며sceneJPEG은투명도표현불가를거부한다. 기존legacyJPEG의codec/alpha의미를재정의하지않는다.
