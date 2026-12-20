# 사진 내보내기

## F015 scene LUT 파일 생성

LUT 내보내기는 원본 사진 encoder와 다른 RGB 함수 표 생성이다. 전역 버튼은 활성 카드, 카드 context action은 클릭한 카드를 snapshot으로 고정해 동일한 SceneLutUI/SceneLutDocument 경로를 호출한다. 큐에 넣기 전에 사진/Work 변경이나 대상 카드 삭제를 검사한다. 등록 뒤에는 고정 snapshot으로 계속 처리하고 명시 취소된 작업의 늦은 결과를 게시하지 않는다. 창을 연 뒤 live 보정값 변경은 이미 고정한 recipe에 영향을 주지 않는다. Legacy는 기존 SDR cube 내보내기를 사용한다.

17³·33³·65³ 생성은 IMAGE 공통 f32 평가를 소비하고 명시 입력→DWG→LUT/후보정 순서→명시 출력으로 변환한다. 음수/1초과 출력은 SDR 8bit로 잘라 굽지 않는다. 활성 공간 연산/마스크/자르기 등 RGB 표로 표현할 수 없는 연산은 거부한다. 원본 현상 WB는 카드 함수의 입력이 아니므로 포함하지 않는다. 보간 결과는 원래 연속 함수의 근사이며 동일 격자점 검증을 전체 보간 오차 보장으로 확대하지 않는다.

공개 progress/AbortSignal·직렬화·원본 cube 바이트 경계는 [데이터 계약](data-contracts.md#lut-생성-producer와-진행취소-접점)을 따른다. 외부 앱이 metadata 주석을 무시할 수 있으므로 입출력 프로파일을 별도 지정해야 할 수 있다. 이 IO 제출은 JPEG/raster/등록된 원본 출력의 기존 IO0.4.0을 재제출하지 않는다.

HDR·광색역을 포함한 출력의 적용 판본은 [기능 목록](features.md)을 따른다. 현재 실행 가능한 형식은 JPEG·PNG·TIFF·WebP·OpenEXR이다. JXL/AVIF 설정과 실제 encoder 지원은 구분한다. 출력 색·HDR의 정본은 [색 계약](export-color-contract.md)이다.

## Scene 출력 대상

JSPE-F061 IO-1은 scene 원본 f32→선택 sRGB/Display P3/Rec.2020 SDR Clip→PNG8/16을 연결한다. ExportSettings v1의 기존 color.gamut/bitDepth와 scenePolicy:clip을 queue와 recipe/source snapshot에 고정하며 매니저·preflight·Worker는 같은 지원범위를 검사한다. 선택한 색역의 픽셀 변환과 ICC를 함께 생성한다. 기존 legacy 형식과 mode는 그대로 유지하며 scene JPEG/TIFF/WebP·PQ/HLG는 추가 지원하지 않으며 선형 EXR은 아래 별도 보존 계약을 따른다. SDR Map은 버전이 고정된 local MINDE만 지원하며 Clip과 선택을 구분한다. 상세 수학과 profile 경계는 export-color-contract.md를 따른다.

## 사용자 동작과 고정 시점

파일 메뉴의 빠른 내보내기·다음 설정으로 내보내기·매니저와 필름 스트립 일괄 내보내기는 같은 실행기를 사용한다. 목록에 추가할 때 사진별 선택 카드까지의 보정과 원본 참조를 고정한다. 목록 없이 실행하면 내보내기 버튼 시점에 고정한다. 이후 편집·선택 변경은 고정된 작업을 바꾸지 않는다. 마킹·보기 설정은 출력 recipe가 아니다.

한 장은 이미지 다운로드, 여러 장은 ZIP으로 전달한다. 지원 브라우저의 폴더 저장은 사용자가 고른 폴더 아래 JSPE-export-시각-UUID 폴더를 만든다. 사용 중인 이름에는 번호를 추가한다. 원본을 덮어쓰지 않는다. 취소/창 닫기는 남은 작업을 취소하고 이미 저장된 출력은 보존한다. 한 사진의 실패 뒤에도 다음 사진을 처리한다. 다시 실행하면 성공한 사진을 건너뛰고 실패/취소 사진을 재시도한다.

‘저장됨’은 writable close 후 getFile 크기 확인을 뜻한다. ‘브라우저에 다운로드 전달’은 링크로 다운로드를 요청했다는 뜻이며, 외부 다운로드 UI에서의 사용자 취소나 실제 디스크 저장을 확인했다는 뜻이 아니다.

## 모듈과 호출자

| 경계 | 책임 |
| --- | --- |
| ExportSettings / PhotoExportUI | version1 설정 검증·깊은 복사, snapshot 요청, 대기열·진행·실패·취소 UI |
| index controller | 허용된 원본 manifest/File과 선택 카드까지의 settingsChain snapshot, RAW preview 소비 일시 중지/복구 |
| export-engine.mjs / export-worker.mjs | 파일별 Worker·timeout·AbortSignal, 원본 JPEG/RAW 열기, 다운로드/폴더 저장 |
| export-render.mjs / export-color.js | native256×256 최종 core를 TileRenderer로 요청하고 출력 색 변환 뒤 정수/선형 Float32에 복사 |
| export-codecs.mjs / export-exr.mjs / export-binary.mjs / export-metadata.mjs | 인코딩·컨테이너/CRC/IFD 구성, 메타데이터 재배치·출력 ICC/cICP/색역 |

AppShell은 snapshotPhotos(ids), suspendRaw()를 연결한다. index의 snapshotExport(ids), suspendRawForExport()가 실제 구현이다. 기존 getPhotos/getSelectedId/getVisibleIds와 open(view,opener,target,photoIds?)의 호출 의미는 유지한다.

```js
// 세션 요청 모델. 디스크/카탈로그 스키마가 아니다.
{version:1, photoIds:['photo-001'], format:'jpeg', mime:'image/jpeg',
 options:{quality:90,effort:6}, metadata:{exif:true,iptc:true,xmp:true,gps:true,icc:true},
 filename:{suffix:'-edited',extension:'jpg'}}
// 선택적 color: 누락하면 기존 SDR/sRGB/203nit 해석. 표시 설정과 독립이다.
color:{mode:'sdr',gamut:'srgb',referenceWhite:203}
// UI job
{id, request, items:[{snapshot:{id,filename,settings,source,error?},state,message?,filename?,width?,height?,bits?,bytes?}]}
// source: {id,kind:'jpeg',url} 또는 {id,kind:'raw',file}; generation은 Worker 실행 수명에 속한다.
```

settings는 LUT 내용과 합친 카드 내부 순서를 포함한 완전한 flatten chain의 clone이다. snapshot·출력 buffer·실행 상태는 카탈로그에 직렬화하지 않고 새로고침 뒤 복원하지 않는다. version1 current/quick 프로필과 목록의 깊은 복사 의미를 유지한다.

## 원본 렌더와 자원 수명

원본 JPEG는 허용된 manifest URL만 사용하고 브라우저에서 디코딩한다. 현재1600px 표시 이미지나 canvas를 저장하지 않는다. 원본이 없으면 명시적으로 실패하며 축소본으로 돌아가지 않는다. RAW는 원본 File을 기존 provider/LibRaw로 현상한다. 작업 frame은 encoded-sRGB×255 Float32다.

RAW 출력 시작 전에 preview 원본 provider를 해제하고 rawExportLock으로 재개방을 막는다. 남은 proxy와 Work는 유지한다. 출력은 파일 한 장씩 순서대로 처리하고 decoder가 종료된 뒤 정수 출력 버퍼를 할당한다. 실패·취소를 포함한 finally에서 provider/lock을 해제하고 현재 RAW 미리보기를 다시 연다. 기존 preview sourceId/generation 의미를 바꾸지 않으며 export는 독립 Worker의 generation1을 사용한다.

최종 crop/rotation 치수에서256×256 정수 core를 순서대로 요청한다. region과 target은 같은 치수이며 level1을 유지한다. 기존 TileRenderer의 단계별 crop 역매핑·전역 mask·filter halo를 사용하고 core를 독립 사진으로 ColorEngine.render에 넣지 않는다. 표시 분석 histogram/scopes는 출력 의존성이 아니다. 현재 엔진에 없는 전역 통계 보정을 추가하지 않는다.

상한은 입력256MiB/80MP, 출력40MP/한 변16384px(WebP16383), RAW retained RGB16 최대512MiB, tile cache24MiB다. 정수 결과는 최대320MB, 선형 HDR용 Float32 RGBA는 최대640MB이며 인코더 임시 버퍼/원본은 별도다. 파일마다 Worker/cache를 정리한다. 원본 identity/generation·native grid·단계 설정 prefix가 cache 키다. 전폭 strip은 필요한 타일 열이 cache에 들어가지 않으면 행별 재계산이 발생하므로 bounded core를 사용한다.

파일·read·encode·write는 순차다. Worker timeout10분, RAW 하위 timeout/요청 예산은 기존 provider 계약을 유지한다. AbortSignal은 export Worker와 소유 자원을 종료한다. 브라우저/WASM 메모리 부족은 파일별 오류로 보고한다. 이 한도 내 모든 원본을 호환 보증하는 것은 아니다.

## 색·비트 심도·인코더

| 형식 | 구현·제어 |
| --- | --- |
| JPEG | MozJPEG WASM,8bit, 품질1..100. effort0..10을 progressive·최적화·trellis 단계로 매핑 |
| WebP | libwebp WASM,8bit 손실/무손실. method=round(effort×0.6), 무손실은 near_lossless100/exact1이며 quality=effort×10으로 압축 탐색 제어 |
| PNG | RGBA8/16, Sub/Up 행 filter와 fflate Deflate. level=round(effort×0.9), effort0은 filter 없음 |
| TIFF | RGBA8/16, none/LZW/Deflate,64행 strip. LZW는9bit 사전을 clear해 TIFF/GIF 폭 전환 차이를 피하고 effort로 사전 크기 제어. Deflate level은 PNG와 동일 |
| OpenEXR | 선형 HDR, HALF16/FLOAT32, none/ZIP/RLE. chromaticities/whiteLuminance, premultiplied RGBA. ZIP16행·RLE1행, effort는ZIP만 |

기존 SDR/sRGB16bit는 Float32에서 round(clamp(value,0,255)×257)로 직접 양자화하며8bit 반올림을 거치지 않는다. 새 광색역/HDR은 양자화 전에 선형화/색역 변환/전달함수를 적용한다. SDR은 대상0..1로 clip하고, PNG PQ는 기준 백색203nit 기본으로10000nit까지 기록한다. EXR은 음수·1 초과를 선형 float로 보존한다. HALF의±65504 초과는 제한하고 경고한다. 화면 HDR·밝기 기준·진단 overlay는 출력에 넣지 않는다.

SDR은 sRGB/P3/Rec.2020 픽셀과 맞는 ICC를 포함한다. PNG HDR은 Rec.2020/PQ cICP, EXR은 선형 색역/기준 백색 속성을 기록한다. 원본 profile만 바꾸어 붙이지 않는다. 현재 RAW 현상단계에서 잃은 정보는 HDR/광색역 컨테이너로 복구되지 않는다. [전달함수·좌표·프로파일·원본 읽기 경계](export-color-contract.md)를 따른다.

## 메타데이터

원본 JPEG APP1 EXIF 또는 TIFF/RAW의 표준 촬영 정보를 다시 구성하고 원본 offset을 복사하지 않는다. orientation1·실제 PixelX/YDimension·sRGB를 기록한다. 원본 이미지 strip·thumbnail·MakerNote·알 수 없는 사유 pointer는 가져오지 않는다. GPS는 독립 플래그로 재구성한다.

GPS 제외 시 위치 정보가 포함될 수 있는 XMP/IPTC 원문도 보수적으로 제외하고 파일 warning에 표시한다. 원본 profile을 복사하지 않는다. JPEG는 EXIF/XMP/Photoshop IPTC 원문, PNG는 eXIf/XMP, TIFF는 Exif/GPS subIFD/XMP, WebP는 EXIF/XMP를 해당 컨테이너에 넣는다. IPTC 원문은 JPEG만 지원한다. XMP의 알려진 orientation/치수는 갱신한다.

읽지 못하거나 제외한 원문은 파일별 warning이다. UI의 ‘지원 항목 유지’는 모든 제조사 사유 메타데이터의 완전 보존을 뜻하지 않는다. 읽기 범위는 원본 선두4MiB이며 과대/결손 offset과 값 크기를 검사한다.

## 저장과 실패

사용자가 선택한 폴더에 새 출력 하위 폴더를 생성한다. 기존 이름을 대소문자 구분 없이 검사하고 번호를 추가한다. createWritable→write→close→getFile 크기 확인 뒤 saved로 기록한다. 오류/취소 시 새 미완성 출력을 지우며 정리 실패도 표시한다. 이 웹 경로는 프로세스 간 exclusive create/atomic rename까지 보장하지 않는다.

다운로드는 한 장이면 이미지, 여러 장이면 store ZIP으로 만들어 Blob 링크 한 번으로 전달한다. encoded 합계512MiB를 넘는 사진은 실패로 기록하고 폴더 저장을 안내한다. 다른 정상 파일은 전달할 수 있다. OS 측 저장 완료는 관측하지 않는다. 처리한 출력 buffer는 queue에 남기지 않는다.

## 검증과 이식

ui-prototype/evidence/export-engine/에 기본 출력/회귀를, evidence/export-hdr/에 HDR·광색역 수치/ICC/cICP/실제 원본·RAW·UI·독립 decoder와 최초 실패/canvas probe를 보존한다. 기본 출력은 중립·다단계 filter/mask/crop·회전과 실제5424×3616 전체 사진을 비교한다. native picker와 실제 다운로드 목적지는 자동화하지 않았으며, 테스트의 저장 adapter로 디스크에 기록한 뒤 독립 decoder로 검사한다.

데스크톱은 snapshot 시점·recipe 순서·좌표/색·bitDepth·실패/취소를 유지하고 Worker를 native executor, File/URL을 원본 lease, Blob/DirectoryHandle을 안전한 writer로 교체한다. 출력/원본 buffer의 소유·해제 규칙을 보존하고 미연결 형식을 지원된 것으로 보고하지 않는다. 상세는 데이터 계약·데스크톱 이식 안내를 따른다.

## JSPE-F021 마스크·효과량 소비

출력 snapshot은 새 마스크의 version2/photo-v1/children/vector strokes와 settings.maskScope/effectStrength/lutMix를 보존한다. 같은 viewport-tiles의 전역 기하와 ColorEngine의 alpha/effective settings를 사용한다. geometry의 원점은 출력 tile이 아니라 사진 전체이며 이전 카드 crop/회전도 포함한다. source/recipe snapshot과 출력 lease/취소·색/심도 계약은 유지한다. 새 효과량은 단순 final-pixel opacity가 아니므로 host가 임의로 별도 blend로 대체하지 않는다. 마스크를 .cube로 내보내는 기존 거부는 유지한다.

근거 evidence/masking-workspace-20261019의 full-frame/ROI/실제 viewport Worker/SDR sRGB16 renderPixels 대조다. 전체 JPEG/RAW 파일의 encoder·파일 저장 성공이나 HDR 전수 정확도를 이 비교에서 추론하지 않는다.

## F061 처리 모델 snapshot과 실행 거부

snapshotExport는 Work 유효 processingModel과 설정 graph를 깊게 캡처한다. default preference 변경은 진행 중 snapshot/Worker의 모델과 recipe를 바꾸지 않는다. 아직 Work가 없는 사진은 새 Work 요청 기본값을 검사하고 scene 미지원이면 원본 확보 전 거부한다. renderFile은 Worker 생성 전에 model/settings/source gate를 검사하고 export-worker는 fetch/decode 전에 다시 검사한다. 오류 코드를 main으로 전달한다. 실제 legacy decode 후 source colorContract를 기록하고 renderPixels/TileRenderer/ColorEngine이 같은 계약을 검사한다.

scene 메타데이터를 legacy 또는 다른 output color 옵션으로 바꿔 출력하지 않는다. 지원하는 같은 모델 CPU/GPU fallback이 아직 없으므로 현재 scene은 명시적 미지원이다. 이는 JPEG/TIFF/EXR encoder나 HDR mapping 구현이 추가됐다는 뜻이 아니다. 출력색/alpha/metadata/저장 lease·취소 계약은 기존대로다.

## F061 phase12 source WB snapshot

scene 원본 descriptor는 sourceDevelop를 File/profile/decoder와 함께 복사한다. scene Work/export validator와 RawRegionProvider가 unknown/malformed WB를 거부하며producer가snapshot의 WB로 독립f32 원본을 만든다. 현재preview나재연결후새 WB로snapshot을바꾸지않는다. 반환결과sourceDevelop/sourceKey는 실제현상recipe를식별한다. target/Clip/Map/TRC/ICC/PNG/저장코드는기존소비자를유지한다.

## Scene EXR 선형 출력 연결

scene 매니저의EXR/linear선택→preserve정책→ExportSettings.draft→SceneWork의UI/capture/preflight/Worker gate→새원본f32/동기카드→scene-export Float32 target-linear→기존export-codecs.encode/exr→기존folder/download를사용한다. PNGClip/Map회귀와기억값을보존하고저장된EXR은EXR로다시열린다. filename/MIME/options실제EXR헤더를함께맞추며ICC없이선택색도와whiteLuminance를기록한다. source File/recipe snapshot·취소·10분timeout·원본보존·실패job상태는기존대로다. legacy encoder 및 warning/clamp는바꾸지않는다. scene HALF 범위초과는파일공개전오류로막고FLOAT32를안내한다.

검증 범위/근거: [scene 선형 EXR 자료](../ui-prototype/evidence/acs-linear-exr-output-20261021/README.md). 작은 선정18조합과 원본 sRGB ZIP16/32 각1개를 구분한다. 원본색 비교는 파일별7개 f32 위치이며 전체RGB 참조·다른카메라/기기·WB/NR/native/물리HDR 검증이 아니다. 1회취소 뒤 정상저장과 단발시간·3초 관측메모리(실패조회 포함)를 별도 보고한다. I 위의 [통합 검증](../ui-prototype/evidence/acs-linear-exr-output-20261021/integration/release-verification.json)은 WB를 포함한 합성16×16 입력의 실제 Worker/EXR 인코더 연결과 기존 PNG 정책을 확인한다. 원본2파일은 H 고정 근거이며 WB를 적용한 원본 재실행으로 표시하지 않는다.


## F061 EDIT 카드 상태 snapshot

index.snapshotExport는 source/processingModel과 함께 전체 Work recipe 복제본을 보존하고 그 내부에서 선택 chain의 settings를 얻는다. scene node.enabled=false는 하위 LUT·후보정·기하 전체를 chain에서 제외하지만 원본 recipe에는 상태/순서/원본LUT metadata를 유지한다. live Work 편집은 이미 만든 두 필드를 바꾸지 않는다. settings와 recipe 사이 참조는 snapshot 소유이므로 소비자가 제자리 수정하지 않는다. 저장용 Work/preset envelope의 version2/5 guard와 exporter 실행용 snapshot을 구분한다. 실제 LUT 픽셀·§25순서·파일포맷 지원은 IO/IMAGE 소비자의 별도 고정 검증 범위다.

## 일반 래스터 scene 원본

SceneWork source kind jpeg의File snapshot은JPEG뿐아니라native-browser 일반이미지호환명이다. export-worker는scene-raster-source를사용해원본파일을CMMFloat16/linearDWG로읽고현재공통scene카드를f32로평가한다. previewhalf/8bitcanvas는원본출력의입력이아니다. File·ICC/decoder signature·sourceDevelop/recipe를queue고정시점에캡처하고이후선택/보기변경과분리한다. sourceCameraWB는일반이미지에적용하지않는다.

등록된5형식은JPEG/WebP8·PNG/TIFF8·16/none·LZW·Deflate·EXRlinear16·32/none·ZIP·RLE다. SDRscene은선택색역Clip/Map과targetICC를짝짓고JPEG알파손실은조용히무시하지않고거부한다. JPEG/WebP의출력depth는8로명시해renderer에전달한다. JXL/AVIF출력encoder는추가하지않았다. source입력AVIF와출력AVIF설정항목의지원은별개다.

## 일반 래스터 scene 원본

SceneWork source kind jpeg의File snapshot은JPEG뿐아니라native-browser 일반이미지호환명이다. export-worker는scene-raster-source를사용해원본파일을CMMFloat16/linearDWG로읽고현재공통scene카드를f32로평가한다. previewhalf/8bitcanvas는원본출력의입력이아니다. File·ICC/decoder signature·sourceDevelop/recipe를queue고정시점에캡처하고이후선택/보기변경과분리한다. sourceCameraWB는일반이미지에적용하지않는다.

등록된5형식은JPEG/WebP8·PNG/TIFF8·16/none·LZW·Deflate·EXRlinear16·32/none·ZIP·RLE다. SDRscene은선택색역Clip/Map과targetICC를짝짓고JPEG알파손실은조용히무시하지않고거부한다. JPEG/WebP의출력depth는8로명시해renderer에전달한다. JXL/AVIF출력encoder는추가하지않았다. source입력AVIF와출력AVIF설정항목의지원은별개다.


## F061 pristine RAW snapshot 일관성

export snapshot은 적용된 ACS의 미편집 legacy RAW를 원본에서 scene으로 다시 여는 job이 있으면 기다린다. 필요한 다시 현상이 실패/취소되면 legacy snapshot으로 조용히 대체하지 않는다. 실제 사용자 작업이 있는 legacy Work와 이미 queue에 고정한 과거 snapshot은 재해석하지 않는다. source profile/decoder는 대상 source 또는 같은 Work의 저장 provenance를 사용하며 current canvas/sRGB cache가 원본 입력이 되지 않는다. 기존 suspend/restore의 원본 해제·재열기는 모델 전환 중복 디코딩과 구분한다.


검증 근거: [미편집 RAW 다시 현상](../ui-prototype/evidence/acs-pristine-raw-reopen-20261022/README.md). OFF legacy→ON scene과 실제 native P3 JPEG를 공식 원본1개에서 확인했으며, source-derived patch 평균/ICC/모델 검증을 전체 RAW 색재현 또는 모든 입력 전수검증으로 확대하지 않는다.

### ACS enabled/LUT snapshot

원본접근을await하기전에Work recipe를한번clone하고 SceneWork.chain(recipe)로active settings를컴파일한다. sourceWB는그recipe에서읽는다. 선택카드float bake는SceneWork.operationSettings를사용하며legacy E.operationSettings로enabled를무시하지않는다. 공통scene원본렌더는LUT→후보정→spatial→mask→crop과출력치수를공유하고 최종encoder 직전에target변환/Clip·Map·linear정책을적용한다.

## F050 RAW delta snapshot transport

scene RAW snapshot은 Work를 한 번 복사한 recipe에서 effective typed delta를 결정한다. source.sourceDevelop에는 확정 WB와 rawDelta recipe, source.rawDeltaPayload에는 SHA/길이가 확인된 immutable Blob, source.rawDeltaIdentity에는 연결 원본 identity를 넣는다. settings는 typed 센서 카드를 제외한 RGB 체인이다. SceneWork.assertExport는 source/recipe의 참조 일치·raw 원본·identity·Blob 길이를 검사하며 Worker에서 SHA/finite f32를 다시 검사한다. export-worker가 이 transport를 원본 provider에 전달한다. 후속 Work 변경은 snapshot에 영향을 주지 않는다. pending 추론 중 capture는 기존 WB처럼 확정 후 재시도를 요청한다.

현재 production provider는 연결되지 않은 RAW delta 현상을 RAW_DELTA_BACKEND_UNAVAILABLE로 거부한다. 실제 Worker가 이 오류를 반환하는 작은 fixture 검증과 실제 모델/§26 출력 검증을 구분한다. NR OFF/disable snapshot은 원래 sourceDevelop/WB 경로를 사용한다.

## 공통 작업큐 연결 · 2026-10-23

내보내기 설정창은 작업을 준비하는 UI이고 실행 소유자는 PhotoExportUI adapter다. AppShell의 공유 PhotoWorkQueue와 비모달 큐창을 사용한다. 준비→렌더 단계→저장/ZIP 전달의 같은 job은 큐창 닫기/사진 전환과 독립이다. source 및 recipe 고정은 기존 snapshotExport 계약을 재사용한다. native folder picker는 최초 사용자 gesture에서 호출하고 source capture await 뒤 선택 결과를 소비한다. snapshot/permission/writer/download 오류는 해당 job 상태로 남긴다. LUT는 enqueueLut의 produce/signal/progress 접점으로 같은 job을 쓰되 고정 IO0.5의 scene D.bake(166db14c...)가 로드된 환경은 실제 onProgress 표본 수/AbortSignal과 D.serialize를 연결하고, G 단독처럼 공개모듈이 없으면 사용불가를 표시한다. 기존 legacy SDR cube 의미는 유지한다.

## 저장 source profile 이관과 immutable export snapshot

편집 화면의 profile 호환 이관은 이미 capture한 snapshot의 recipe/원본 File/profile/decoder/WB/NR Blob 참조를 다시 쓰지 않는다. pending 이관 중 새 capture는 확정 후 재시도를 안내하며, 확정 후 capture는 새 source descriptor를 가진다. 이전 snapshot을 현재 다른 profile producer에 보내면 기존 export-worker의 profile/decoder version changed after snapshot guard가 계속 거부한다. 이를 새 profile로 묵시 재라벨하거나 원본/축소 RGB로 fallback하지 않는다.

원문 이관 백업은 기존 catalog의 workProfileBackups map과 새 record의 profileCompatibility.backupIds로 연결된다. JSON catalog 사본에는 이 기록이 포함되지만 별도 RAW delta Blob archive가 추가되는 것은 아니다. 과거 evaluator가 없을 때 과거 룩 그대로의 원본 출력을 약속하지 않는다.
