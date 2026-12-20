# 설계 결정 기록

## F017 · 드래그 표시와 분석의 버전 검사

GPU 실행 도중 다음 입력이 도착해도 같은 보기에서 완료된 프레임은 직전 표시보다 최신일 수 있다. 중앙 표시에만 이 순서를 허용하고, 저장·내보내기와 분석에는 중간 표시를 재사용하지 않는다. 입력 중에도 색 변환과 정밀도 정책을 유지한다. 그래프 경로의 표본 수 제한은 SVG에만 적용하므로 실제 커브 계수와 기존 Work의 회전량은 유지된다.

## D-EDIT-RAW21 · 기본 현상과 사용자 편집 분리

선택한 프로필을 사진의 Work에 기록한다. 설정 변경이나 목록 삭제 뒤에도 편집한 사진을 같은 값으로 내보내기 위해서다. 목록에는 식별자와 표시 정보만 두어 큰 LUT가 localStorage 용량을 소진하지 않게 한다.

DCP는 기존 카메라 변환을 역산하고 두 번째 색상 행렬과 색상표를 우선 사용한다. 촬영 조명에 따른 두 행렬의 보간은 지원하지 않는다. XMP의 지원 보정은 JSPE 연산으로 대응하며 외부 Look 이름만으로 별도 파일을 찾지 않는다. 색공간 메타데이터가 없는 CUBE에는 입출력 sRGB를 가정한다. Adobe 현상 결과와 픽셀 단위 일치를 보장하지 않는다.

## D-EDIT-BC01 — 초기 min-WB Work의 보존 전환

초기 min-wb-v1을 future 형식과 함께 거부하던 EDIT0.6.1의 제한은 정확한 v1→v6 쌍에 한해 대체한다. 초기 소스 d6ec4922와 manual-WB 도입 후0945ceee parent를 현재90b925de와 비교했으며 원본 active/CFA·black/white·WB·행렬의 기초 계약을 `conformance/minwb-profile-basis-v1.json`에 고정했다. 현재 highlight 복구·정밀도 변화는 과거 픽셀 외관과 구분한다.

중립 판정으로 Work를 초기화하는 대안은 사용하지 않는다. 모든 카드/설정·unknown metadata·원본 WB·NR 참조를 보존한 채 새 현상을 준비하고, 원문 JSON hash 백업과 새 record를 같은 CAS transaction에서 확정한다. 강도0·NR OFF도 삭제하지 않는다. 미래 profile·다른 camera/decoder·원본 hash·geometry·NR basis 오류는 기존대로 구체 거부한다. 초기 버전을 임의의 과거 local-highlight 번호로 alias하지 않는다.

첫 열기 실패/취소의 미확정 표면과 로딩 상태는 정리하되 같은 사진의 확정 화면과 원문·undo는 유지한다. selected/version guard 뒤에만 정리해 늦은 오류가 다른 사진을 지우지 않는다. detail 정리 함수가 pending을 쓰므로 조건부 정리를 먼저 하고 error/cancelled·busy=false는 마지막에 확정한다. 검사에서 이 helper를 no-op으로 대체하지 않는다. 작은 CPU·실제 IDB 경계 검증과 원래5039/사용자 File의 실사용 복구는 별도 판정이다.

## D-IO-CATALOG-002 — 실제 자료의 바이너리 TEXT와 모듈 역할 보존

schema1504001 실사용 catalog1은 75,993,088byte이며 raw JSON은84,658,328byte로 기존64MiB 제한을 넘었다. row-byte 예산만96MiB로 조정하고 파일128MiB/50만 행 한도는 유지했다. 실제 TEXT2,029셀은 UTF-8이 아니거나 NUL을 포함했다. 단순 예산 증가로 문자열 손실을 숨기지 않고 typeof/CAST 원 바이트와 text-bytes 태그로 수정했다. 독립 SQLite와94,125행을 JSON 숫자 의미/raw 바이트 범위에서 대조했으며 원 DB를 재수출하거나 변경하지 않았다.

같은 자료에서 print/slideshow5개와 smart6개를 확인했다. 인쇄 모듈을 일반 사진 컬렉션으로 간주하지 않고 원자료로 남기며 smart/system은 정적 참조로 표시한다. lrcat-data는30파일/약1.09GB의 폴더여서 내용 복사/해석을 암시하지 않는 목록 참조를 추가했다. 목록 해시는 content SHA가 아니다. 이 결정의 실사용 범위는 한 snapshot이며 다른 Classic 판본·native·동일 Adobe 렌더링·전체 원본 내용 검증으로 확장하지 않는다.

## D-IO-CATALOG-001 — 외부 원자료와 JSPE 편집 상태 분리

Lightroom DB를 JSPE catalog로 갈아엎거나 Adobe 현상 값을 같은 결과라고 근사 번역하지 않는다. schema1의 안정 asset/annotation/collection과 extensions를 사용해 매핑 가능한 라이브러리 metadata만 추가하고, 원ID·스택/가상사본·현상/마스크·unknown 표/열·sidecar는 출처와 함께 보존한다. 이미 있는 JSPE Work/마킹을 자동 덮어쓰는 대신 source snapshot과 중복 이유를 남긴다.

읽기는 고정 sql.js WASM의 독립 Worker에서 query-only로 수행한다. native DB 도입 없이 실제 SQLite 파일을 읽고 취소할 수 있지만 전체 DB 메모리 로딩이므로 파일/추출량 한도를 명시한다. 원본 .lrcat-data의 동일 실행이나 불명 판본 호환을 약속하지 않는다. sql.js의 파일/메모리 방식은 [공식 프로젝트](https://github.com/sql-js/sql.js)를 따른다. 카탈로그가 원본과 편집 정보를 분리한다는 사용자 모델은 [Adobe 안내](https://helpx.adobe.com/lightroom-classic/desktop/manage-catalogs-and-files/lightroom-catalog-basics.html)와 대조했다. 실제 스키마는 입력 introspection으로 확인하며 [외부 구현의 공개 표 이름](https://github.com/JeremyProffittOrg/lrcat-go/blob/main/schema.go)은 초기 탐색 근거일 뿐 공식 호환 보증이 아니다.

저장 실패 때 기존 문서를 지키도록 importer는 commit 뒤에만 현재 문서를 교체한다. 이미 확정된 뒤 화면/원본 연결이 실패한 경우를 rollback으로 표시하지 않는다. catalog가 수정되면 이전 source SHA의 원자료를 보관하고, 동일 파일 재가져오기는 안정 원ID 참조를 사용한다. 실제 사용자 catalog/version 검증은 별도 입력이 필요한 종료 조건으로 남긴다.

## D-IO-LUT-002 — 큰 LUT 프리셋은 독립 저장 문서로 확정

65³ cube를 포함한 실제 프리셋은 약 19.8M 문자로 localStorage 할당량을 넘겨 저장에 실패했다. recipe를 축약하거나 원본 표를 버리지 않고, 기존 PresetLibrary 직렬화 문서를 전용 IndexedDB 어댑터에 저장한다. 카탈로그에 이 큰 문서를 넣으면 사진별 자동저장과 무관한 프리셋까지 반복 복제하므로 별도 store를 선택했다. 새 recipe/schema를 만들지 않으며 예전 localStorage 원문은 백업으로 남긴다.

성공은 transaction oncomplete이고 실패는 이전 저장본 유지·dirty 상태다. 초기 DB 읽기를 기다려 hydrate 이전 변경의 덮어쓰기를 막는다. DB가 생긴 뒤 구버전 앱의 localStorage 변경은 자동 병합하지 않으며 미래 형식/손상을 초기화하지 않는다. 향후 host 저장으로 교체해도 이 확정/복구 의미를 유지한다. 공개 bake의 진행량과 큐 job 상태는 분리해 격자 평가 100%를 파일 저장 완료로 오인하지 않게 한다.

## D-LIGHTCRAFT-003 — normal fit scratch에서 마지막 카드 입력 재사용

- 2026-10-21 / JSPE-F061 / task `lightcraft-prefix-gpu-20261021`, base D `4a656d0`. LightCraft `d999e38` GpuStages의 source/plan별 결과 재사용을 참고한다. shader/색 수학은 이식하지 않는다.
- 첫 dedicated-copy 방식은 기능이 맞아도27,366,400B가 늘고 fit 지연 이득이 없어 제외했다. `trial-copy-v1`에 소스와 전후 원자료를 보존했다. 비용 증가가 지연 전체의 원인이라는 주장은 하지 않는다.
- 최종 방식은 기존 normal scratch에서 마지막 카드 input을 빌린다. suffix는 다른 buffer에 쓰고 normal miss/비대상 제출·source 교체의 무효화 및 retirement를 따른다. overlay/detail은 제외한다.32MiB는 eligible checkpoint 상한이며 새 할당 예산이 아니다.
- 두 쌍에서 fit8→1, fit/detail 합계384→216, 추적 GPU scratch71,733,824B 전후 동일, copy0 및 출력 hash 일치를 확인했다. fit P95는 혼재하므로 latency 향상 일반화는 UNKNOWN이고 기존16.6ms 실패를 유지한다. GPU callback P95의 작은 관측 차이를 물리 표시 속도나 다른 기기의 보장으로 확대하지 않는다.
- 통합 시 D의 phase9 trace/lane/normal-overlay 분리, phase10 CPU kernel과 C06/LRU를 유지한다. 새 연산/준비 객체의 mutable 전환에는 key·alias 계약 재검토가 필요하다.

## D-CPU-OKLAB-010 — preview 전용 준비 커널과 작업별 scratch

- 날짜2026-10-21, task `acs-phase10-cpu-oklab-kernel-20261021`, JSPE-F061, base ad4b4ad/C. 실제 Worker CPU·allocation sampling에서 보상 dot와 픽셀 임시 배열, 휠-only의 중립 커브·믹서 비용을 확인했다.
- 기존 FP32 보상 수학을 scalar loop와 작업별 scratch로 옮기고 설정 준비를 카드당 한 번 수행한다. 휠-only는 같은 Lab/xL에서 wheel을 계산하며 selection은 일반 경로를 사용한다. 동기 reference/export와 GPU shader는 비교 기준으로 유지한다.
- 단순 f64 대체·보상 제거·허용오차 확대·큰 chunk로 취소 지연을 숨기는 방법은 채택하지 않았다. 기본2048pixel과 global half checkpoint를 유지한다. WASM/SIMD는 이번 변경에 도입하지 않았으며 실제 남은 커브/색 변환 비용과 f32 residual·cbrt 정밀도를 확인하는 후속 판단이 필요하다.
- 수치·성능·메모리의 별도 모집단과 미검증 범위는 [실행 근거](../../ui-prototype/evidence/acs-phase10-cpu-oklab-20261021/README.md)에 기록한다.

## D-LIGHTCRAFT-002 — exposure-only f16 항등 카드 전달

- 날짜2026-10-21, task `lightcraft-neutral-gpu-20261021`, JSPE-F061. LightCraft `d999e38`의 GPU `sample` 함수는 identity geometry에서 source buffer를 전달한다. 이 원리를 JSPE의 이미 저장된 f16 중립 카드에 한정 적용한다.
- 선택: gain1·input/output f16·balance/tone/curves/oklab 없음만 생략한다. source 변환과 나머지 카드의 half checkpoint를 유지하고 plan/reference/recipe를 바꾸지 않는다. f32는 subnormal arithmetic을 raw bits 전달과 같다고 가정하지 않아 제외한다.
- 대안: GPU prefix checkpoint는 활성 카드에도 이득을 줄 수 있지만 추가 버퍼·키·예산·alias 수명이 필요해 이 단위에 섞지 않았다. phase9 input/fit/detail/CPU 취소 스케줄도 변경하지 않았다.
- 효과/한계: 같은 source·24입력의 fit/detail48 render에서7중립+1활성 카드 dispatch384→48, 새 source의 scratch35,856,992→17,927,232B.8활성 대조군은384/35,856,992B로 동일. 이미 할당된 scratch는 중립으로 바꿔도 바로 반환하지 않는다. 원본 RAW/JPEG 전후2쌍의 출력 해시는 같지만 app/GPU 지연은 일관된 개선을 입증하지 못했으며16.6ms 목표는 미달이다.
- 근거: `ui-prototype/evidence/lightcraft-neutral-gpu-20261021/`의 GPU·실제 앱·강제 fallback·paired-comparison. native shader-f16 on/off에서 유한 half63,488개를 변경 전 GPU와 byte-exact 비교했다. backend/기기/새 연산을 확장할 때 항등 조건·storage checkpoint·stale/release를 다시 검증한다.

## D-LIGHTCRAFT-001 — 사진 전환 프레임의 비용 기반 LRU

- 날짜:2026-10-20. JSPE-F001 사진 선택·맞춤 보기·빈 상태 중 프레임 재사용 개선. task `lightcraft-selective-port-20261020` 작업본이며 main 적용과 구분한다.
- 문제: 4개 삽입순 Map은 최근 다시 사용한 사진도 다음 삽입에서 퇴출한다. 완료 pixel 배열의 크기는 계산하지 않는다.
- 선택: LightCraft 고정 SHA `d999e382bafbb5d5c54482fdb1d11f6a63bfdf69`의 `crates/preview/src/lru.rs`를 MIT로 선택 이식한다. get이 순서를 갱신하고 완료 바이트 비용으로 퇴출한다. 기존4개 제한은 pending 작업 수를 제한하기 위해 유지하고, 별도96MiB 완료 배열 예산을 둔다. 최근 항목 하나를 남기는 upstream 정책을 유지해 대형 현재 프레임의 반복 디코드를 피한다.
- 대안·손실: 단순 get-touch만 적용하면 큰 frame 4개의 비용이 계속 누적된다. 반대로 단일 항목도96MiB에서 퇴출하면 같은 사진의 다음 보정에서 다시 디코드할 수 있다.1600px Float32 RAW 프레임은4개가96MiB를 넘으므로3개만 남을 수 있고, 모든 사진 전환 패턴의 cache hit 증가를 보장하지 않는다.
- 계약: pixel/색/recipe/원본 출력은 바꾸지 않는다. Promise/frame 참조를 그대로 반환하고 퇴출 시 배열을 파괴하지 않는다. 늦은 완료·실패는 entry identity를 확인한다. 영속 schema 이관은 없다. 기존 Map 기반 decoded cache만 대체하며 Worker prefix/원본 ROI/디스크 캐시는 별개다.
- 근거·전환 조건: [고정 LRU 구현](../../ui-prototype/evidence/lightcraft-selective-port-20261020/upstream/lru.rs)과 [이식 출처](../../ui-prototype/frame-cache-PROVENANCE.md). 예산을 조절하거나 취소·GPU source 캐시로 확대할 때에는 해당 소비자 수명과 실제 재계산/메모리 비용을 다시 검증한다.

## D012 — 고정 자르기 틀 아래 사진 이동

- 기록일:2026-10-20,Task mobile-crop-pan-20261020,JSPE-F059/관련F022.
- 선택: 내부drag를기존틀x/y이동대신사진offset으로표현한다. zoom중full crop에도사진을이동할수있고SVG틀과출력크기를유지한다. CPU/원본tile/export/mask역좌표도같은이동을해석한다. legacy offset누락은0이다.
- 선택: 현재배율을보존한채회전전사진축에서이동을제한해crop범위가사진밖으로나가지않는다. 영역이사진전체와꼭맞는경우이동여유가없다. 별도의Work/임시사진모델을만들지않는다.
- 선택: 모바일빈사진상태는기존갤러리file input을여는큰native버튼으로연결한다. PC빈안내는유지한다.
- 기반: d29059b의mask/undo기능과정본을보존했다. crop은settings undo제외라는기존계약을유지한다. [근거](../../ui-prototype/evidence/mobile-crop-pan-20261020/README.md).


## D011 — 자르기 핸들 표시 단위와 다중 포인터

- 기록일:2026-10-20,Task mobile-crop-handles-20261020,JSPE-F059/관련F022.
- 관찰: 사용자GalaxyChrome사진과Luna5의UI150/SE·핀치held화면에서흰/검정도형이사진을덮었다. 다른headless표본의DOMbbox검사로는발견되지않았다. normalized1×1 SVG의vector-effect를없앤주입stress도큰stroke가림을만들었다. 실기기원인확정과stress재현을혼동하지않는다.
- 선택: SVG viewBox/표시좌표를CSSpx로맞추고focus drop-shadow를색선으로바꾼다. 사진transform과별개로보이는grip12px/터치44px를유지한다. DOM치수와함께held full-frame pixel가림을검사한다.
- 선택: 두번째손가락에서단일gesture를취소하고거리비율을기존zoom에적용한다. crop box는유지하고잔여한손가락을격리한다. 원본/export/zoom한도는공통계약이다. Histogram위치변경은이수정에포함하지않는다.
- 근거/한계:[모바일 자르기 검증](../../ui-prototype/evidence/mobile-crop-handles-20261020/README.md). 실제Galaxy에서수정본을직접실행한판정은별도다.


## D010 — 모바일 자르기와 공통 반사 좌표

- 기록일:2026-10-20. Task `mobile-crop-20261020`,JSPE-F059/관련JSPE-F022. 웹 검증/preview와main 적용을구분한다.
- 선택: 모바일 crop은하단을접고기존snapshot과SVG를넓은live-view에서사용한다. 우상단은ratio/lock/right90/flip4개다. 바깥터치각도차이×0.5로회전하며아래handle은완료/목록복귀다.
- 선택: 좌우반전은CSS만바꾸지않고optional crop.flipX를공통CPU/mask/tile/export에연결한다. 입력반사후회전의표현을사용하고버튼은각도와crop.x도반사해현재구도를뒤집는다. 누락false와기존crop은동일하다.
- 관찰: Chrome은영역32px밖터치를crop-move로retarget했다. 실제geometry로판별해야바깥회전과이동을구분한다. 완료/취소후같은key는기존visible검사만으로재진입되지않아category가begin을명시호출한다.
- 한계: 모바일4개버튼외수치필드는PC에있다. 새flip을모르는구버전의재현은보장하지않는다. 실기기/Safari/desktopEXE는미검증이다. [근거](../../ui-prototype/evidence/mobile-crop-20261020/README.md).


## D009 — 모바일 스코프와 터치 슬라이더

- 기록일:2026-10-19. worker task `mobile-controls-20261019`,JSPE-F059. main 적용과 구분한다.
- 관찰: 실제 Chrome 터치에서20px 이동 뒤 native range 동작이 비선형 pointer mapping을 덮어써 thumb가 약37px 앞섰다. 마우스에서는 재현되지 않았다. 모바일 CSS18px와 계산8px 불일치도 있었다.
- 선택: native touchstart 기본 동작을 취소하고 기존 pointer/value/역함수를 단일 입력 경로로 사용한다. 계산은 실제 CSS thumb 치수를 읽는다. 저장 EV·중앙 정밀도와 Shift/키보드 계약은 보존한다.
- 선택: 라벨 열과 좌우 여백을 고정한다. 모바일 스코프는 제목/설정 한 줄과 첫 카드만 표시하며 PC 배열을 유지한다. 파형 grid는2 CSS px 단위,표시 gain1.8과 면적 보정을 UI/Worker에 동일 적용한다.
- 한계: 표시용 집계 grid가 굵어져 미세한 파형 구조가 합쳐질 수 있다. 축/채널/전체 입력 sample mass는 유지한다. 실제 Android/Safari 조작감은 에뮬레이션으로 확정하지 않는다. [근거](../../ui-prototype/evidence/mobile-controls-20261019/README.md).


## D008 — 모바일 하단 상태와 JPEG 프리뷰 처리 예산

- 기록일:2026-10-19. 상태:mobile-ui-feedback-20261019 웹 검증/preview 제공, main 적용 판정과 구분.
- 선택: 한 줄 상단·4열12개 카테고리·하단 option/back/collapse/resize를 기존 panel 노드로 구성한다. Waveform 표시 host는 별도로 유지한다. Undo는 EDIT의 실제 optional command/capability/refresh를 사용한다.
- 선택: 원본 JPEG의 working sRGB 읽기 후 기본 보정 전에 ratio/viewport/DPR 크기로 줄인다. 원본 Blob/full-quality export와 canonical zoom/crop ROI는 유지한다. 같은 원본의 uncropped full-view 표면이 계획과 정확히 같을 때만 중복 ROI를 생략한다.
- 이유: full12MP Float32 기본 보정이1/3 설정과 달랐고 같은 크기의 후속 ROI로 작업이 중복됐다. 이전 통과 검사는 작은 proxy/존재/접근 위주여서 실제 buffer·상태 경계를 놓쳤다.
- 손실/한계: 원본 decode/working readback은 full-size일 수 있다. 낮은 해상도에서 미리보기 보정을 하므로 원본 처리 후 축소와 완전한 pixel parity를 약속하지 않는다. Native HDR/Safari/실기기 시간은 별도 검증이 필요하다.
- 전환 조건: 원본 decoder/프리뷰 색 의미·출력 경로 자체를 바꿀 때에는 그 소유권/샘플링/색 계약과 별도 검증을 먼저 정의한다. 근거:[후속 검증](../../ui-prototype/evidence/mobile-ui-feedback-20261019/README.md).

## D007 — 모바일 패널은 동일 편집 노드 이동

- 기록일: 2026-10-19. 상태: JSPE-F059 모바일 웹 구현, main 적용 전.
- 선택: 모바일을 별도 앱/편집 모델로 복제하지 않고 기존 패널을 placeholder를 남겨 이동한다. 기본 14개 필드는 모바일 표시 그룹 2개로 나눈다. 세로 모드에만 적용하며 64rem 경계는 UI 배율의 CSS px 변환에 영향받지 않는다. 단일 갤러리 파일을 기존 사진/원본 공급·출력 경로에 연결하고 필름스트립/일괄 UI는 CSS로 숨긴다.
- 이유: 사진 키·Work·원본/내보내기 snapshot과 기존 이벤트 수명을 보존하고 PC 복귀 시 배치를 복원한다.
- 대안·손실: 별도 DOM/모델은 동기화 대상과 상태 유실 위험을 늘린다. 동일 노드 방식은 viewport 변경 중 시트 close와 floating 복원 수명을 다뤄야 하며, 실제 iOS/Android 웹브라우저 제스처/키보드는 별도 실기기 확인이 필요하다.
- 전환 조건: 네이티브 모바일 앱 또는 별도 편집 모델이 승인되면 저장/좌표/수명 계약과 이관 검증을 먼저 정의한다. 현재 근거: [모바일 evidence](../../ui-prototype/evidence/mobile-ui-20261019/README.md).

이 파일은 기존 동작·사용자 합의의 근거를 정리한 기록이다. 새 구현을 승인하는 문서가 아니다. 변경 시 날짜, 상태, 이유, 대안, 영향, 전환 조건과 증거를 함께 적는다. 상태는 제품 합의와 실제 구현을 구분한다.

## D001 — 기존 작업 프레임의 색 의미 보존

- 기록일: 2026-10-19. 상태: 현재 구현 계약.
- 선택: Float32 RGBA의 RGB는 encoded sRGB ×255이며 음수·255 초과를 허용한다. RAW 선형 RGB16은 이 의미에 맞춰 변환한다.
- 이유: 기존 JPEG 보정·프리셋·CPU/GPU 결과를 유지하면서 실제 RAW와 영역 편집을 연결하기 위함이다.
- 대안·손실: 처음부터 scene-linear 광색역 엔진으로 바꾸면 기존 보정 의미가 달라진다. 현재 방식은 센서 단계 WB/하이라이트 복원과 완전한 RAW 현상 공간을 제공하지 않는다.
- 전환 조건: 새 색 엔진의 명시적 렌더 버전, 과거 작업 유지/전환 정책, 색·HDR·출력 검증을 먼저 정의한다.
- 근거: [색 계약](../data-contracts.md), `ui-prototype/color-engine.js`, `raw-frame.js`.

## D002 — 확대 원본은 RGB16 한 소스에 보관

- 기록일: 2026-10-19. 상태: 공급기 구현 및 통합 기준 ced2c6f.
- 선택: 디코딩 Worker는 전체 RGB16을 샘플 Worker로 소유권 이전한 뒤 종료한다. 영역마다 전체 현상하거나 원본 전체 Float32 사본을 유지하지 않는다.
- 이유: 축소 프레임 CSS 확대에서 복원할 수 없는 원본 디테일을 공급하면서 반복 현상과 메모리 중복을 제한하기 위함이다.
- 대안·손실: 원본 여러 장을 보관하면 재방문이 빠를 수 있지만 메모리가 커진다. 현재 원본1개 정책은 사진 전환 후 재방문 시 다시 현상할 수 있다. 디스크 캐시와 독립이다.
- 보존 조건: sourceId/generation/취소·버퍼 수명, fractional grid/halo, 정수1:1. 예산과 API는 [ROI 계약](../data-contracts.md#3-원본-영역-공급과-렌더-요청)을 따른다.
- 근거: `ui-prototype/evidence/raw-region-20261019/README.md`와 source manifest.

## D003 — 400MB~100GB는 재생성 디스크 캐시 예산

- 기록일: 2026-10-19. 상태: 사용자 선택 확정, 해당 저장 엔진 미구현.
- 선택: 기본400MB·최대100GB는 캐시 상한이다. 원본은 기본 별도, 편집 기록은 자동 정리로 삭제하지 않는다. 단위는 십진 byte를 사용하는 계획이다.
- 이유: 성능용 데이터를 필요에 따라 정리하되 편집 작업과 원본의 보관 책임을 섞지 않기 위함이다.
- 대안·손실: 앱 데이터 전체를 같은 예산으로 제한하는 선택지는 채택하지 않았다. 브라우저 quota 때문에 설정 상한만큼 실제 공간이 항상 확보되지는 않는다.
- 전환 조건: OPFS/IndexedDB 또는 사용자 캐시 폴더, 실제 허용량 표시, 원자적 쓰기·복구·이관·정리 정책을 구현하고 검증한다. 현재 RAM 캐시를 이 기능의 구현으로 보고하지 않는다.
- 근거: 이 채팅의 계획 질문에서 사용자가 `캐시 중심, 원본 별도`를 선택했다. [저장 계약](../data-contracts.md#4-저장이관캐시).

## D004 — 가시 영역 우선과 주변 타일 준비

- 기록일: 2026-10-19. 상태: 웹 미리보기 구현·검증, main 미통합. D001~D003을 대체하지 않는다.
- 문제: 가시 영역만 처리하면 좌우 이동 때 새 보정/원본읽기를 기다리며, 큰 고해상도 출력을 바로 만들면 최초 표시와 메모리가 늘어난다.
- 선택: 가시 밀도/mip를 먼저 고정해 표시하고120ms 후 좌우 각50%의 누락 타일을 준비한다. 기존64MiB 내부 최대16MiB, foreground 이력 보호·unused speculative 우선 퇴출, 부족하면 선처리만 축소한다.
- 대안·손실: 수평2배 완성 출력은 같은 밀도에서 결과/전송 면적 약2배이며 DPR2의128MiB 출력 상한을 넘을 수 있다. 타일도 주변 보정 CPU 비용은 추가되고 준비 전pan은 빨라지지 않는다. 전체 보정 피라미드는6000×4000 Float32에서 약488MiB/단계이며 수정 후 다시 계산해야 해 채택하지 않았다. 원본mip는 기존 지연LRU를 유지한다.
- 계약·호환: 선택적`ViewportRequest.prefetchRegion`과 현재request의`prefetchStats`만 추가한다. 저장 버전/보정 의미는 변경하지 않고 가시1:1·전역mask/crop·필터halo·색 의미를 유지한다. 큰 주변 표시 버퍼는 만들지 않는다. source 세대/설정prefix/격자에 따른 무효화와 취소를 [계약](../data-contracts.md#확대-미리보기와-주변-준비)에 기록한다.
- 반증·한계: 현재visible만 보호하던 초안은 DPR2 역방향pan 원본 읽기가 늘어 폐기했다. foreground 이력 전체 보호로 바꾼 최종 선택DPR2 두 조건은 공간 부족으로0타일을 준비했다. 준비0은 사전 준비 성공이나 DPR2 성능 향상으로 집계하지 않는다.
- 근거: `ui-prototype/evidence/viewport-prefetch-20261019/README.md`, `design.md`, `summary.json`. 5개 스위트78선언 GREEN78/RED0/미검사0, 별도pan 조건 대조12개 GREEN12/RED0/미검사0. 선택JPEG2장·DPR1의 전방 이동 버전당4표본 중앙116.9→66.2ms이며 일반p95/물리scanout/peakRSS 보장이 아니다.
- 전환 조건: 다른 예산·pan 방향 예측·인접mip 선생성·native/GPU 버퍼로 바꿀 때도 동일 가시 품질에서 초기/새 입력 지연·준비hit/waste·역방향pan·취소·총메모리를 비교한다. 품질 저하로 속도를 맞추거나 동일 영역을 중복 보정하지 않는다.

## 새 기록의 최소 항목

`결정 ID / 날짜 / 제품 합의·구현 상태 / 해결할 문제 / 선택 / 대안·손실 / 변경되는 계약 / 호환·이관 / 검증 근거 / 대체되는 결정`을 적는다. 임시 성능 실험은 evidence에 기록하고 채택된 동작만 현재 계약으로 올린다.

## D-EXPORT-001 — 원본 출력과 화면 표시의 분리

- 기록일:2026-10-19. 상태: 실제 출력 구현 제출. main 반영 여부는 통합 기록을 따른다.
- 문제/선택: 표시 canvas나1600px proxy를 최종 파일로 저장하지 않는다. Add/즉시 실행 시 recipe와 원본을 고정하고 native256×256 core를 기존 TileRenderer로 처리한다. 선택 카드까지의 순서·전역 mask/crop/halo와 encoded-sRGB 의미를 유지한다.
- 이유/대안: 전체 Float32 출력은 큰 원본에서 메모리를 늘리고, 전폭 strip은 cache에 타일 열이 들어가지 않으면 행별 반복 계산을 일으킨다. 작은 독립 사진으로 나누면 좌표·filter 경계가 달라진다. 최종 정수 buffer만 전체 크기로 두고 core의 전역 기하를 보존한다.
- 수명: RAW 최초 구현은 preview 원본 소비를 일시 중지하고 파일별 decode/encode/write를 직렬화한다. 공유 원본 lease/coordinator를 새로 구현하지 않는다. 실행 종료/취소 finally에서 preview를 복구한다.
- 호환/손실: 기존 recipe·preview DSP·카탈로그 스키마를 바꾸지 않는다. 현재 출력은 SDR sRGB8/16bit 정수4형식이며 광색역/HDR/JXL/EXR/AVIF encoder는 별도 범위다. 다운로드 전달과 확인된 폴더 쓰기를 다른 상태로 기록한다.
- 검증/전환: export-engine evidence의 전체CPU/core 일치, 독립 codec decode, 실제 JPEG/RAW/대기열 검사를 따른다. native 어댑터는 독점 새 파일 생성·임시파일/rename과 취소를 별도 검증한다.

## D-EXPORT-002 — 출력 변환으로 HDR·광색역 확장

- 기록일:2026-10-19. 상태: 내보내기 구현 제출. D-EXPORT-001의 SDR4형식 출력 범위를 확장하며 원본/core/수명 규칙은 유지한다.
- 선택: 공통 작업공간을 바꾸지 않고 최종 양자화 직전 선형화·대상 색역 변환을 수행한다. SDR P3/Rec2020은 맞는 ICC, HDR은 PNG16 PQ/cICP와EXR 선형 HALF/FLOAT로 표현한다. 표시 밝기와 무관한203nit 기준 백색을 명시한다.
- 이유/대안: 기존 sRGB 정수 양자화 뒤에 HDR/profile 태그만 붙이면 잘린 색/밝기를 보존할 수 없다. 전체 편집/RAW 엔진을 scene-linear로 바꾸면 기존 preset/작업 의미가 변한다. 현재는 출력-only 정책을 선택한다.
- 원본 경계: 새 HDR/WCG JPEG decode는 직접 extended-sRGB Float16을 사용한다. Rec2020 중간 canvas가 P3 원색을 잘라 혼색시키는 실제 probe 뒤 변경했다. byte fallback은 금지한다. RAW의 기존 bounded 현상에서 잃은 데이터는 되살리지 않는다.
- 호환: version1의 color 필드는 선택적이며 누락하면 기존 SDR/sRGB다. EXR용 Float32 출력 buffer는 encoded 작업 Frame과 다른 타입 의미다. native 이식은 RGB/TRC·cICP/ICC·EXR premultiplication/기준 백색을 보존해야 한다.
- 근거: [출력 색 계약](../export-color-contract.md), evidence/export-hdr의 최초 실패/probe/Node·브라우저·독립 decoder 결과. 물리 디스플레이 nits/HDR gain-map 원본의 bit-exact 보존은 검증 범위 밖이다.

## D005 — 웨이브폼 집계 정밀도와 축 표시 범위 분리

- 날짜: 2026-10-19. 상태: 사용자 직접 요청에 따른 구현 제출, main 적용 여부 별도.
- 선택: 8bit 양자화·집계를 유지하고 data 축만 원본 비트 심도의 명목 정수 범위로 환산한다. 원본 심도는 확인된 LibRaw metadata에서 읽는다.
- 이유: 현재 스코프 비용과 집계 결과를 유지하면서14bit 등 원본 기준의 눈금을 제공한다.
- 대안·손실: Float32 직접 집계·센서 raw waveform은 이번 범위에서 구현하지 않는다. 256단계 분석의 소실/클리핑은 그대로이며 축 숫자가 커져도 정밀도가 증가하지 않는다.
- 호환: 기존 data 옵션 저장값을 유지한다. 비트 심도 미확인은255 fallback으로 표시하며 원본 복원으로 오해하지 않도록 차트 설명을 제공한다. 픽셀/보정/집계 캐시에는 영향 없음.
- 근거: `ui-prototype/evidence/source-bitdepth-20261019/README.md`의 실제14bit RAW·CPU/GPU parity·짝 측정. 전체Float32/센서 분석으로 확장하려면 별도 색/범위/성능 계약을 먼저 정의한다.

## D006 — 설정·라이브러리는 비모달 도구창

- 기록일: 2026-10-19. 상태: 웹 구현·검증, main 미통합. 라이브러리의 전용 전체화면 모달 취급을 대체한다.
- 선택: 설정·라이브러리를 스코프와 같은 PanelWindowManager 레이어와 앞뒤 순서로 관리한다. 배경 암전·입력 차단 없이 클릭/포커스로 활성화한다. 설정은 기존 제목줄 이동을 유지한다. 라이브러리는 웹에서만viewport 크기로 생성하고 드래그를 연결하지 않는다.
- 이유: 설정을 띄운 채 편집기를 조작하고, 데스크톱 라이브러리를 나중에 이동 가능한독립 도구창으로 호스팅하기 위함이다. 창의역할과 웹에서의크기/이동 제한을 분리한다.
- 대안·손실: modal의backdrop만 투명하게 해도 배경inert와 포커스 제한은 남으므로 채택하지 않았다. 독립된zIndex만 추가하면 스코프와 앞뒤 순서가 분리되므로 공통 레이어를 사용한다. 웹의라이브러리가 viewport를 채우는 동안 그 아래 편집기는 물리적으로 가려지지만 모달 잠금 상태는 아니다.
- 계약·호환: AppShell의생산 호출자에기존manager를전달한다. 도킹 패널의분리/복귀와 도구창의show/close 수명은 분리하며 설정 초안·저장·라이브러리 선택·원본·렌더 계약은 유지한다. 닫기/포커스·Escape와DOM 창 상태는 [데이터 계약](../data-contracts.md#6-비모달-도구창-상태)에 기록한다. 새 영속 스키마나이관은 없다.
- 근거: `ui-prototype/evidence/tool-windows-20261019/README.md`와`browser-check.json`. 현재구현은웹의창호스팅이며native창·OS별이동/화면복원은검증하지않았다.
- 전환 조건: 데스크톱의창생성·크기·이동·활성화·닫기어댑터를바꿀때비모달입력과다른창/편집상태보존을재검증한다. 내보내기나확인용모달전환은이번요청에포함하지않는다.

## D-ARCH-COMPONENTS-001 — 구성요소 경계

- 날짜: 2026-10-19. 상태: 설계 채택, 구현 전. 당시 제품 버전과 동작은 유지했다.
- 선택 이유: 책임 경계·호환 계약·플랫폼별 포함을 함께 추적하되, 현재 파일을 독점 소유하거나 파이프라인 분리 완료로 간주하지 않는다.
- 후속 추출 전 producer/consumer·CJS/browser/Worker/ESM loader·정적 route와 실제 desktop pin/조립 manifest를 함께 검증한다. 이번 문서 반영은 추출 착수가 아니다.
- 정본: [구성요소 경계와 독립 버전 관리](../components.md).


## F022 — 전체 보정 스냅샷 표시와 명시적 cover crop

- 날짜: 2026-10-19. IMAGE 구현 제출, main 적용 별도.
- 원인: 기존 회전-only crop은 원본 크기의 raster로 먼저 잘랐고, crop-only 입력도 일반 렌더와 별도 crop 렌더를 반복했다.
- 선택: 현재 카드 crop 이전의 보정 스냅샷을 CSS로 변환한다. 최종 기하는 사진 중심 최소 cover 배율과 기존 crop 사각형으로 정의한다. 오버레이 이외의 중간 사각 클립을 제거한다.
- 호환: 새 조절에 fit:'cover'를 기록하고 과거 필드 누락 recipe는 그대로 렌더한다. crop-only 렌더 지연 옵션은 다른 편집/undo 정책을 변경하지 않는다. snapshot은 표시 전용이며 원본 export는 공통 타일 기하를 사용한다.
- 비용: 첫 진입에 스냅샷 생성과 한 Worker/버퍼가 필요하다. 회전 보간은 조작 중 브라우저 표시 보간이며 최종 CPU/native 샘플 규칙과 화면상 미세 차이가 있을 수 있다. 조작 중 매 입력마다 최종 raster를 생성하지 않는다.
- 근거: crop-interaction-20261019의 기하/픽셀/브라우저 검사와 전후 시간·요청 횟수. 신규 기하는 optional mode로 분리했으므로 기존 렌더 캐시를 전면 무효화하지 않으며 recipe 필드가 캐시 비교에 참여한다. 실제 처리 revision/분야별 버전 조합은 제품 판본 발급 시 고정한다.

## JSPE-F060 — 설정 차분 이력과 비가역 경계

- 날짜: 2026-10-19. 상태: undo-settings-20261019 작업본 구현·검증, main 미통합. 기능명은 설정 되돌리기다.
- 선택: 전역 세션의 photoId/Work/step identity와 허용 보정단위의 before/after 차분을최대100전 보관한다. 같은단위의300ms미만 연속변경만축약하고 새포인터/포커스/선택·생성물·비기록명령에서묶음을마감한다. undo는선택을옮기지않고원래대상을복원하며다른사진이면힌트로알린다.
- 이유: 설정전체/Work스냅샷은뒤에바꾼crop/viewport/UI나큰LUT·프레임을되돌리거나복제할수있다. 구조명령도같이되돌리면카드합치기/삭제를간접취소한다. 허용차분만복원하고죽은identity의이력을버린다. 전체스냅샷·외부저장rollback·redo는채택하지않았다.
- 손실: offscreen카드/사진undo는현재선택이그대로여서라이브뷰가즉시바뀌지않을수있다. 명명/editKinds는기존초기화처럼유지한다. 100은전이개수상한이며미래의대형마스크데이터바이트예산은별도설계가필요하다. 모바일50은이번구현이아니다.
- 계약: Work/settings·카탈로그영속schema·IMAGE픽셀의미는유지한다. UI/APP의Ctrl+Z·편집메뉴와분리문서cleanup이EDIT명령을호출한다. 큰현상/출력·LUT표·카드operations복사를이력에넣지않고생성preset/LUT는존속한다. API/호출자와검증정본은data-contracts/project-architecture 및 ui-prototype/evidence/undo-settings-20261019/README.md다.
- 영향/후속: EDIT의기능확장과UI/APP의작은명령/입력연결이므로minor변경안을제출한다. IMAGE/RENDER/IO의처리·저장버전증가는제안하지않는다. 실제제품번호발급·main통합·nativepin/재조립은후속 검증 범위다.

## JSPE-F021 사진 전체 마스크와 정규화

PC 우측 큐에서 부모 생성=새 Work 카드1, 서브=0을 택한다. maskScope 빈 카드는 알파0으로 남겨 마스크 삭제가 전역 보정으로 바뀌지 않게 하고 파라미터 undo를 허용한다. 사진 전체 정규 좌표와 누적 crop 기하를 분리해 preview 축소·확대·ROI·export가 같은 영역을 계산한다. 구형 마스크는 입력 stage 좌표를 유지하며 새로 복제할 때만 affine 변환한다. raster 브러시 대신 획 vector/segment grid를 사용해 원본 frame의 매 획 복제를 피한다. AI5종은 모델 미연결이며 가짜 결과를 만들지 않는다.

강도는 각 도구 효과량에 적용한다. 최종 결과 blend 방식은 대비50/200을 대비100/100으로 정확히 환산할 수 없는 clipping/비선형 사례가 있어 쓰지 않는다. scalar는 자체 단위, curve는 중립 편차, wheel/mixer는 효과량, LUT는 identity 혼합으로 정의하면 정규화 전후 같은 effective settings를 사용할 수 있다. pivot/hue/balance/range/좌표와 LUT 표 자체는 곱하지 않는다. 범위를 넘는 환산을 잘라 근사하는 대신 원자적으로 거부한다. 의미를 모르는 미래 효과도 이 규칙에 임의로 추가하지 않는다.

저장 envelope는 구형 프리셋의 version2와 새 기능의 version3/processing mask-v2를 구분한다. 기존v2 데이터 읽기와 불변성을 유지하면서 구형 엔진이 새 마스크를 무시한 채 성공으로 여는 것을 막는다. 카탈로그 schema1과 제품 판본 발급은 별개다. F060 미통합 overlay14개는 이 작업의 보존 의존성이고 F021 추가 차분/검증/고정 snapshot을 별도로 제출한다. 작업본 구현을 main/EXE 반영으로 선언하지 않는다.

## JSPE-F021 빈 부모 구성과 JSPE-F009 삭제 확인

새 마스크를 구체 형상으로 먼저 만들던 흐름은 서브 추가와 같은 조작처럼 보였다. 상단은 알파0인 group 부모, 각 부모 행 오른쪽의 ＋/−는 서브 종류 메뉴로 나눠 소유 관계를 조작 위치에 둔다. 기존 primitive 부모는 이관하지 않으며 같은 children FIFO를 사용한다. 가장 최근 서브는 과거 전체 누적 알파에 적용하며 모드별 재정렬·새 순서 UI는 추가하지 않는다.

작업 ×의 일반 클릭은 대상 이름이 있는 확인창, Shift+클릭은 같은 삭제 명령의 빠른 경로다. 임시 참조를 identity로 재확인해 다른 사진·교체된 Work의 같은 숫자ID를 지우지 않는다. 마지막 중립 카드/선택 복구와 undo 대상 제외·prune는 유지한다. 이 변경은 mask-v2/preset v3·원본 좌표·effect amount의 의미를 바꾸지 않는다.


## D013 — 모바일 상단 분석 순환

작업 ×의 일반 클릭은 대상 이름이 있는 확인창, Shift+클릭은 같은 삭제 명령의 빠른 경로다. 임시 참조를 identity로 재확인해 다른 사진·교체된 Work의 같은 숫자ID를 지우지 않는다. 마지막 중립 카드/선택 복구와 undo 대상 제외·prune는 유지한다. 이 변경은 mask-v2/preset v3·원본 좌표·effect amount의 의미를 바꾸지 않는다.

## JSPE-F046 원본 준비와 보정 수명 분리

기록2026-10-20, 고정37a8cf8 이후 desktop 작업본. 기존 source open과 base/GPU 보정이 직렬로 이어지던 흐름에서 독립된 준비를 중첩한다. 준비는 원본 수명에 속하고 render version은 보정/최종 표시 수명에 속한다. 현재 태스크 한 건과 기존 client epoch를 사용하며 foreground가 오류를 소비하고 후속 재시도한다. 복수 decoder·새 Frame 저장 형식·원본 pixels 재해석이나 별도 사진별 click priming은 추가하지 않는다.

전체 wide→sRGB 1:1 draw로 readback을 없애는 후보는 opaque 품질이 일치했어도 실제 큰 JPEG에서 비용이 mip 단계로 밀리고 peak memory가 늘어 폐기했다. 작은 Float16 복사 미세 조정도 병목에 비해 이득이 작아 채택하지 않았다. 작업 순서 중첩은 픽셀 연산을 유지하고 기존 F027 gallery reuse를 보호하는 범위에서 선택했다. 큰 source conversion 메모리는 해결한 것으로 주장하지 않는다. 근거·폐기 후보·동일 조건 비교와 취소/실패 검사는 `desktop-prototype/evidence/desktop-after-completed-batch-20261020/`에서 분리한다.

## JSPE-F061 phase1 · 기본 설정과 처리 모델 분리

C/de3c2b551cb966120c05e43edd3f45f238bf5101을 고정해 Work/프레임 계약과 gate부터 연결했다. checkbox ON을 현재 이미지의 새 색과학 실행으로 표현하지 않는다. 실제 source→DWG/도구/display/export consumer가 없으므로 옵션은 새 Work 요청 기본값만 저장하고, 열린 Work는 유지하며 scene 생성/실행은 이유와 함께 거부한다. backend precision과 tool model을 독립시켜 f16 부재를 legacy 색 의미로의 자동 전환 사유로 쓰지 않는다.

공통 계약은 ColorEngine.processing facade에 둔다. 기존 source loaders를 일괄 새 모듈로 바꾸거나 device/IPC/readback 경계를 추가하지 않고 실제 소비자에 gate를 붙이기 위한 선택이다. 프레임 metadata는 buffer를 공유하는 tag이고 conversion이 아니다. 세대/profile/decoder가 달라지면 캐시는 분리하되 큰 메타데이터를 모든 타일 key에 넣지 않고 짧은 epoch를 사용한다.

기본 OFF의 기존 사용자 데이터를 불필요하게 새 preset 포맷으로 만들지 않는다. legacy 전용 라이브러리는 중복 legacy 태그를 생략해 기존 v2/v3(mask-v2)와 읽기 의미를 유지한다. scene 메타데이터만 v4/colorModelVersion1로 구 reader의 명시적 거부를 보장한다. processing:'mask-v2'를 색 모델로 재사용하지 않는다. 새 tool-model의 실제 수치/precision/WB/profile 및 scene18%/+1EV reference는 후속 단계다. 현재 legacy encoded18%/+1EV 회귀를 scene 구현 성공으로 세지 않는다.


## F061 phase2 — unpack metadata와 signed Float AHD source 분리

- 기준9ed74a8/제품D, IMAGE0.2.0 구현 제출. 공개 Work gate는 유지한다.
- 실제 deployed WASM rawImageData는 센서 ushort를 제공했지만 cblack를 노출하지 않았다. 기술리드 P2-BL01에 따라 metadata의 전체 cblack만 추가한 별도 WASM을 고정 source/compiler로 빌드했다. clipped 무보간 결과로 black을 추정하지 않는다. legacy vendor를 교체하지 않아 기존 source 재현 경계를 보존한다.
- 기존 AHD 방향 선택 구조를 FP32로 분리하고 bounded RGB16/Lab LUT를 제거했다. camera rgb_cam과 DWG 행렬을 합성하여 unclipped 입력에서 변환한다. CPU 참조와 production WebGPU를 구분한다.
- source 저장은 half RNE 기본, 범위초과는 캐스팅 전에 원 f32 유지다. 영역 합산과 RAW stage는 민감한 FP32 경계다. 원본+프로필/decoder/정책 generation으로 재생성하며 half→f32를 복구로 부르지 않는다.
- 계수/정밀도/black/margin/CFA·cancel/stale·legacy의 선택 검증과 실측 범위는 phase2 evidence에 보존한다. source/module 준비가 공개 Work/도구 전수/출력 완료를 뜻하지 않는다.
## F061 phase3: 전역 gate 대신 실행 가능한 소비자만 연결

새 `SceneWork` 소비자는 지원 RAW의 neutral/exposure 카드와 scale1 표시, sRGB PNG Clip만 연다. ColorEngine의 legacy 전역 gate는 그대로 둔다. 아직 구현하지 않은 curve/mask/crop/LUT·preset·다른 출력에 scene 숫자가 흘러가면서 그럴듯한 결과를 만드는 것을 막기 위한 선택이다.

preview는 half storage/gain과 필요한 f32 구간을 유지하고 저장 경계는 명시적 RNE로 고정한다. 실제 GPU `pack2x16float`가 같은 입력의 CPU RNE보다1 ULP 작았던 초기 실패와 수정 뒤 비교를 phase3 근거에 보존한다. export는 원본 f32 재현상과 f32 노출·행렬 경로를 선택하여 preview 양자화를 상속하지 않는다. 향후 생산 export의 추가 혼합 정밀도 도구는 새 checkpoint/오차 검증이 필요하다.

CPU fallback의 독립 fit/detail/analysis 작업은 서로 취소하지 않는다. 하나의 Worker와 소비자별 최신 대기1개로 제한한다. global latest 하나로 묶은 초기 구현에서는 분석 요청이 확대 결과를 버리는 문제가 재현됐다. 동일 소비자의 오래된 요청만 버리는 회귀 검사를 추가했다.


## F061 phase4 — log anchors, continuous toe, analytic precision bound

- Fixed base abbf995/productF,IMAGE0.3.0 submission. Research section12 replaces the earlier abstract asinh candidate with scene-tone-anchors-v1. No legacy gamma curve or clamped sampleCurve is reused.
- Exposure-only cards retain exposure-half-checkpoints-v1 byte behavior. Active tone uses f32 exposure→tone→card-end checkpoint. Pivot-only edits bypass tone.
- Precision selection uses the extrema of the piecewise cubic log-gain and toe,with a declared rounding reserve. Coefficients/bounds are cached by settings and maximum; no source rescan/upload on warm edits. Conservative promotion can choose f32 even when a particular image would fit half.
- Reference tests use independent Hermite basis math,not the production coefficient evaluator. GPU f32 error and half checkpoint quantization are reported separately. Skin-like swatches are synthetic; no real portrait or physical HDR certification is inferred.
- The module/UI/history/PNG paths are one submission. Other scene tools and source/output support are not expanded.


## F061 phase5 — relative CAT16 instead of source WB reinterpretation

- Research section13 fixes the creative u′v′ mapping and D65→target CAT16 direction. This enables existing temperature/tint cards without relabeling slider values as Kelvin or modifying RAW as-shot/profile identity.
- Balance is linear but does not generally commute with luminance-dependent tone. A nonzero balance card uses one f32 block before its checkpoint;zero balance retains prior exact paths.
- f32 matrix infinity norm precedes exposure/tone analytic bounds. Conservative promotion is allowed; sampling pixels is not a safety proof.
- Independent oracle solves XYZ/cone linear systems by pivoted elimination rather than reusing production prepared matrices. Actual original PNG recipe and one specified RAW validate the connected path;441 synthetic combinations do not establish camera/device coverage.


## F061 phase6 — separate DI RGB and luma curves

- Research section 14 fixes scene-di-rgb-luma-curves-v1. Master and luma remain distinct. Missing luma uses a diagonal without changing legacy defaultCurve.
- The continuous DI join and divided-difference factorization prevent small-Y cancellation and black-lift divergence without an epsilon denominator. Identity skips E/D and preserves H checkpoints.
- Bounds use polynomial extrema and derivatives, including intermediate FP32 ranges. A flat final curve cannot justify an overflowing DI input; conservative promotion or rejection is explicit.
- Fixed WGSL and 5120-byte coefficient buffers permit point dragging without shader compilation or RAW redevelopment. The plotted sampler and DI label match processing; only scene plots omit the legacy input histogram.
- Independent Hermite-basis and derivative-integration tests keep the oracle separate from production coefficients. One ARW, synthetic patches and the new PNG recipe are bounded evidence, not camera, hardware, skin or HDR certification.


## F061 phase7 — shared Oklab stage and selection

- Section15 fixes scene-oklab-color-v1: one shared global/advanced/mixer pass, with mixer selection after advanced curves. Source WB/profile and legacy HSL math stay separate.
- Neutral effects skip conversion, including range/blend/model-only changes. Periodic hue tangents use an explicit SceneCurves option so DI defaults remain intact.
- Strong-chroma HDR exposed small-channel errors from intermediate root and inverse cancellation. FMA alone and no-hue reconstruction removal alone were insufficient. FP32 hi/lo residuals through dot/root/cube and inverse sums meet the unchanged test budget; no f64 pixel path or tolerance expansion was introduced.
- Zero hue rotation scales original a/b directly. The same mathematical adjustment avoids unnecessary polar reconstruction. Raw-weight adjustment sums divide once by the common denominator, preserving nonnegative chroma gain at the -100 boundary.
- Analytic matrix/curve/gain bounds decide half/f32 storage. Source scans and sampled-pixel safety estimates are not introduced on control movement.
- The Oklab selection overlay shares actual alpha and source buffers, but remains outside stored Work and export. Device-loss fallback and stale-state checks are tested separately from numerical math.

- A zero-valued advanced selection knot exposed a -7.45e-9 interpolation undershoot. The Oklab sampler enforces its declared0..1 result range to prevent negative chroma from roundoff. Working RGB/LMS and DI curve math remain unclamped; evidence proves the guard is inactive for the retained PNG recipe.


## F061 phase8 — independent wheels inside the existing Oklab pass

- Section16 fixes scene-oklab-wheels-v1. Local masks overlap without renormalization, so neutral optional wheels do not affect existing results. Region selection uses initial Oklab lightness, while composition uses post-mixer Lab.
- All-neutral wheels reuse J prepared data and execution. Active vectors/thresholds are cached and appended to the existing color buffer, with no additional image pass or RGB roundtrip.
- Scene a/b inputs derive hue/strength, with a circular domain and remembered hue at zero. Legacy RGB helper semantics remain separate.
- P7-NUM01 checks actual production helpers and output with runtime buffers once per generation. Only Oklab capability is disabled on a probe rejection; CPU uses the same recipe. Timeout and device-loss state cannot be overwritten by a late successful result.
- Functional checks and matched end-to-end performance budgets are reported separately. J integration P95≈43.93ms is historical context, not interchangeable with a new worker benchmark. Broad scheduling redesign and platform expansion are outside this card.

## F061 phase9 — 측정된 지연과 취소 경계

같은 version trace로 확인하기 전 rAF나 CPU 수학을 지배 병목으로 확정하지 않았다. 즉시 MessageChannel wake 후보는 두 교차 실행에서 전체 지연을 늘려 폐기했다. 기존 rAF·job.done·다음 paint opportunity는 유지한다. GPU 시간과 서로 다른 P95를 빼서 만든 CPU 비용을 보고하지 않는다.

연속 입력에서는 stale 게시 방지만으로 계산 제출을 줄이지 못했다. fit/detail active1+latest pending1과 완료 수명으로 중간 작업을 대체한다. CPU는 긴 카드 실행 도중 새 입력을 받도록 cooperative checkpoint를 넣고, 요청하지 않은 분석을 APP 경로에서 미룬다. 카드 수학·half 저장 경계를 바꾸는 커널 최적화는 별도 IMAGE 검토 대상으로 남긴다.

선택 영역과 분석의 공유 자원을 검사해 CPU token 소실과 GPU normal scratch 덮기를 각각 재현했다. 정상 분석 캐시/출력은 selection과 수명을 구분한다. GPU는 원본을 추가 업로드하지 않고 bounded overlay scratch 비용을 부담한다. 숫자/PNG·실제 UI·loss/취소 회귀를 같은 단계 근거로 기록한다.

phase9의 게시 수명은 marker만의 검사가 아니다. fit/detail·selection은 front/back canvas를 분리해 화면 밖 back에 렌더하고, queue 완료와 current 검사 뒤 front로 교체한다. GPU 완료 callback을 고의로 지연한 회귀에서 기존 attached canvas 재사용은 stale 결과가 실제 픽셀을 바꾸었고, 새 경로는 이미 승인된 front를 보존했다. fit4/detail2/selection2로 최대8개 configured surface를 사용하며 source 버퍼를 복제하지 않는다. surfaceCount와 scratch byte를 분리 보고한다. 이 추가 surface/DOM 비용은 성능 이득으로 숨기지 않는다.

## 2026-10-21 — F061 SDR Map의 고정 local MINDE와 소비자 경계

첫 Map은 [W3C CSS Color4 2026-10-20 CRD §14.2.2](https://www.w3.org/TR/2026/CRD-css-color-4-20261020/#binsearch)의 상대 색역 축소를 사용한다. sRGB 전용 cusp 근사를 다른 target에 적용하지 않고 요청의 target 행렬을 사용한다. 기존 compensated Oklab 수학을 재사용하며 pixel search를 f64 색보정으로 대체하지 않는다. search의 chroma/threshold 계산은 JS Number이고 기존 변환은 FP32 보상 경계를 유지한다. 독립 double reference와 search 구조 참조를 분리해 변환 오차와 분기 차이를 구별한다.

target 내 exact bypass는 원래 Clip 출력의 숫자를 보존하기 위한 제품 규칙이다. 밖의 색만 L/h를 고정해 줄이며 L endpoint는 흑/백으로 제한하므로 사진 전체의 최적 지각 압축·HDR tone mapping으로 설명하지 않는다. 불수렴은 오류이며 Clip을 Map 성공으로 숨기지 않는다. IO의 matrix/TRC/ICC/PNG 구현은 그대로 소비한다. 독립 모듈 검증만으로 제품 Map gate를 열지 않고 실제 파일/취소/저장 검증을 별도로 요구한다.


## F061 EDIT-1: 기존 카탈로그에 순수 Work 레시피 저장

imageWork Map만으로는 페이지 종료 뒤 모델과 편집 그래프가 사라진다. 기존 카탈로그의 extensions가 unknown JSON과 revision CAS를 이미 제공하므로 별도 DB/Work localStorage 대신 assetId별 record를 그 문서에 저장한다. 원본·마킹·Work가 같은 asset registry를 참조하며 내보낸 카탈로그 사본에도 포함된다.

실행 validator로 저장을 검증하면 future 모델이나 현재 미지원 연산을 잃는다. 구조/source 저장 validator와 현재 모델 실행 gate를 분리하고 읽기 전용 보존을 선택했다. 렌더 가능한 GPU 자원은 영속 Work 정본이 아니며 원본 재연결 후 새로 만든다. 저장 실패 후 재시도는 최신 편집 revision까지 저장해야 완료로 표시한다. 기존 legacy missing-model 의미·scene 수학·미지원 연산 gate는 유지한다.

## 2026-10-21 — source WB의 확정 후 commit

원본WB는카드CAT16뒤의색변환이아니라센서normalization다음의현상입력이다. recipe를Work수준에놓고per-card설정/일반preset과분리한다. as-shot은기존계산식을보존하며수동WB로왕복시키지않는다. picker는카메라행렬의neutral방향n과원본CFA중앙값q를사용하여n/q를구한다.

기존source를먼저폐기하면실패/취소때이전Work와화면의정합성을회복할수없다. 후보provider를하나만유지하고완료후교체하며일시적으로기존RGB와새현상buffer가함께있을수있다. 원본재현상을없앴다고주장하지않고실제메모리/시간을별도측정한다. undo대기중새카드편집도검사하여오래된undo가새이력을제거하지않게한다. 기존카탈로그의opaque JSON보존을유지하기위해WB저장정규화는알려진model/version에만적용한다.

## D-UI-STATUS-001 — 기존 정보줄에서 저장·로드 수명 표시

2026-10-22, F007/F061의 호환 UI 수정. 사진 위 상시 작업 패널 대신 기존 고정 높이 정보줄과 명시적으로 여는 작업 메뉴를 사용한다. 정상 파일 열기를 저장 성공으로 표시하지 않기 위해 UI-only 편집 사진 집합만 두고 실제 dirty/revision/렌더 수명을 재사용한다. 저장·로드 메시지를 합쳐 표시하며 별도 상태기계·저장 schema·색수학 변경은 하지 않는다. 실패/재시도/연결/사본은 숨겨 없애지 않는다. 기준 J e1e6a47, 검증은 `ui-prototype/evidence/liveview-status-20261022`다.

## F061 EDIT: 순서를 유지한 scene 그룹과 제한된 구조 undo

scene 합치기는 기존 operations tree의 자식 순서와 부모 보정을 보존하는 방식으로 구현한다. 그룹을 평탄한 슬라이더 값 하나로 합산하거나 화면을 raster/LUT로 굽지 않는다. 분리는 부모의 추가 보정을 버리지 않도록 중립 부모까지 별도 카드로 남긴다.

구조 undo는 명령이 교체한 steps/activeId/nextId 참조를 저장한다. 모든 Work/GPU/File/LUT를 매번 깊게 복제하지 않는다. 추적하지 않는 topology 변경 뒤 오래된 구조를 되살리지 않도록 invalidate하며 이전 F060의 설정 patch 의미는 유지한다. scene luma 환산은 중립 x와 optional key를 보존한다. 평가 지원이 없는 mask/effect는 UI만 먼저 열지 않는다.


## 외부 LUT 확정 §25와 EDIT 상태 단위

사용자는 외부 LUT 노드 내부의 명시 입력변환→domain 제한·LUT→출력에서 DWG 복귀→후보정 순서를 확정했다. 범위 제한 손실을 수용하며 외삽/우회근사/변화량 이식/선행 보정/최종 위치·한 개 강제는 채택하지 않는다. 이후 후보정이 새 넓은 색역/밝기를 만들 수 있어 제한 이력은 영구 최대 색역이나 실제 손실 검출의 주장이 아니다. Rec.709의 특정 transfer/range/reference를 이름만으로 추정하는 결정은 아니다.

EDIT는 노드 사용 상태를 Work compile에 두어 LUT와 후보정을 한 카드로 함께 우회한다. 기존 raw scalar 키에 미지원 enabled를 넣지 않는다. 새 상태를 구버전이 무시하고 실행하는 위험 때문에 Work record2와 preset5 reader gate를 추가했다. 원본/descriptor의 unknown JSON을 clipboard에서 누락시키지 않고 snapshot recipe를 한 번 복제해 편집과 분리한다.

강도0/마스크0의 실제 실행·혼합은 생산자의 공개 정책을 따른다. UI는 알려진 정책 보고만 표시하고 누락은 unavailable로 남긴다. 해당 producer를 연결하지 않은 adapter 검사는 실제 LUT 처리·§25 완료 근거가 아니다. 이미 고정된 commands 제출은 불변이며 별도 후속 차분을 제출한다.

## JSPE-F059 mobile scope cycle

- 기록일:2026-10-20. Task mobile-scope-cycle-20261020,JSPE-F059.
- 선택: 기존 히스토그램과 독립적인 상단 scopeMode를 두고 공통 scope 그리기를 재사용한다. 하단 scopes 배열을 임시 교체하면 PC 복원과 GPU 소유권에 영향을 주므로 상단 canvas를 별도로 둔다.
- 선택: waveform/vectorscope는128px 높이로 표시해 기존 축/분포를 읽을 공간을 확보한다. 새로운 분석 수학이나 영속 Work 필드는 추가하지 않는다.
- 한계: Chrome 터치 에뮬레이션과 GPU 분기 callback 검증이다. 실제 Galaxy Chrome 및 실제 GPU 장치 검증은 별도다.

## 2026-10-22 · F023 값축과 경계 점유율 구획 분리 회수

기존 y2..10의 상한 점유율 선은 y12의 100% 눈금 위에 있어 추가 밝기 값처럼 보였고 라벨도 겹쳤다. 최신 고정 main의 ablation에서 선·설명만 제거했을 때 축 밖 잉크와 겹침이 사라지고 값 영역·집계가 유지됨을 확인했다. 원래 값을 clamp하지 않고 점유율을 축 아래 독립 구획으로 옮긴다. 모바일 상단 보조 canvas와 하단 CPU/GPU 스코프에 동일 기하를 적용한다. Persistent/curve histogram의 선정 표본에서는 같은 축외 도형을 재현하지 못했으며 legacy float bin 범위 밖 집계 의미는 별도 관찰로 보존한다. [검증 근거](../../ui-prototype/evidence/mobile-scope-recovery-20261022/README.md).


## F030 HDR·광색역 시각 자가진단 · 2026-10-22

자가진단은 API 존재만으로 열지 않는다. HDR의 두 단계는 SDR 백색 초과값을 보존해야 하며 WCG의 두 색은 P3에서 다르되 sRGB 변환에서 같아져야 한다. 해당 probe나 표시 능력 신호가 없으면 사용 불가로 처리한다. 자동 정답과 에뮬레이션은 기능 검증에만 사용하고 물리 시각 판별 성공으로 취급하지 않는다.

[구현·검증과 한계](../../ui-prototype/evidence/display-diagnostic-20261022/README.md).

## D-UI-PROPERTIES-001 — 기존 기록/메뉴를 재사용하는 속성 표시

2026-10-22, F012/F013/F023/F035/F061의 호환 UI 기능. 날짜는 optional properties v1로 두고 레시피 envelope를 올리거나 source file 날짜로 이관하지 않는다. 편집 undo에는 날짜도 기록하며 선택/프리뷰는 날짜를 바꾸지 않는다. 모델 경계와 LUT 명시 IO를 분리해 화면/원본/출력의 혼동을 막는다. 기존 popup 한 개와 scope 설정 메뉴/PanelWindows 명령을 재사용하며 모바일 graph context만 capture로 우선시해 기존 touch hit testing은 보존한다. 기준 e42a1b1, 검증과 제한은 evidence/context-properties-display-diagnostic-20261022다.

## 2026-10-22 미편집 RAW는 적용된 ACS로 원본을 다시 현상

사용자는 이전 OFF 상태로 RAW를 가져왔지만 실제 작업이 없었다고 확정했다. 자동 기본 Work의 생성/저장은 사용자 작업과 다르므로 미편집 RAW는 ACS 적용/선택/재연결 시 원본 scene producer로 다시 연다. 이미 보정·마스크·LUT·그룹·명령이 있는 Work는 자동 변환하지 않는다. 단순 undo0/시각적 중립은 판별 기준이 아니다.

새 작업 의도를 영속 metadata로 남기고, 과거 자료는 정확한 factory 구조/저장 envelope와 명령 흔적을 대조하는 보수적 예외로 지원한다. 원본 File에서 별도 source를 준비한 뒤 확정하여 실패·취소에 기존 Work를 보존한다. 기존 RGB 재인코딩/모델 이름 교체·새 승인회의·raw 색 수학 변경은 필요하지 않다. 저장 실패는 실제 source 성공과 구분해 기존 retry 계약에 남긴다.

## 2026-10-22 ACS 기본값은 missing ON, explicit OFF 보존

사용자 신규 요청으로 이전 미설정 OFF 기본 규칙을 ON으로 대체했다. boolean false 저장은 사용자 선택이므로 유지한다. checkbox label만 고치지 않고 초기화·reader·restore·draft fill/apply를 같은 의미로 맞춘다. 저장 데이터나 Work 모델의 누락을 무조건 scene으로 바꾸는 이관은 하지 않는다.

새 JPEG도 scene File 공급자가 있으므로 오래된 RAW전용入口 거부는 제거했다. 이미 편집한 Work는 보존하고 미편집 RAW의 원본 재현상은0.5.1 고정 구현/검증을 재사용한다. 색 수학/precision 변경이나 기존 원본 ARW 반복 실행은 필요하지 않았다.

### §25 LUT 선행·DWG 후보정 결합

외부 LUT의domain 제한을수용하고기존카드안에서LUT→DWG→후보정을실행한다. IO의고정math/수정mix1, EDIT의enabled/state/reader guard를재사용했다. IMAGE의마스크/공간/기하와float-bake/원본출력을같은kernel로연결했다. 별도변환카드·최종위치강제·새bypass필드·픽셀손실추정은추가하지않는다. 합성/실제작은raster출력 근거는 ui-prototype/evidence/acs-lut-integration-20261022 에있으며 대형ARW보류검사를대체하지않는다.

## 2026-10-23 F050 RAW delta를 typed 카드와 immutable payload로 분리

사용자 확정에 따라 RAW 파일 교체 대신 같은 원본의 WB 이전 normalized sensor delta를 저장한다. 일반 RGB settings에 바이너리를 넣으면 처리 단계·JSON 저장·undo·snapshot의 소유권이 섞이므로 최상위 typed 카드 하나와 기존 documents adapter의 content-addressed Blob으로 분리했다. sourceDevelop은 원본 요청 transport이며 NR 설정의 중복 정본을 만들지 않는다. 여러 NR 결과의 누적은 정의하지 않고 새 추론 성공 시 기존 카드 참조를 교체한다.

새 format을 구형 reader가 중립 RGB로 실행하지 않도록 Work record3을 사용한다. NR OFF는 덧셈0이나 재구성 없이 기존 경로, WB 변경은 고정 delta 재사용, strength 변경은3.1 sigma 새 추론이다. undo/export와의 경합으로 payload를 잃지 않도록 자동 GC를 두지 않고256MiB 단건/512MiB 저장 한도로 실패를 명시한다. 장기 보관 정리·portable payload archive는 별도 구현 전까지 제공하지 않는다.

실제 signed sensor consumer는 IMAGE 소유이며 고정 소비 전 backend gate를 유지한다. fake 모델로 제품 성공을 표시하거나 queue/NR UI/서비스를 병렬 구현하지 않는다. 검증 경계와 초기 fixture 실패는 evidence/ainr-delta-work-state-20261023에 보존한다.

## 2026-10-23 · 현재 단계 진행률과 저장 완료율 분리

엔진은 원본 열기·보정 렌더·인코딩별 진행 이벤트를 전달하고 저장은 별도 await로 끝난다. 단계 비율에 임의 가중치를 주어 파일 전체 완료율을 추정하지 않고, 사진별 실제 단계 비율과 작업별 저장/다운로드 전달 성공 건수를 따로 표시한다. 실패·취소·후속 실행의 늦은 콜백은 현재 실행 identity/state로 차단한다. 마스킹/자르기는 DOM 숨김으로 분류하지 않고 별도 도구 마운트로 분리하며 기존 기하와 undo 의미는 보존한다. ACS 설정은 사용자 안내와 기존 실제 기술 속성창을 분리해 같은 정보를 긴 문장으로 중복하지 않는다.

## 2026-10-23 · 공통 작업큐와 비모달 표시 분리

기존 export-manager 배열을 복사해 새 큐를 만들면 UI 닫기와 실행 취소 및 상태 동기화가 분리된다. PhotoWorkQueue.jobs를 단일 정본으로 두고 export 목록/상단 큐창을 observer로 연결했다. queue close는 실행을 취소하지 않고 명시 controller cancel만 취소한다. phase 비율과 실제 저장/전달 성공률은 분리하고, snapshot 준비 중 취소는 늦은 결과 admission을 거부한다. 실행 중 새 내보내기 진입은 큐창으로 라우팅하며 모달을 재개방하지 않는다. 공개 scene LUT 접점은 정확한 고정 계약이 없을 때 불가로 표시한다. 076baa0 공개 뒤 확인한 완료 IO0.5 고정 계약의 onProgress/AbortSignal을 소비한다. producer 자체는 UI 소스/변경에서 제외하고 SceneLutUI에 optional enqueue만 연결했으며, 실제 고정 bake와 직렬화 결과·abort를 검사했다. 고정 계약이 없는 환경에서 legacy bake를 scene 결과로 만들지 않는다.


### F050 f32 Bayer reader

정규화된모델출력을u16로되돌리면signed/headroom이손실되고기존raw reader에서black/white가중복적용된다. 명시f32reader에서WB만1회적용하고AHD본체를공유한다. 내용SHA와NRfingerprint를source-stage identity에함께넣어같은원본WB에서다른NR출력의cache alias를막는다. 모델추론라이브러리를후단검증에반입하지않는다.

Signed Bayer의 평탄한 영역에서는 f32 보간 반올림이 Lab 동질도 0 임계값을 통과하는 이웃 수를 바꿀 수 있다. normalized shader에서 RGB는 평균+green 잔차, green은 평균+2차 차분의 동치식으로 계산한다. threshold epsilon, clip, u16 양자화 또는 참조 변경을 사용하지 않는다. 원 GPU55 실패와 첫 수정33의 RED4를 보존하며 최종 수정33의 GREEN33과 구분한다. 근거는 ainr-signed-bayer-scene-consumer-20261022/gpu-fix-v2.json 및 두 stage 관찰이다.


## 2026-10-23 F050 Rust native GPU first

Burn0.22.1 native WGPU/Vulkan was selected and exercised on RTX3080. Required operator14, full-network2 and whole/tile10 comparison populations each passed their original gates. No tch/LibTorch fallback was needed. Official deform convolution with identity-selector weights reproduces neighbourhood sampling; the graph/weights remain the official8→4,32-feature model.

Untuned convolution selects Direct and was slow; enabling official F32 autotune retained parity and improved a subsequent same-shape core. First-shape tuning remains expensive. Actual24.24MP native CLI time182565.7852ms includes input validation, weights/upload, queue/compute/tuning, readback and output writes; it misses the60s target. No repeated warm benchmark was run. Python remains an offline oracle only. Browser/EXE/native UI portability and weight redistribution are separate unresolved scopes.

## 2026-10-23 · Windows AINR의 별도 고정 Rust 작업

F050은 기존 normalized sensor와 immutable RAW delta 계약을 유지하면서 Rust CLI를 파일 작업 경계로 연결한다. 큰 tensor를 Tauri JSON/base64나 Python 서비스로 옮기지 않고 bounded binary 청크를 사용한다. 추론 도중 원본/카드를 수정하지 않고 실제 결과를 현상한 뒤 기존 트랜잭션으로 확정하여 실패·취소·WB·undo의 소유권을 유지한다.

원본 export는 기존 J host의 Window-owned source port를 최신 웹 export 분기에 의미 단위로 결합한다. 옛 index/evaluator 전체를 덮지 않고 native 전용 source owner만 선택한다. 조건부 파일 추적은 source pin의 기존 파일 override와 새 runtime addition을 분리하여 미커밋 구현도 해시로 검토할 수 있게 한다. 가중치/CLI 결과·신규 카메라·성능 target의 성공을 서로 대신하지 않는다.


## 2026-10-23 Native GPU utilization and first-use cache

One unmodified CLI baseline recorded228 GPU rows (222 inside the job window), with exact output/delta hashes matching IMAGE0.12. Active GPU busy sample mean61.23% does not describe SM occupancy. First-shape-containing9 intervals totaled122.58s with31.37% GPU busy mean; repeated-shape87tiles totaled99.02s with99.63% busy mean. Host/compile/tune/queue cannot be split exactly from this trace; logged tuning-step timers overlap and are not additive.

An official persistence trial exposed an emptyDB rather than cache reuse. CPU discrimination showed experimental multiprocess WAL unsupported by this Windows I/O backend, while normal transactions worked. The minimal Windows-only storage flag adaptation is guarded by an exclusive file lock. Corrected same-core cache seed/reuse went62.54s→4.20s in a fresh process, output exact,60→0 new autotune decisions. This validates startup-cache reuse for the tested core; it is not a24MP speedup or60s target claim. The cold traced full run was223.10s, versus182.57s in the prior separate run; that difference is not attributed to collector overhead without a controlled comparison.

## 2026-10-23 · Native Wiener ReLU materialization

F050 full-photo cache reuse reduced194.3745s to123.1882s for one fixed96-tile RAW, but left the60s target unmet. Interior profiling initially accounted for666.7467ms of1300.6796ms; pending-time separation then located97.92–106.44ms gaps immediately after large Wiener ReLUs. Pinned Burn uses comparison-mask creation plus mask fill for ReLU. Using its dedicated clamp(0,+infinity) kernel for only those finite-F32 activations reduced the corresponding gaps to2.6–2.8ms and traced tile time1309.3205→797.1654ms with exact outputs.

The selected change avoids a new kernel/framework and keeps all numerical gates, weights and halo intact. clamp_min was not selected because that backend inherits its default mask path. The final full photo took100.4079s (18.49% lower than the fixed cached baseline), output/delta exact. This single-run comparison is meaningful measured progress, not60s completion, P95, generalized camera compatibility or full PyTorch quality certification. Further work should distinguish remaining first-shape compilation from dense Wiener1×1 costs. Evidence: native-nr/evidence/full-cache-20261023; prior cache failures and baseline runs remain preserved.


## 2026-10-23 · F023 끝점 밀도를 본 값축으로 복귀

2026-10-22의 별도 경계 점유율 구획 결정은 본 값축의 끝점 집중도를 보여달라는 사용자 요구를 충족하지 못해 대체한다. 전체 waveform 변경을 되돌리지 않고 footer/lane 표시만 제거한다. 기존 endpoint exponential 및 채널별 합산은1024/3072표본이 같은8bit 밝기로 포화했다. 끝점의 누적 RGB 광량에 공통 rational shoulder를 적용해 채널 비와 원count를 유지하면서 밝기 차이를 남긴다. DPR2 adaptive raster에서는 density filter가 인접bin으로 퍼뜨린 끝점 질량도 함께 처리해야 한다. 내부 bin, 축 단위, 모바일 상단 갱신과 GPU 수명은 보존한다. [실패·전후 검증](../../ui-prototype/evidence/render-hdr-waveform-20261023/README.md).

## 2026-10-23 · 편집 UI 표시 계약과 scene 입력 분포

scene capability의 effectStrength 존재는 일반 기본 탭 표시를 허용하는 근거가 아니다. maskScope 전용 표시 계약으로 돌아가며 과거 recipe 수학은 보존한다. NR와 원본 WB도 계산 엔진이 아닌 사용자 작업 동선으로 AI/고급 현상기능에 배치한다.

scene 커브에는 sRGB 출력 히스토그램이나 장식 배경을 입력 데이터로 재사용하지 않는다. 기존 source fit-frame과 커브 앞의 실제 공개 scene pipeline을 f32로 평가해 해당 DI/Oklab 축으로 집계한다. 좌표 helper만 공개하고 renderer 수학은 유지한다. 배경은 축 안내용 색상이며 분포와 구분한다. drawer의 도구별 서로 다른 기본 높이는 하나의 휠 기준으로 통일하고 실제 편집영역에 따라 제한하며 수동 값은 우선한다.

## 2026-10-23 · Source-supported RAW highlight reconstruction

The selected DSC07108 source has plateaued G1/G2/B while R retains information, before presentation. Nearest2×2 Bayer donor ratios across object edges proved unstable: two preserved candidates left pink holes and the first produced extreme source excursions. The implementation therefore uses spatially supported8×8 chroma seeds and synchronous neighbor propagation, following the ratio-map principle in pinned LibRaw0.22.1 recover_highlights. It does not copy its integer clipping or default-neutral map. An isolated supported seed is allowed to propagate and is recorded as lower spatial confidence; source evidence demonstrated that a two-neighbor gate otherwise stranded a valid seed beside the remaining left highlight.

Only original-sensor near-white samples receive an additive pre-WB correction. Completely saturated brightness is a lower-bound estimate, not recovered ground truth. Unchanged near-white anchors and unknown-chroma tiles are reported separately. No final clipping/desaturation or numerical tolerance relaxation is used to declare success. The source profile version separates the changed policy from old cached renders while preserving WB/delta recipe serialization and original payloads. Selected full RAW, normalized/OFF, source key and real original-resolution PNG16 checks are recorded independently; physical HDR and all-camera quality remain outside this evidence.


## 2026-10-23 · 분리창 chrome과 Windows HDR 숫자 시험

FB10은 공통 chrome만 수정해도 native OS caption과 별도 복귀 행이 남는 경계를 실제 이전 EXE에서 확인했다. native decoration과 DOM 소비자를 함께 고치고, 지연 재열기 대신 opening별 browsing context 이름을 사용해 아직 닫히지 않은 WindowProxy 재사용을 피한다. 편집 노드/recipe/전역 메모리 구조는 유지한다.

FB08의 OS 능력 조회는 실제 canvas/HDR 시각 시험을 대신하지 않는다. WebView2 2D standard 실패를 available=true로 덮거나 SDR 대비로 대체하지 않고, 기존 GpuPreview present를 진단 전용 소유 device에서 재사용한다. 실제 출력 texture를 같은 submit에서 읽어 두 중립 HDR 값 보존을 확인한다. 이 선택은 별도 shader·scene 색변환·사진 backend 공유를 피하며 GPU 출력이 검증되지 않으면 시험을 제공하지 않는다. RENDER 자문과 원자료는 desktop-prototype/evidence/desktop-popup-native-hdr-20261023에 둔다.


## 2026-10-23 · SDR 톤 커브의 표시 영역과 DI 편집값 분리

DI0..1전체는선형약100까지포함하여선형1이.5138에놓인다. SDR사진분포만늘이는대신x/y·곡선sample·제어점·hit/역gesture를동일한DIviewport로전환한다. SDRviewport상한encode(1),HDR기존영역과reference확장은명시도구설정이다. 비선형processing/recipe좌표를다시정의하거나원본을자르지않는다. canonical끝점/숨은점은유지하고경계조작은명시적새point편집이다. 범위밖표본은edgebin으로숨기지않고계수로분리한다. 출력HDR능력은편집/분석모드의승인신호가아니다. [원본사진및선정근거](../../ui-prototype/evidence/curve-sdr-hdr-axis-20261023/README.md).

## 2026-10-23 · 계산 중 커브 히스토그램 유지

새 요청을 시작했다는 이유로 null을 반환하면 정상 분포가 사라진다. 마지막 성공값을 별도로 보존하되 photo·Work·단계·커브·축을 호환성 기준으로 삼는다. 오류를 새 성공 stamp로 표시하거나 이전 사진 분포를 보여주는 방식은 사용하지 않는다. 이전 분포임을 상태에 표시하고 요청 객체와 version을 함께 대조해 역순 완료를 막는다.


## 2026-10-23 · FB09/11–17/20 숫자 UI와 명시적 RGB 휠

Oklab a/b를 R/G/B로 이름만 바꾸면 독립3채널·중립50·음수/>100 요구를 충족하지 못한다. 고정 RENDER 수학 자문에 따라 v1 수학을 보존하고 실제 RGB 편집부터 선택 entry만 선형 DWG offset-v2로 전환한다. 기존 작업이 처음부터 동등 변환된다는 가정은 하지 않으며 reference swatch와 실제 보정을 구분한다. RGB/hue/strength/brightness는 중복 상태가 아닌 canonical d의 뷰이고 UI 두 자리 반올림은 저장/다른 채널을 덮지 않는다. 현재 fit-chain의 atomic admission·stale token과 CPU/GPU precision probe로 부분 변경/늦은 결과를 막는다.

추가 UI 라이브러리나 native 창을 만들지 않고 기존 입력 설치기·queue tool window·properties dialog를 확장한다. 속성은 drilldown 대신 처리순서 목록, reset은 커브 상단, 설정은 기존 field 노드 이동과 전체창 기준10% 여백으로 정리한다. 기존 task/base와 실패/재검사 범위는 numeric-layout evidence에 보존한다.

## 표시 참조와 실제 Canvas의 분리 · 2026-10-23 / FB22

사용자 요구는 새 기본 P3와 다른 광색역의 실제 준비다. `gamut:native`를 P3로 일괄 덮어쓰거나 Rec.2020/Adobe/ProPhoto를 Canvas colorSpace 문자열로 전달하는 방식을 택하지 않았다. 명시 displaySpace를 추가하고 legacy native→auto/sRGB 선택을 보존한다. builtin과 지원 ICC는 수학적 참조 좌표계로 사용하고 실제 지원 encoded sRGB/P3 surface로 변환한다. 중간 signed 값을 clip/quantize하지 않아 reference 왕복은 같은 실제 표면에서 외관을 보존한다. 색역 제한/Map 또는 ICC monitor override라는 부가 효과를 넣지 않는다.

범용 ICC CMM을 새로 구현하는 대신 v2/v4 RGB/XYZ matrix와 검증된 invertible gamma/parametric만 지원한다. sampled curves/CLUT/black offsets는 추정해서 적용하지 않는다. PCS D50 colorants와 source white를 혼동하지 않고 Bradford D50↔D65를 명시한다. signed TRC 확장은 프로젝트 정책이다. 임의 profile·물리 모니터·HDR white mapping의 정확도는 이 bounded reference 지원으로 증명되지 않는다.

근거: [W3C CSS Color4 변환](https://www.w3.org/TR/css-color-4/#color-conversion-code)의 RGB primaries·transfer·Bradford, [ICC v4.4](https://www.color.org/specification/ICC.1-2022-05.pdf)의 matrix/TRC/XYZ PCS, [WHATWG Canvas colorSpace](https://html.spec.whatwg.org/multipage/canvas.html#predefinedcolorspace). Canvas 표준은 sRGB/P3의 linear 명칭도 정의하지만 이 제품 경로는 encoded2surface만 제공한다. 선택 공간을 actual backing/OS profile과 혼동하지 않는 API 경계는 이후 native adapter에도 유지한다.

## 2026-10-23 · Complete compiler-input cache identity

Direct dense1×1 matrix layouts did not establish a large improvement and were withdrawn. Native SPIRV caching then exposed a correctness failure: the original reference suite passed but a later actual RAW core repeatedly read a wrong cached program. Identical binary/autotune choices with compiled entries removed from a separate DB copy produced exact outputs.43/44 regenerated entries matched; one shared key held different SPIRV. A runtime-id/metadata-length key repair still failed the actual core.

The selected repair keys the complete expanded compiler input, preserving device/build identity. In the observed reference/core trace,351 previous-identity groups contained7 groups with differing compiler-input fingerprints. Original26 references, the failing-order fresh-process core2 and two actual24MP whole-output cohorts4 each passed without tolerance/model/precision changes. The warm run had0 new autotune decisions and0 compilation-log bytes and reported64.2684s versus integrated100.4079s in the prior single run. This is bounded progress, not60s/P95/all-camera or packaged-app completion. Expansion cost remains deliberately paid for a trustworthy key.

Both failed layout candidates, the first key repair, incorrect output hashes, original cache and diagnostic copies remain under native-nr/evidence/next-bottleneck-20261023 and its private cache. No old failure was rewritten as a pass. Model/weight redistribution and platform integration remain separate from this cache change.

## 2026-10-24 · UI 후속 통합 경계

숫자·레이아웃과 표시 참조 설정을 기존 HDR 도구 설정과 결합한다. 새 인터페이스 탭도 설정 라우팅에 포함하며, 컬러 휠의 scene 밝기만 모델 전용 변환을 사용한다. 나머지 scene 속성과 legacy 속성은 해당 필드에 직접 기록해 재귀 호출을 피한다. 통합 회귀는 `ui-prototype/tests/integration-followup-check.cjs`로 재현한다.

## 2026-10-24 · OS SDR white를 기존 모니터 진단에 추가

기존 targetInfo adapterLuid/targetId로 GET_SDR_WHITE_LEVEL을 조회하고 raw와 f64(raw)/1000×80nit를 보존한다. 별도 OS setter나 렌더 밝기 정책을 만들지 않는다. 여러 복제 대상은 각각 보고하고 단일값을 추정하지 않는다. 장치 보고와 실제 측광/시각 판별을 같은 성공으로 합치지 않는다.

새 target별 조회 시각을 기존 전체-target fingerprint에 넣으면 매번 값이 바뀐 것으로 판정돼 재조회/진단 device churn이 반복된다. 의미 비교에서 시각만 제외하고 실제값/상태/identity 변경은 계속 감지한다. 숨김 own HWND 테스트를 사용해 foreground 조작 없이 현재 대상 GET과 이동·폐기 경계를 검증한다. 실제 앱의 최신 UI/IMAGE/NR 채택은 다음 확정 batch 경계까지 분리한다.


### Windows NR pin의 단일 선언과 캐시 분리

IMAGE0.12.4의 native-spirv는 명시적인 절대 JSPE_NR_CACHE_DIR를 요구한다. 기존 host의 작업별 XDG_CACHE_HOME만으로는 새 CLI의 초기 캐시 검사를 통과하지 못한다. build/host가 공통 JSON pin을 사용하고 앱 profile 아래 CLI 해시별 컴파일 캐시를 전달하도록 한다. 작업별 캐시는 재사용을 잃고 전역 공유 캐시는 소유·동시 접근이 섞이므로 선택하지 않았다. Weight와 F32 모델, RAWdelta 저장·입출력 수학은 변경하지 않는다.

### FB24 near-white reconstruction candidate · historical v3

The selected compressed Sony RAW has row-wise near-white values on both sides of the former white-16 threshold. Large additive reconstruction appeared only on selected rows before demosaic. The candidate uses a bounded continuous confidence band, preserving the existing spatial chromatic estimate and original data. Lowering the binary threshold alone would merely relocate its discontinuity; spatial blur or output clipping would conceal the symptom. The original strict CPU/GPU comparison remains RED3 of4 for both baseline and candidate; the differing f32 pixels match alternative AHD direction candidates, which explains the comparison category without waiving the gate. Qualification and actual app/export checks remain pending in raw-horizontal-artifact-20261024.

### FB24 qualification: AHD rounding at direction decisions

Stage readback established exact raw/correction uploads, <=9.54e-7 RGB candidate differences and <=1.65e-4 Lab differences. Homogeneity recomputed from identical Lab values matched exactly in both float32 and float64. A single isolated compensated-FP32 implementation preserved the mathematical normalization/AHD/Lab equations and f32 checkpoints, resolving the unchanged strict ROI gates. It was adopted only after strict4, unrelated dark/stone4 and normalized33 checks passed. This is a numerical correction in the affected original-u16 recovery path; normalized signed inputs keep their established arithmetic. Candidate-v3 historical failures and the user-confirmed absence of lines remain separately recorded. Final v4 app/PNG17 checks passed; residual HDR artifacts remain FB25.

### 닫힌 native document의 예비 canvas만 교체

동시9 native 창의 JPEG→복귀→RAW와 navigator1개/보정→복귀→재보정에서 최초 사진-device validation은 context configuration invalid였다. 닫힌 navigator document의 defaultView가 null인데 fit back canvas가 그 owner에 남았고 cached surface를 다시 사용했다. 후속 InvalidTexture/View/CommandBuffer는 이 오류 뒤에 발생했다. 설정 진단의 별도 device가 의도적으로 destroyed된 기록과 구별했다.

표시 front 전체나 device를 버리는 대신, 다음 재사용 때 종료된 foreign owner의 예비 canvas surface만 교체한다. 살아 있는 owner를 매 frame 교체하거나 source/frame/buffer 구조를 바꾸지 않아 정상 분리창 렌더링과 향후 확장을 보존한다. 근거는 desktop-prototype/evidence/desktop-first-gpu-error-20261024의 baseline/fixed trace와 최소 재현이다. 검증은 두 선정 흐름이며 전체 GPU 오류·모든 입력/모니터 인증으로 확대하지 않는다.

### 추정 색비 전선의 불일치와 포화 신뢰도

8×8 nearest sampling의 계단과 가장 큰 채널 하나를 고르는 anchor 전환이 실제 source 경계의 불연속을 만들었다. 연속 sampling/가중 최소제곱 후보v5는 개선됐지만 사용자가 잔존을 확인했다. 후속 관찰에서 최초 도착값을 고정하는 wavefront의 inferred 색비가 나중에 만난 전선과 일치하지 않음을 확인했다. v6는 측정 seed를 유지하고 inferred field만 bounded Jacobi로 정합화한다. 이것은 원본 이미지의 경계를 흐리는 필터가 아니며 below-band 원본/seed 불변을 별도 검증한다. 원래 밝기/색을 잃은 포화영역은 추정이라는 한계를 유지한다. v5의 미해결 판정과 검증 harness 실패는 보존한다.

## 썸네일 URI 복구와 독립 배경 큐 · 2026-10-24 / FB26

격리된 a45fa9c8/1024D에서 원본을 선택하지 않은 채 기본 RAW3 동반 JPG는 로드됐지만 JPG preview 요청은500/naturalWidth0으로 실패했다. ignored assets/inventory를 복제하지 않는 worktree에서 서버가 자기 경로만 읽은 것이 첫 실패 경계다. 같은 화면 패턴을 재현했으나 당시 사용자 제공 origin은 재부팅 후 연결 불가여서 screenshot의 정확한 실행판본/원인을 단정하지 않는다. sample route의 root-relative 가정은562002b부터 있었고 Lightroom 카탈로그 구조 변경의 직접 회귀라고 입증되지 않았다.

공유 assets를 복제/변경하거나 사용자 브라우저를 재시작하는 대신 같은 Git 저장소의 명시 sample/original 입력을 읽고, 없으면 파생 미리보기를 별도 제한 큐로 준비한다. 기존 선택 시 RAW 썸네일 갱신은 미선택/재시작을 해결하지 못하므로 IDB Blob·완료 구독·identity/취소 guard를 분리했다. H3의 기존 완료-cache/DOM 누락은 최초 상태에서 입증되지 않았으며 새 완료 구독은 실제 별도 검증으로 확인한다.

새 파이프라인 검사에서 원본 manifest 대기 하나가 정상 preview 전체를 막는 경우와 준비 상태 클릭이 retry로 처리되는 경우를 재현해 수정했다. 원본 목록을 기다리지 않는 경로/유한 fetch·Worker timeout과 상태별 클릭 처리를 사용한다. primitive 완료 여부로 다른 작업을 멈추는 전원 장벽을 만들지 않는다. 내장 JPEG 없이 full RAW 현상으로 수천 장을 생성하는 대안은 비용/원본 편집 우선순위 때문에 사용하지 않았다.

## 2026-10-24 저장 source profile은 guard 우회 대신 후보 이관

Sony highlight v2~v6의 고정 자료는 원본 센서/WB/NR basis를 유지하지만 현상 appearance/sourceKey를 바꾼다. profile 번호 비교를 제거하면 다른 decoder/원본까지 섞이고 과거 캐시를 새 수학으로 잘못 표시하므로, 같은 고정 family/decoder의 forward 전환만 source 재현상+검증한 candidate로 처리한다. record의 보정값을 다른 RGB 값으로 환산하거나 NR delta를 다시 계산하지 않는다.

원문 JSON/hash를 별도 backup map에 보존하고 source descriptor와 함께 원자 저장한다. source Work identity/history는 유지해 기존 undo가 유효하며, 과거 evaluator가 없으므로 source 정책 자체의 픽셀 exact undo를 위조하지 않는다. 이미 캡처한 export는 그대로 두고 오래된 producer/snapshot 조합은 기존 strict guard로 거부한다. 실패/취소를 DB reset·새 origin·저해상도 fallback으로 숨기지 않는다. commit 이전 취소와 이미 완료된 commit을 명확히 구분한다. unknown/v1/역전환은 별도 근거와 구현 전까지 거부하며, 같은 실패를 다시 그릴 때마다 반복 이관하지 않는다.


## 2026-10-24 · 컨트롤 역할·3유효숫자·X 시간 조건 정정

실제 CSS matched rules에서 injected reset의1px border/#303030/line-height1.3과 원래 투명 reset 규칙의 충돌을 확인했다. 커브 탭의 실제 font는 system-ui/10px/400/normal이며 활성 탭 chrome와 구분한다. 편집 숫자의 테두리는 별도 scene-tone-number 규칙이므로 공통 원인 하나로 추정하지 않고 해당 편집 선택자만 수정한다.

기존3유효숫자 formatter를 그대로 쓰며 이전 RGB2소수 화면 정책을 최신 사용자 지시로 대체한다. 포커스 원본 값은 native range.value보다 정밀한 카드 모델에서 읽는다. 포커스 때 전체 값을 선택해 기존 선택 범위가 풀려 새 입력이 뒤에 붙는 문제를 막고, 미완성 draft는 blur 전 건드리지 않는다. 저장/보정/FP32/RGB 의미는 유지한다.

슬라이더는125%에서2.5px track을 같은 물리 높이3px로 양자화한다. 추가 subpixel translate를 적용한 후보는 native 이미 정렬된 track을 다시 이동시켜 일부2px로 보였다. 실제 동일 fixture8개를 offset/zero로 대조해 위치 변환을 제거했다. HDR 첨부의 RGB값은 샘플링하지 않았다.

닫기 버튼은 기존 일괄2초/내용·drag 취소 대신 사용자가 지정한 AND 조건을 적용한다. 한 generation-bound 타이머로 재표시/hover grace/복귀를 처리하며 별도 상주 감시나 새 native 창 상태계는 추가하지 않는다.

추가 소비자 관찰에서 새 문서 attachDocument의 raw10px reset 규칙이 이미 복사된125%12.5px를 덮었다. 공통 글꼴 토큰으로 연결한 첫 후보는 CSSOM이 var font shorthand를 별도 line-height와 함께 직렬화할 때 font를 누락시켰다(실제 cssText와 Arial fallback으로 확인). 네 longhand로 고정해 주 문서·새 문서 전후 모두 system-ui/12.5px/400/normal로 유지했다. native host/EXE는 별도 후속이다.

## 2026-10-25 · HDR 모드를 미리보기 요청에 연결

기준 cb2f83c에서 메뉴 토글은 저장 flag/view revision만 바꾸고 사진 preview generation과 요청 수는 그대로였다. 기존 스케줄러에 새 요청을 연결하고, SDR 표시 연산을 파생 previewRange로 선택한다. OS 출력 모드와 데이터 범위를 한 flag로 묶으면 창/UI 밝기까지 바뀌므로 두 선택은 독립으로 둔다. 클리핑 면적 증가는 성공 조건으로 사용하지 않는다.

기존 미통합 전체 nits mapping 후보 대신 이 연결·캐시·표시 copy 경계만 제출한다. 실제 색공간을 확인하기 전에 범위를 제한하면 fallback 변환 순서가 틀어지므로 CPU 표면을 먼저 확인한다. 이전 광원 경계 아티팩트와 물리 검토 상태는 이 소프트웨어 전환 검증으로 해소하지 않는다. [실패·수정 후 기록](../../ui-prototype/evidence/render-hdr-mode-transition-20261025/README.md).


### 소유 문서 복귀 후에도 유효하지 않은 canvas context

A desktop 채택의 numeric/editor-close→동시9창 복귀 순서에서 기존 retired-owner guard를 보존해도 context configuration invalid가 재현됐다. 캔버스는 foreign 문서에서 사용된 뒤 main/live owner로 돌아와 guard를 통과했다. surface의 소유 변경에 configure만 다시 한 후보는 canvas has been destroyed로 거부되어 보존·폐기했다.

Surface 사용의 마지막 owner를 기록하고 foreign→다른 문서 복귀 시 다음 back 재사용에서만 canvas를 교체한다. 살아 있는 foreign 안에서 매 frame 교체하거나 모든 device/buffer를 재생성하지 않는다. 기존 close 수명·현재 front와 색/원본/레시피 계약을 유지한다. 동작·실패 원자료는 desktop-prototype/evidence/desktop-ui041-adoption-20261025에 구분한다.

## 커브 표시 기능의 모델 승계

Legacy의 채널색/보색·Hue 배경과 입력 분포 요구는 Scene의 좌표 모델 교체 뒤에도 유지한다. HSL 무지개를 Oklab 축에 그대로 쓰지 않기, 출력 히스토그램을 입력처럼 겹치지 않기는 각각 안내색/입력 adapter를 특수화할 이유이며 표시를 없앨 이유가 아니다. 초기16b5357의 고급 커브 검사는 histogram 부재를 요구했으나 b8149d0에서 전용 Scene 배경/입력 분포가 추가됐다. 그 보완을 다시 구현하지 않고 현재 Legacy의 출력 분석 재사용과 빠진 넓은 배경만 교정한다.

단순히 커브를 중립으로 설정한 SDR 출력에서 분포를 읽으면 byte 양자화와 뒤 단계가 섞인다. 대신 기존 프리뷰의 카드 전 input과 같은 applyColor 내부의 선택적 진단 tap을 사용한다. 진단 이외 호출의 pixel parity를 고정 base와 대조하고, 원본·recipe·Scene 수학은 유지한다. 역사 근거와 현행 선정 회귀의 분모는 ui-prototype/evidence/ui-design-contract-alignment-20261025에 보존한다.


## 알려진 프리셋 문서의 root 확장 왕복 · 2026-10-25 / BC03

ad4aa784…956812의 지원 v2 합성 문서에서 root extensions/vendorDocument는 load→serialize 뒤 사라지고 nestedCard는 남았다. reader와 writer가 각각 known-field-only root를 만드는 것이 확인된 유실 경계다. 실제 사용자 저장본 피해를 재현했다고 표시하지 않는다.

schema/실행 header를 그대로 검증하면서 나머지 root JSON을 opaque로 clone·왕복하도록 좁혔다. 알려진 비실행 metadata를 버리거나 미래 문서/모델을 임의 실행 허용하는 대안은 사용하지 않는다. controlled header는 내용에 따라 기존처럼 재계산하며 nested folder/item/정밀값 및 입력 비변경을 확인한다. IDB wrapper/원자 commit·dirty/ack 동선과 EDIT 실행 의미는 유지한다. 전체 호환성 감사9경계의 완료나 BC04/05/08까지 해결한 것으로 확대하지 않는다.

## BC09 Worker 채널 실패의 복구 경계

지원하는 데이터의 reader 거부와 모듈/Worker 전달 실패를 구분한다. 작은 결정적 시험에서 Scene Worker의 동기 생성·전송·취소 오류 뒤 active/pending/token/timer가 남고, 종료된 Worker error가 새 요청을 실패시키는 경우를 재현했다. 기존 timeout을 기다리거나 페이지를 강제 reload하는 대신 채널 실패를 같은 fail 정리 경계로 수렴시켰다. messageerror를 별도 처리하고 이벤트에 Worker 객체 소유권을 확인한다. source 프로필 허용목록·Work/preset reader·색 수학·GPU backend는 변경하지 않았다.

기존 Legacy CPU 대체, thumbnail 취소/재시도 및 앱 원문 백업은 작은 fixture에서 확인해 유지한다. 실제 사용자 origin/탭/DB/프로세스와 정식 EXE·별도 후보를 건드리지 않았다. 현재 경로 SHA와 한 구 parent 지원 메시지의 검사는 ui-prototype/evidence/ui-bc09-mixed-runtime-recovery-20261025를 따른다. 임의 미래 형식이나 모든 배포 조합의 지원을 새로 선언하지 않는다.

## BC07: 거부 가드와 복구 안내를 분리

알 수 없는 host 응답을 현재 실행 의미로 추측하거나 version을 치환하지 않는다. 기존 지원 v1의 optional timings 누락은 허용하지만 비JSON/작업ID·보고서 누락은 업로드·결과 반환 전에 구체적인 paired-build 복구 안내로 끝낸다. 데이터 손실을 재현한 것은 아니며 parser/dereference 오류와 잘못된 undefined-job 전송을 재현한 최소 client 경계 수정이다. 취소와 HTTP의 기존 구체 오류는 보존한다.

새 handshake/schema·전역cache정리·sidecar범용화·원본재현상을 추가하면 감사9경계를 한꺼번에 바꾸게 된다. 이번에는 그러지 않고 실제 host transport CPU 테스트와 미실행 cache/infer/파일권한 경계를 따로 기록한다. 공식F/e29/CLIba77는 보존하며 릴리스와 제품번호는 별도 통합 단계에서 결정한다.

## 지원 카탈로그 문자열의 원자 정규화

JSON 문자열은 모델 reader가 이미 지원하지만 저장 초기화는 객체형 배열만 이관해, 같은 seed가 있는 문자열 저장값의 첫 변경이 revision CAS에서 자기 원문과 충돌했다. 문자열 읽기를 금지하거나 adapter의 CAS를 완화하는 대신, 기존 지원 문자열도 원문 백업과 객체 저장을 한 transaction으로 처리한다. 기존 객체 문서의 저장 규칙·원본 identity·unknown JSON·NR payload 위치는 유지한다. future/손상 입력은 파싱·검증 성공 조건을 통과하지 못하므로 원문 읽기 전용 보호를 유지한다. 근거는 `ui-prototype/evidence/io-bc04-bc05-catalog-restore-20261030/`의 동일 fixture 전후 및 실제 격리 IndexedDB 검사다.

## FB29 원본 목록 실패의 명시적 복구

서버의 원본 제공이 복구돼도 최초 원본 목록 Promise가 빈 배열로 고정되면 같은 탭의 사진 선택은 계속 WORK_SOURCE_MISSING으로 끝났다. 사진별 실패 파일 Promise와 상세 미리보기 준비를 지우는 기존 경로만으로는 이 전역 목록을 바꾸지 못했다. 페이지를 reload하거나 원본 guard를 풀지 않고, 사용자의 사진 재선택 시 누락/파일 획득 실패 id에 한해 목록 Promise를 교체한다.

정상 파일 캐시는 유지하고 통신 실패 때 직전 정상 메타데이터를 보존한다. 이전 목록 완료는 현재 Promise를 확인한다. 원본 URL과 실제 File identity는 분리해 검증하며 preview 대체·무한 자동 retry·새 serviceworker를 도입하지 않는다. 이번 선정 근거는 작은 CPU VM이며 NI3의 같은 origin 원본64개 배포 gate나 실제 브라우저 편집 E2E를 새로 통과했다고 표시하지 않는다.

## BC06 표시설정 저장 호환 경계

BC06에서는 runtime normalizer의 안전 fallback을 저장문서의 의미 해석으로 재사용하지 않는다. 재현된 future mode→auto, ratio0.75→1/3, array tools→object 변환은 원문을 잃을 수 있어 persisted 경계에서 거부한다. 후보 mapping UI에만 임시metadata를 보관하는 대안보다 writer에 보존 규칙을 두어 일반 설정·축 저장·기본값 적용을 함께 보호한다. unsupported future semantics의 실행을 허용하지 않으며, 지원 v1의 비실행unknown JSON은 보존한다.


### BC06 scalar 형식 보존

BC06의 범위검사만으로는 [100]과[0.5]가 정상scalar처럼 통과해 원문 형식을 잃을 수 있다. 따라서 저장 경계의 두 scalar field에만 type guard를 앞세운다. 정상 ICC/curve 배열이나 비실행vendor JSON 전체를 금지하는 대안은 선택하지 않는다. 기존null/default와number/numeric-string 의미를 유지한다.

## LUT 줄바꿈과 비실행 메타데이터 보존

metadata scanner만 CR을 분리하지 않아, cube 행 reader가 이미 지원하는 CR 파일에서 선언된 미래/중복 metadata를 놓치고 fallback으로 읽는 반례가 있었다. scanner를 기존 행 규칙에 맞추며 guard를 완화하지 않는다. canonical writer가 domain 전체를 재조립해 확장 필드를 버리거나 JSON Infinity를 null로 바꾸는 경계도 확인했다. min/max 이외 JSON은 보존하고 비유한 숫자는 명시 거부한다. LUT 수학/격자 생성기·저장 envelope 변경이나 미래 의미 추정은 대안으로 선택하지 않았다. 원문/File 사본과 canonical 재생성 파일을 구분하고, 이미 존재하는 typed domain 불일치 거부는 다시 구현하지 않는다.

## 라이브러리 참조 복구의 호환 경계

같은 .lrcat를 다시 읽을 때 source 전체 교체가 알려지지 않은 추가 정보를 버렸다. 같은 SHA에서 opaque source field만 남기고, 새 snapshot의 현재 9개 field는 값과 누락을 그대로 따른다. 이전 source 전체를 합치면 lastModified/walMode 누락까지 채우는 역효과가 있어 선택하지 않았다. 다른 SHA의 원자료는 기존 previousSnapshots에 보존하며 새 archive 형식을 만들지 않는다.

카탈로그 JSON60 한도는 공개 지원32단계 Work를 wrapper 안에서 거부했다. Work 실행 guard를 풀거나 JSON을 문자열/다른 포맷으로 바꾸는 대신 카탈로그의 유한 JSON 상한을 128로 맞춘다. 과도한 중첩은 여전히 거부하고 원문 사본을 남긴다. 또한 validate가 transaction을 취소한 뒤 put/abort를 반복해 생기던 비동기 예외는 최초 AbortError와 종료 상태를 확인해 막는다. commit 뒤 연결 실패를 rollback으로 바꾸는 수정은 하지 않는다.

이 사본은 참조 정보이며 원본/NR payload/별도 프리셋·캐시 전체를 포함하지 않는다. 현재 범위를 사본 action에 알리고 실제 파일 재연결과 데이터 존재 검증을 분리한다. 새 payload archive·복구 UI나 기존1030B/C 기능의 재구현으로 확대하지 않는다.
### BC02: 비실행 확장 보존과 마스크 의미의 명시 거부

Work 직렬화 형식을 새로 만들지 않고 실제 저장 호출자의 source descriptor projection에서만 opaque 확장 유실을 막는다. 현재 id/version은 실제 현상 결과가 정하며 알려지지 않은 metadata는 원문으로 남긴다. 이름·빈 카드·unknown Work metadata의 중립 관찰값으로 작업을 재생성하지 않는다.

미지원 마스크를 기존 좌표나 add 방식으로 추정하면 다른 이미지가 조용히 실행될 수 있으므로 저장 보존과 실행 검증을 분리한다. 공통 mask node guard는 기존 ColorEngine 안에 두고 두 모델의 validator가 사용한다. 수학·FIFO·per-pixel 함수와 loader closure를 바꾸지 않는다. legacy에 새 depth32/count4096 제한을 넣는 초기 안은 기존 acyclic 저장 트리를 거부하므로 채택하지 않았고, scene의 기존 제한만 유지했다. 검증은 선정 합성 CPU 자료이며 실제 사용자 catalog/Chrome·RAW·GPU 복구나 전체 역사 조합의 판정이 아니다.

### 데스크톱 JSON 파서의 왕복 정밀도

serde_json 기본 파서가 실제 NR 보고서의 두 timing 소수값을 각1 ULP 바꾼 기록이 있다. 제출된 Cargo 설정 중 float_roundtrip만 기존 host에 적용한다. 선정 scalar12개는 기본값 GREEN9/RED3에서 설정 후 GREEN12/RED0으로 바뀌었으며 전체 가능한 double 모집단의 전수 검사로 확대하지 않는다. JSON identity/receipt 보존과 모델 수치 계산은 별개이고, 새 Windows API feature·LOCAL 구현·private pin·새 UI 모드를 이 수정에 함께 반입하지 않는다.


## 2026-10-31 · F050 tuple별 독립 reader

상수6줄을 old reader에 덮는 대신 새dataflow를 별도 module로 분리하고 explicitselection dispatcher로만 선택한다. 정확한 manifest pin이 mode별 graph/model/env/precision/tiling을 함께 고정한다. 새로운5개 env의 mode별 값과 경로는 추가로 닫아 잘못된 producer 상태를 명시 거부한다. old0.9.1/0.9.2와 CPU·storedreceipt 의미는 승격/이관하지 않는다. 준비 descriptor·tiny-fixture 설치는 실제 설치나 제품 실행 근거로 대체하지 않는다.
### F050: tuple별 선택과 immutable 이전 receipt

새 dataflow를 임의 새 selection 이름이나 engine hash 하나로 허용하지 않고 검토된 bundle의 mode별 고정 metadata 표로 조건부 연결한다. 기존 source API는 유지하고 표를 기존 AINRExecution 모듈에 두어 synchronous 선택과 loader closure를 지킨다. 과거 reader 상수/CPU 계보를 전역 교체하거나 저장 receipt를 자동 relabel하지 않는다. 동일 checkpoint·delta hash가 다른 graph/환경의 동등성을 보장하지 않는다.

현재 B의 BC02 sourcewriter/opaque 확장과 library 변경은 보존하고, 이전 미반영0.7.2의 consumer/loader 차분만 hunk로 결합한다. component history의 B0.6.5와 이전0.7.0/1/2 ID·version·base를 유지한 뒤 이번 patch를 발급한다. CPU metadata/transport fixtures와 실제 runtime/APP 증거를 구분하며, 이전 APP1은 저장 receipt 회귀에만 사용한다. 실제 packet·model·권한 질문·RAW/APP 재실행을 반복하지 않는다.

### 세 분야 identity projection 결합

IO 준비 identity에서 allocatorPolicy가 빠져 IMAGE IdentityFor와 EDIT guard의 opaque identity와 달랐다. 이미 고정된 allocator backend/configuration과 mode별 NR_MEMORY_FRACTION을 같은 필드로 포함하도록 통합 작업본만 보완한다. 원 제출과 old reader는 보존하며 세 모드의 실제 projection을 직접 비교한다. 준비 descriptor·CPU 검사와 실제 설치/실행/Work qualification은 분리한다.

## LOCAL 채택 후보의 소스 대응

검증한 cb3 private 실행물과 최신 main D 기반 후보는 서로 다른 binary로 식별한다. 공통 frontend/adapter/IO/EDIT 소스가 이미 통합됐다면 그대로 사용하고, 누락된 HOST/client와 compiled pin만 검증된 소스에서 결합한다. 옛 전체 index·기술 문서·제품 판본을 최신 기준 위에 덮지 않는다.

기존 capability의 파일 준비 정보와 실제 장치/resource admission을 구분한다. 이 작업을 이유로 새 GPU whitelist, CPU fallback, 메모리/layout/precision 정책을 만들지 않는다. RTX3090 전용 adapter의 제한은 그대로 유지하고 새 후보의 CPU/파일 대응 근거를 이전 binary의 실제 GPU 성공으로 바꿔 쓰지 않는다. 공식 채택·설치 지원·라이선스 해소는 각각의 근거를 요구한다.

## 2026-10-31 · F050 실행 자원 비율과 할당 계약 분리

Research2 사용자 원문01a191e8-be50-7400-89cb-56cd1b5f685f는80% 개발 제한을 RTX3080에만 한정한다.3090 개발과 제품의 물리80% 거부를 제거하고 실제 T−U와 명시된 추가 요구량을 비교한다. 전역 GPU 설정, public context 선택, 자동 모드 fallback이나 새 장치 지원은 도입하지 않는다.

기존6144MiB를 전체 memory envelope로 새로 해석하거나 runtime에 다시 요구하면 자기 할당을 중복 계산하고 임의의 새 상한이 된다. 이를 기존 시작 최소 여유로만 유지한다. per-mode allocator fraction/모델·tile·precision은 별도 closed 실행 계약이며 확장하지 않는다. 체크는 측정 시점의 feasibility일 뿐 원자적 메모리 예약이나 모든 사진의 성공 보장은 아니다. unknown 필요량의 미래 입력은 별도 검증 사항이다.

단일 helper를 실제 C# Admit/Sample에서 호출해 CPU fixture가 같은 판단식을 사용하게 한다. raw sensor/동시 heavy job/CPU/terminal/lease 보호는 유지한다. 다음 private Rust 정책은 owner 복사본에서만 정정해 과거 IMAGE packet을 소급 변경하지 않는다. 배포 여부와 변경 binary의 신원은 소스 통합 검토와 구별한다.


## BC09 실제 browser 복구·전송 수명 · 2026-11-01

실제 중요 모듈404에서 durable catalog는 남았지만 backup handler 등록 전 bootstrap이 중단돼 UI 접근이 사라졌다. reader를 자동 init/이관하는 대신 초기화 전 필수 모듈 존재만 확인하고 기존 adapter의 raw read로 백업하는 좁은 경계를 선택했다. 실제 MessagePort에서는 정상 응답을 보낸 뒤 신호가 취소됐는데 소비자가 queued frame을 resolve했다. peer 처리 완료와 caller 응답 수용은 다르므로 로컬 취소 settle을 추가했다. 작은 sampler의 초기 실패는 생산자 버그가 아니라 fixture가 no-upsampling 규칙을 어긴 INVALID_TARGET이었다. 두 추정을 반증한 실제 geometry guard를 확인한 뒤 원본과 같은 유효512격자로 교정했으며 생산자/좌표/수학 guard는 바꾸지 않았다.

## D-IMAGE-F050-RP01 — Separate hash-bound byte allocator cohort

The resource-policy release changes native semantics and registry environment while reusing earlier model/DLL artifacts. Assign a new private identity rather than rewriting the existing dataflow cohort or migrating old recipes. A complete immutable flat publication preserves the adapter's existing lease boundary; following arbitrary cross-root runtime references would weaken that boundary.

Byte budgets avoid deriving a fixed pool from an assumed device capacity. Telemetry uses exact safe JSON integers, while fraction comparison permits1e-8 absolute error for the native floating-point ratio. Actual physical capacity admission and device/plan qualification remain separate. This does not promise lower occupancy, faster inference, RTX3080 compatibility or a newly packaged product. A future adoption requires IO publication and an explicitly selected host pin; there is no automatic activation.


## F050 불변 cohort 채택 기록과 짧은 control lease · 2026-11-01

검증한 private selection/manifest를 제품용 이름으로 재작성하지 않는다. hash를 바꾸면 기존 3-mode 실측 대상과 달라지므로, 새 product pin과 독립 adoption record에서 원본 tuple·qualification manifest·장치/사진 범위·미검증을 연결한다. `private` suffix는 불변 내부 ID이며 범용 장치 지원이나 설치 완료를 뜻하지 않는다.

control pin을 Selection에 두면 완료 Job descriptor가 남는 동안 설치 파일 잠금이 길어질 수 있다. 따라서 같은-handle hash한 adapter/manifest 두 파일은 실제 ChildLease만 보유한다. 생성 거부에서는 borrower가 없어 바로 반환한다. 실행 뒤에는 부모 kernel 종료와 mode별 기존 adapter acknowledgment를 함께 확인한다. 실제 tiny CPU 후손에서 Job count0 뒤에도 kernel signal이 늦는 경우를 관측했으므로 count0이나 고정 sleep으로 대체하지 않는다. 취소/실패에도 native terminal 증거가 있으면 반환하고, 없으면 보수적으로 보유하며 후속 NR과 자동 fallback을 거부하고 재시작을 안내한다. 더 넓은 model/tensor memory 구조와 lifecycle는 이 선택 때문에 재작성하지 않는다. 이 변경의 실 검증은 Win32 작은 CPU child·파일 잠금/종료 경계로 한정하며 새 GPU/RAW 반복 허가를 만들지 않는다.

## D-IMAGE-CURVE-CACHE-01 — Reuse exact distributions at the input boundary

Own-curve edits can preserve the evaluated upstream frame while incrementing preview generation. Recomputing all Oklab input coordinates then repeats identical work. Cache completed exact bins by immutable input frame and axis/resolution instead of weakening precision, sampling histograms or disabling ACS. WeakMap ownership and an8-entry per-frame bound avoid retaining retired images; copied result bins prevent callers from poisoning the cache. Cancellation publishes no partial distribution. The initial scan, changed upstream inputs and CPU precision fallback remain real costs requiring device-specific observation.

## CPU 계산과 WebGPU 표시 분리 · 2026-11-01

[표시 복사본 연결 결정](cpu-display-copy-webgpu.md)은 계산 수학·worker 분석 소유권을 유지하는 표시 전용 pass와 실제 capability/fallback 경계를 정의한다.

## D-IMAGE-SCENE-TERMINAL-01 — 현재 null 결과도 종료 상태다

APP version만으로 renderer lane의 현재성을 대신할 수 없다. 선택 영역 표시 등 같은 세대의 lane 대체는 fit을 null로 종료할 수 있다. 진행 토큰만 retire하면 aria-busy 기반 정보 문구가 계속 로딩을 나타내므로, 현재 요청의 null에 한해 기존 취소 정리를 사용한다. 새 세대는 건드리지 않고, 확정 이미지·Work를 지우거나 성공 결과로 위장하지 않는다. 시간 제한 연장이나 GPU 강제 해제 대신 입증된 consumer 상태 누락만 수정한다.

## 2026-11-01 Snapdragon 8 Gen 2 확정·ACS/AINR 공통 정책 · EDIT0.7.5 부분 소스 이력, 아래0.8.0 정정 우선

ACS와 AINR의 최소 지원 기준을 Snapdragon 8 Gen 2로 확정해 미통합 EDIT0.7.4의 임시 Gen6 최소값을 대체한다. 기존 고정 제출은 이력으로 보존한다. 정확히 식별한 8 Gen 2(공식 Galaxy variant 포함)와 알려진 이후 플래그십 id를 목록으로 추가하고 8s/7/미래 숫자를 허용하지 않는다. AppleM/A18 이상 해석은 유지한다. 장치 수집과 정책을 분리하고 단일 eligibility를 두 기능에 재사용한다.

ACS는 자동 default 정책이므로 명시 ON/OFF와 이미 저장된 Work를 유지한다. runtime 자동값을 일반/곡선/배율 writer가 boolean으로 굳히지 않고 실제 checkbox change+Apply만 명시 저장한다. 과거 bool 유래를 추정해 바꾸거나 opaque v1 ACS를 지우지 않는다. whole root/Work의 strict reader·정밀도/원본WB/NR결과는 그대로다.

AINR은 새 요청 진입에서 칩 기준과 실제 backend capability를 별도로 요구한다. UI disable만으로는 handler/direct APP 호출이 남으므로 queue 전에 capability+chip, 직접 추론 함수에서는 부작용 전에 chip을 확인한다. OFF/cancel은 새 추론이 아니므로 그 앞에 둔다. 허용 칩을 실제 backend 성공으로 취급하거나 fallback을 붙이는 대안은 사용하지 않는다. 제품 UI에서 정확 SoC/내부 model명을 새로 노출하지 않는다.

정확 native SoC provider가 없는 웹은 허용칩도 미확인으로 OFF/새 AINR 차단이 될 수 있고, desktop-site가 물리 class를 숨기면 unknown을 기존 기본값으로 유지한다. 이 한계를 chipset 이름 추정/원격fingerprint/성능 한번 측정으로 메우지 않는다. 현재 단계는 작은 CPU source/APP handler 검증이며 실기기/모바일 backend/NN 품질/속도·전력의 성공이 아니다. [`versions/edit.json`](../../versions/edit.json) 0.7.5 변경 ID에 대응하는 `ui-prototype/evidence/` 기록의 분모·실패/수정·고정 source를 따른다.


## D-IMAGE-F050-WEB-01 — 동일 선정 모델의 비동기 Web 실행

모델이나 정밀도를 새로 선택하는 대신 기존 고정 F32 참조 모델을 async WebGPU로 연결한다. 파일 기반 native API와 browser File/Worker를 분리하되 decoder의 원본 정규화와 signed RAW delta 계약을 재사용한다. ORT/WebNN/QNN 연구 후보는 이 선택의 확정 계약으로 승계하지 않는다. 가중치 재배포 허가를 추정하지 않고 로컬 모델 파일만 읽는다.

native full-neighbour를 그대로 포장하면 기본128MiB binding에 맞지 않는다. 행 분할은 정확한3행 Wiener 의존성과9+kernel/2 sampling 범위를 보존하고 decoder 앞에서 다시 모은다. local 좌표로 바꿀 때 FP32 base+offset 반올림이 달라지는 점은 별도로 보정한다. halo 축소, 샘플 수 감소, FP16 전환으로 맞추지 않는다. 기존 native 기본 경로는 분할하지 않는다.

Web 칩 근거를 native-platform으로 위장하거나 UNKNOWN을 지원 확인으로 바꾸지 않는다. Runtime과 Chip/Work 축을 분리하고, current consumer에서 해결하지 못한 모바일 근거·legacy 소비는 후속 실제 연결 항목으로 남긴다. 설치형 앱이나 Windows 현재 구현을 F050 범위의 상한으로 삼지 않는다. 32×32 수치 관찰은 전체 RAW/모바일 지원·성능 판정이 아니다.


## 2026-11-02 Web AINR 명시 실행·legacy 소비 · EDIT0.8.0

사용자가 요구한 지원 기준/ACS 기본값/ACS와NR 독립 요구는 native-platform 정보 없이는 Web AINR을 영구 차단하라는 뜻이 아니다. 앞선 미통합0.7.5와 계약 문서의 UNKNOWN 추론보류는 구현/제안에서 추가한 제한이었다. 원문 기준을 유지하면서 ainrEligibility는 확인된 미달만 거부하고 UNKNOWN은 실제 runtime 검사로 넘긴다. UI는 미확인을 지원 칩 확인으로 표시하지 않는다. 같은 조건 재승인/설치앱 대체·성능 추측을 해법으로 쓰지 않는다.

legacy NR에는 기존 sensor f32 개발기를 재사용하고 명시적인 legacy sRGB RGB16 source variant를 둔다. 색 Work의 ACS 상태를 바꾸거나 RGB 보정값을 변환하지 않는다. NR-OFF LibRaw path는 유지하고 NR-ON source variant를 동일 픽셀이라고 가장하지 않는다. 기존 source의 WB/행렬/AHD/선택 모델 수학은 재사용하며 최종 legacy 경계에서만 quantize한다. 별도 consumer capsule을 source record/export snapshot에 보존해 이후 버전의 조용한 재현상을 막는다.

새 transport나 범용 job 서비스를 만들지 않고 현재 IMAGE의 실제 PhotoWebNR API와 Web descriptor를 소비한다. native 경로를 변경하거나 실행/모델 hash를 임의 채택하지 않는다. legacy reader/source/cache/export/History를 함께 연결하고 실패/취소/stale/원본변경에는 이전 결과를 유지한다. Web NN 수치·실기기·WASM 출판/성능은 producer 증거와 통합 검증으로 구분하며 작은 CPU fixture를 그 성공으로 승계하지 않는다.


### D-IMAGE-F050-WEB-02 — UNKNOWN 보존과 명시 실행 허용

칩 근거 미확인을 영구 AINR 차단으로 삼는 초기 producer 조건은 최종 consumer 계약과 맞지 않았다. 확인된 미달은 계속 거부하되, UNKNOWN을 그대로 기록한 명시 요청은 실제 runtime 검사를 수행한다. 지원 칩 GREEN이나 native-platform 출처를 만들어내지 않는다. capability 필드명과 optional configureAdmission을 맞추고, 과거 tuple의 reader는 별도로 보존한다. 이 변화는 NN 수학·WASM·RAW delta·ACS 자동 기본값을 바꾸지 않는다.

## 2026-11-02 provider 객체 존재와 실행 준비 분리 · EDIT0.8.1

0.8.0의 유효 Native 객체 우선 규칙은 객체만 존재하는 미지원 GPU에서 Web 준비 UI까지 숨기는 결과를 냈다. 실행 전에 actual capability로 다른 provider를 선택하는 것은 실행 실패 뒤 backend를 은밀히 바꾸는 것과 다르다. 전자는 구현하고 후자는 하지 않는다.

같은 requested mode의 ready Native를 우선하고 명시 provider/mode를 유지한다. Web 모델 미선택은 preparation 상태이며 available이나 하드웨어 GREEN으로 바꾸지 않는다. 비동기 조회는 revision을 사용하고 Native pending 중에도 Web 준비를 게시한다. job은 실제 selection을 queue 전에 받아 함수/모델/runtime/precision/receipt를 고정한다. 기존 legacy 실행기와 저장 payload OFF/cancel의 호환성은 유지한다. 새 지원 대상 정책·코어/RAM/viewport 추정·producer/host 변경은 없다.

### 2026-11-02: fixed Web cohort before Desktop AINR adoption

Keep native CUDA and Web execution identities separate and retain the existing File boundary. Do not copy an active IMAGE runtime to unblock packaging, reinterpret a Web result as native, introduce a remote inference route, or invent a mandatory manual provider policy. Instead validate explicit local worker/module/WASM dependency edges and diagnose the actual WebView2 Worker independently. The small probe uses a hidden isolated page so it cannot decode a default catalog RAW or consume a closed NN permit. Its own result format and opt-in collector distinguish numeric environment evidence from application/model/physical validation. Final model and shared provider consumers remain explicit dependencies for the next normal boundary.

### Web 핫픽셀 기준 구현 (2026-11-02 후보)
기존 C++ 순차 참조를 Rust/WASM으로 옮겨 candidate/gate/repair의 중간값과 보존 규칙을 먼저 검증한다. 기존 nano의 immutable halo/core 방식을 재사용하며 모델 모드를 바꾸지 않는다. CUDA exp 문턱 차이를 숨기는 동일 identity나 단순 median 대체는 사용하지 않는다. 실제 RAW 시간·host/GPU peak와 품질이 확보되기 전 GPU 전처리·mixed graph 대형 교체를 선택하지 않는다.


2026-11-02 HP scheduler: 실제 RAW 보정7타일의13~15초와 소스상74670회 timer 예약을 근거로 새로운 모델/정밀도 교체보다 대기 횟수를 줄였다. Node520×516 합성1회에서 CPU time1000→906ms, wall51927→1097ms, timer3324→63, 출력 SHA 동일을 관찰했다. 브라우저 timer/원본/NN의 측정으로 환산하지 않는다.


### GPU HP와 CPU f64 경계 (2026-11-02)
원본 크기 CPU HP68.879초 관찰 뒤 heavy FP32 통계/검출/복원을 GPU로 옮겼다. WGSL에 없는 f64는 검출 noise 항과 복원 sigma 양쪽에서 CPU로 분리했다. FP32로 낮춘 sigma가 달라지는 CPU oracle604값을 확인했으므로 계수를 shader f32 uniform으로 보내지 않는다. 타일별 readback/copy 비용을 기록하고 전체 원본을 축소하지 않는다. 실제 GPU HP7.659초는 pipeline/probe 준비 후의 단독 구간이며 cold setup10.787초와 분리한다. Node 합성 수치나 이 시간을 전체 NN/제품 속도로 확장하지 않는다.


### F32 command batching 한정 채택 후보 (2026-11-02)
기존 warm trace의 tasks_max1/dispatch2655/submit2656 구조를 근거로8만 비교했다. 기존 WebView2 App은 새 Chrome 후보와 timing baseline으로 섞지 않고, 같은 Chrome156/observer/Jobrate800에서baseline1·candidate1 프로세스를 각각 실행했다. 각 프로세스는 mandatory32probe1+cold/warm384 각1회이며 원본 full96/native0이다. 새 출력4건이 byte동일하고 warm wall25.011→16.057초/JobCPU bracket16.719→10.656초였다. Submit API 주변wall0.063→0.012초만으로 전체절감을 설명하지 않으며 observer/collector 이벤트 감소 비용도 포함된다. Hardware clock/driver-cache는 강제로 고정·삭제하지 않았고 단일 pair를 제품 SLA나 fullRAW로 외삽하지 않는다.

## 2026-11-02 F050 selected W8 입력과 계산 graph의 분리

기존 JSPEWNR1은 고정 141 F32 tensor만 허용한다. 새 mode 이름을 이 reader에 추가하거나 native TensorRT plan을 Web graph로 간주하지 않는다. 별도 입력 helper는 실제 보존된 INT8 code와 기존 F16 scale을 사용한다. 전체 15 dense matrix의 원 code·scale 물질화 결과를 현재 참조 ONNX F16 constant와 byte 비교한 뒤, 작은 행 fixture로 JavaScript 구현을 검증했다. 재양자화나 새 계수 선택은 하지 않았다.

native의 정리된 136 tensor와 기존 Web 141 tensor의 전체 매핑을 추정해 새 모델 container를 발급하는 대안은 보류했다. 입력 descriptor는 신뢰된 선정 source에서 받아야 하며 그 자체를 모델 서명으로 취급하지 않는다. native registry/plan metadata와 상수 byte의 확인은 실제 Web graph 실행·plan compile-input 계보·품질·성능 증거와 구분한다. 전체 dtype/name 매핑과 계산 graph가 준비되는 다음 단계에서 full container와 capability를 연결한다.


## 2026-11-02 F050 전체 입력 table에서 UNKNOWN 계보 보존

Web141과 canonical136은 같은 모집단이 아니다.131개 직접 대응과10개 inverse factor→5개 fold 관계를 실제 역할/상수로 대조했다. 최초 F64 합성 재현은4개 fold에서 일부F16 byte가 달랐고 factor 선행F16 반올림도 반증됐다. 오차 허용/새 계수로 성공 처리하지 않고 정확한 선정 저장 상수와 미확인 원 합성 순서를 따로 기록했다. mini/nano15개 W8는 기존 code·scale→선정 상수 일치와 양자화 전 source graph의 정확 계보 폐쇄도 구분한다.

UNKNOWN은 입력 adapter에서 거부하고 확인된 입력만 진행한다. 새 범용 모델 container나 available capability를 만들지 않는다. 전체 source SHA의 식별과 한 tensor의 실제 hash 검증은 다른 계약이며 `fileShaVerified:false`로 범위를 명시한다. source layout으로 반환한 값의 graph 연결·Cast·누산·activation 수명·실행 identity는 IMAGE의 후속 실제 구현이다.

## 2026-11-02 F050 선정 byte 검사와 실행 입력의 분리

확인된 selected bytes의 읽기 전용 검사 준비와 생성/compile 계보·NN qualification을 하나의 판정으로 묶지 않는다. 고정 table과 실제 source File SHA를 먼저 검증하는 mode 준비 API를 두고, 전체136 byte audit은 hash/layout 기록만 반환한다. 수치 입력은 기존 GREEN-only reader에 위임한다. UNKNOWN을 GREEN으로 재표기하거나 guard를 우회하는 대안은 사용하지 않는다.

Research3의 원 export code/manifest 연결5건과 독립 NumPy 재현 차이는 별도 사실로 유지한다. source 요구 목록과 read는 mode를 명시해 normal 대체/별칭을 막고, mini/nano source 공유를 activation·스케줄 동치로 확대하지 않는다. 새 범용 모델 파일 형식·전역 service·UI 모드 활성화 대신 필요한 source 준비 접점만 제공한다.


## 2026-11-02 F050 값 생성 증명과 파일 역사 구분

W8의 전체 pre-quant graph 파일 hash가 없다는 사실과 기존 parameter code/scale의 값 생성 관계를 구분한다. 새 q/scale를 만드는 대신 고정 원 가중치·기존 q/scale를 RNE 반올림 구간에 대해 검증했고 실제15개 값 관계가 성립했다. 원 table/거부 API를 조용히 바꾸지 않고 고정 증명을 명시한 별도 입력 경로에만30 W8 역할을 추가했다. 원 UNKNOWN과 미폐쇄 graph/compile 역사, computeQualified=false는 함께 반환한다.

실제 수치 차이가 남은4 fold는 원 생성 기록만으로 통과시키지 않았다. 원 PyTorch CPU 연산을 사용할 기존 Python package를 확인한 경로에서 찾지 못해 실행하지 않았고 새 설치/제3의 누산 변형으로 맞추지 않는다. 이미 준비된396 입력은 계속 사용할 수 있으며12개 fold·graph 실행만 정확한 다음 관측으로 남긴다.


## 2026-11-02 F050 기존 LibTorch CPU 환경으로 원 fold 회수

일부 Python import 위치에서 Torch를 찾지 못했다는 관측을 원 CPU 연산 환경 전체의 부재로 확대하지 않았다. 기존 native build 기록에서 이미 승인된 LibTorch2.6 SDK/CPU runtime의 정확 경로를 찾았고 원2입력 Python einsum dispatch와 같은 ATen operator를 호출했다. 원 입력 변환·equation·선정 Half pipeline의 결과5개가 bit 동일해 마지막12개 입력을 새 증명 경로에서 수용했다. epsilon/새계수/대체식이나 신규 설치는 사용하지 않았다.

NumPy와 ATen 중 개별 reduction/cast의 차이가 원인인지 추가 실험으로 분리하지 않고, 실제 원 pipeline과 선정 byte의 일치만 근거로 삼는다. 원 table/역사 UNKNOWN42와 old reader를 고쳐 지우는 대신 새 fixed proof와 입력 허용을 구분했다. parameter input closure와 model/graph/compute qualification을 분리하며 후자는 아직false다. 전체 W8 재검사나 새 NN/GPU 실험은 이 관측의 선행조건이 아니다.


## 불투명 JPEG fit에 한정한 native working copy

일반 native copy의 작은 입력24검사 중 투명3입력의 checkpoint/fit6개가 달라 generic route는 채택하지 않았다. 정확한8비트 JPEG와 private image/src/치수 binding, 실제 선택 색공간의 opaque signed/HDR F16 복사 probe를 함께 요구한다. MIME/파일명/alpha 표본만으로 승인하지 않고 기존 SceneRasterSource metadata 검사를 재사용한다.

기존 전역 working-sRGB/F16 표면과 마지막 HQ resize·출력 F32/opaque-alpha 계약을 유지하며, source1:1/viewport/scene/RAW/export에는 native fit 분기를 적용하지 않는다. RENDER0.6.5 원본1회 비교의 시간 감소5.24327초와 peak 증가331,649,024B,0.6.4 원본 실패는 독립 기록으로 보존한다. 0.6.6의 metadata/hash/ownedURL decode-cache 비용과 동시 표면 peak는 아직 측정하지 않았으므로 사용자 속도/메모리 개선 수치로 쓰지 않는다. [통합 근거](../../ui-prototype/evidence/render-qualified-jpeg-window-20261102/README.md).

## 단일File intake로제품호출경계연결

이전 mixed provider는Map<File>과비공개Selector scope에서만호출할수있었다. 데스크톱/Android/iPhone 웹의일반파일선택에맞추어선정source bytes를그대로묶은JSPEMIX1 단일File을추가했다. FileSystemAccess 전용API나폴더선택에의존하지않으며원파일/기존F32형식은보존한다.

입력준비를지원인증으로승격하지않도록현재camera/ISO제한과검증중상태를실제패널에표시한다. 같은payload일수있는mini/nano도execution mode/identity는분리한다. 실제UI코드와서버route를검사했지만CPU검사의DOM/provider stand-in이나기존작은GPU출력을새전체RAW/모바일성공으로세지않는다. 실제실행권한이없는이단계에서새GPU예산을만들지않았다.


## F050 ISO250 exact profile 허용과 readback 이후 대기 (2026-11-04 후보)

지정 DSC07108 원본은 실제 디코더에서 ILCE-6600 ISO250,6024×4024로 확인됐고 기존 프로필 표에 exact calibrated 계수가 존재한다. 이전 mixed worker의 ISO12800 단일 guard를 ISO250/12800 exact profile 대조로 확장한다. 미검증 ISO 전체 허용·ISO 대체·보간은 선택하지 않았다. 이 입력 허용 자체를 사진 품질 인증으로 해석하지 않는다.

8T 호스트의 과거 CPU 여유 중단은 외부 부하 원인이 확정되지 않았다. 이번 후보는24T 호스트에서 실제 사용자 경로를 검증하며 tile readback 이후1/3 경과시간 대기로 연속 duty를 낮춘다. 대가는 벽시계 처리시간 증가다. 수학/FP32 임계 경로/타일 geometry를 바꾸거나 과거 메모리 증가 최적화 후보를 기본 채택하지 않는다. 장치 전체 사용률은 별도 계측하며 이 대기만으로 hardcap 준수를 주장하지 않는다.

## Native copy target policy · 2026-11-04

[Target-policy qualification](native-copy-target-policy.md)은 CPU checkpoint 동치를 확인하는 별도 검사 표면과 실제 working 표면을 보존하는 경계를 정의한다.

### 2026-11-04 · Windows Web 소비자와 저장 경계 유지 (WINDOWS 0.4.4)

고정 Web producer/selector/Work3 계약을 Desktop에서 복제하지 않고 packaging과 기존 공통 ACS admission 연결만 갱신한다. legacy와 mixed의 admission 공급을 같은 정책으로 묶어 host 전용 장치 판정이 분기하지 않게 했다. 저장 어댑터를 새 native DB로 포팅하지 않고 현재 HTTPS WebView 프로필의 실제 IndexedCatalogAdapter를 유지한다.

### 2026-12-16 · JSPE-F017 · F020 장면 카드의 평가 순서 보존

공간 필터를 커브 앞으로 이동하면 이웃의 대비가 바뀐다. 맞춤 보기에서는 고정된 입력만 재사용하고 색 보정 뒤의 공간 필터를 WebGPU에서 수행한다. 마스크와 자르기는 CPU와 같은 참조색·좌표 선택을 쓰도록 워커에서 준비한다. f32 곱셈과 덧셈의 반올림 순서, 삼각함수, 로그, 비네트와 그레인 계산의 오차가 최종 표시 코드에 영향을 주므로 필요한 연산은 f32 상위 값과 잔차로 계산한다. 실제 입력의 비교 방법은 [Chrome 검증](../../tests/v5-hybrid-gpu-curve-check.mjs)에 있다.
