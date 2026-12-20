# 카탈로그와 사진 마킹 v1

## F055 외부 Lightroom 자료

실사용 schema1504001 카탈로그1개의 선정 검증에서 TEXT 안의 바이너리/NUL을 확인했다. 원 TEXT 바이트는 text-bytes/base64로 보존하고 원자료 한도는96MiB다. 실제 경계·판본 모집단·원본 참조 한계는 [실사용 검증](../ui-prototype/evidence/lightroom-real-catalog-validation-20261023/README.md)을 따른다. 원 DB/잠금/sidecar를 수정해 검증하지 않는다.

catalog schemaVersion1과 기존 assets/annotations/tags/collections는 유지한다. `extensions.lightroomImports={version:1,sources:{namespace:entry}}`를 호환 확장으로 사용한다. namespace는 기본 원본 .lrcat SHA256이고, 수정본을 같은 카탈로그로 처리할 때 사용자가 이전 namespace를 선택한다. filename/mtime이나 판본 숫자로 정체성을 추정하지 않는다. 실제 알려진 catalog UUID가 둘 다 있으면 불일치를 거부한다.

entry는 source(filename/SHA256/bytes/dbVersion/stableId/reader SQLite version), schema 열 목록, schemaObjects(DDL 원문), tables(읽은 표의 행), imageAssets/fileAssets(원ID→assetId), sidecars, issues, previousSnapshots를 갖는다. source 판본 값은 실제 DB 필드이며 이 값만으로 Adobe 제품 판본 호환 검증을 주장하지 않는다. source의 불명 필드는 보존하고 미래/손상된 extension은 쓰기를 거부한다. bootstrap은 그런 source를 runtime 사진으로 추정하지 않는다.

컬렉션 metadata는 creationId/systemOnly/fullName과 collection/group/smart-collection-snapshot/system-collection-snapshot 역할을 보존한다. 스마트 규칙을 실행하지 않으며 지원하지 않는 인쇄/슬라이드쇼 모듈은 원 표와 관계로만 보존한다. 폴더 companion은 목록만 보유한 opaque-directory-reference이고 contentHashVerified=false다. 실제 파일 내용은 복사하거나 content SHA로 검증한 것으로 표시하지 않는다. 파일 참조 SHA와 폴더 manifest SHA는 다른 종류이며 sidecar dedup에서도 kind를 구별한다.

물리 파일은 원 catalog file ID별로 연결하고, 명시적으로 선택한 원본의 확인된 SHA256만 기존 JSPE asset 중복 확인에 쓴다. 가상사본은 원 image ID/원 metadata를 따로 보존하면서 같은 물리 asset을 가리킨다. 신규 물리 asset의 master metadata를 기본 마킹으로 사용하고 기존 asset의 마킹/Work는 우선한다. 가상사본의 마킹을 master에 합산하지 않는다. 폴더/컬렉션은 안정 ID의 기존 collection 문서와 relative-file locator로 표현하며 원 계층·순서·스마트 규칙은 원자료에 유지한다.

같은 원 file ID라도 실제 선택 File의 SHA가 기존 asset SHA와 다르면 기존 정체성을 바꾸지 않는다. 새 locator/File을 그 asset에 연결하지 않고 LR_SOURCE_IDENTITY_CHANGED와 미해결 경로로 보고한다. runtime 연결도 실제 File hash와 asset identity를 다시 확인한다. 원본이 바뀐 것을 같은 사진/같은 픽셀로 성공 처리하지 않는다.

외부 절대 경로는 source table의 데이터이며 locator로 쓰거나 자동으로 열지 않는다. locator rootId는 `lr:<namespace>:root:<source rootId>`, 경로는 검증된 상대 경로다. `..`, 절대 경로, 빈 경로 구간 등을 거부한다. 사용자가 선택한 루트 안의 경로만 대조한다. 연결 File/objectURL은 직렬화하지 않고, 이전 세션 Work의 SHA/원본 계약도 확인한다. 기존 저장본의 원본 연결은 이 경로로 파괴·재키잉하지 않는다.

등록은 기존 CAS/IndexedDB adapter의 원자 transaction을 사용한다. `CatalogStore.importDocument(candidate,expectedRevision,{signal})`은 저장 성공 전 현재/saved 문서를 교체하지 않는다. 취소/오류는 이전 문서를 유지하고 재시도는 미리보기를 다시 만든다. 기존 change/retry의 미저장 초안 의미는 바꾸지 않는다. 성공 뒤 원본/화면 연결의 실패는 committed 상태로 보고한다. BroadcastChannel·다른 창 저장 충돌·unknown extension 보존은 기존 계약을 따른다.

외부 자료가 바뀌어 같은 namespace로 재가져오면 이전 SHA의 원자료 snapshot을 previousSnapshots에 남긴다. 생략된 sidecar가 이전에 보존한 sidecar를 지우지 않으며 같은 이름의 다른 SHA도 보존한다. 이 확장은 자동 압축/GC/이력 삭제를 하지 않는다. quota 실패는 원자적으로 이전 저장본을 지키며 보고서를 남긴다.

2026-10-19. 사용자 지시: 필름스트립 상단 빈 공간에서 현재 열린 사진의 Pass/Fail·별점0~5·custom tag를 수정하고 라이브러리와 같은 값을 표시한다. desktop에서 카탈로그를 재사용할 수 있도록 데이터 계약을 분리한다.

2026-10-19 마킹 카탈로그 데이터 계약 검토에 따라 안정 assetId/런타임 photoId 매핑, annotation 분리, IDB transaction/CAS, 미지원 버전·저장 실패에서 보존, unknown 필드 보존을 채택한다.

## 계약

```json
{
  "schemaVersion": 1,
  "catalogId": "uuid",
  "revision": 1,
  "assets": [{
    "assetId": "jspe-seed:photo-001",
    "media": {"filename":"DSC08478.jpg","format":"JPEG","originalWidth":5424,"originalHeight":3616},
    "identity": {"seedKey":"photo-001"},
    "locators": [{"kind":"relative-file","rootId":"seed-library","relativePath":"album/sample-001.jpg"}]
  }],
  "annotations": {"jspe-seed:photo-001":{"review":"unmarked","rating":0,"tagIds":[]}},
  "tags": [{"tagId":"uuid","name":"여행"}],
  "collections": [{"collectionId":"uuid","name":"선택 사진","assetIds":["jspe-seed:photo-001"]}],
  "extensions": {}
}
```

- 리뷰는 unmarked/pass/fail의 배타 상태, 별점은 정수0..5. 같은 Pass/Fail 버튼을 다시 누르면 unmarked. 태그는 trim+NFC 정규화된 이름과 불변 ID를 분리하며 새 태그는 동일 정규화 이름의 기존 ID를 재사용한다. 태그 제거는 현재 사진의 참조만 제거한다.
- JPEG seed 및 기본 RAW seed의 런타임ID는 유지하고 jspe-seed:<id>로 매핑한다. 사용자 RAW는 원본 File의 SHA256으로 확인된 경우에만 재사용한다. 파일명/크기/mtime·objectURL은 영구 키가 아니다. 이미 저장된 assetId의 마킹은 위치 변경·원본 미연결에도 유지한다. 해시 미확인 seed와 수동 RAW를 파일명만으로 합치지 않는다.
- File/Handle/썸네일·디코딩 버퍼·localhost URL은 직렬화하지 않는다. locators의 상대 경로와 rootId를 사용하고 실제 루트/권한은 환경별 어댑터가 담당한다. RAW preview 크기를 원본 크기로 저장하지 않는다. 미확인 원본 크기는 생략한다.
- 기본 배열형 photo-catalog는 읽기 전용 seed 입력이며 저장된 마킹을 초기화하지 않는다. catalogId는 최초 저장 때 생성한다. tags/annotations/assets/사용자 collections는 캐시가 아니며 캐시 정리와 독립 저장한다.
- 웹 IDB는 버전형 문서 저장 어댑터다. desktop이 IDB를 사용할 필요는 없으며 동일한 JSON parse/serialize 의미를 보존하면 된다. unknown 필드/확장 필드를 보존하고 잘못된 값/미래 schemaVersion은 쓰기를 막는다. 구 배열형 저장값은 유효성 검사 후 백업과 새 문서를 한 transaction에 저장한다.
- 저장 adapter가 기존 지원 카탈로그를 JSON 문자열로 반환해도 읽기만 성공한 상태에 머물지 않는다. 배열·schemaVersion 1 문자열은 파싱/유효성 검사 후 정확한 원문 문자열을 `migration-backup:*`에 백업하고 active를 객체형 문서로 바꾸는 단일 CAS transaction을 거친다. 객체형 배열의 기존 이관도 유지한다. 이미 객체형인 schemaVersion 1 문서는 이 이유로 다시 이관하지 않는다. 실패·동시 이관 충돌은 원문을 유지한 읽기 전용 상태와 사본 내보내기를 제공하며, 저장 성공으로 표시하지 않는다.
- 저장은 필드 단위 변경을 in-memory 초안에 적용한 뒤 expected revision으로 CAS한다. 충돌·quota 실패는 초안을 유지하고 미저장 오류·재시도·사본 저장을 제공한다. 다른 창의 저장본을 조용히 덮어쓰지 않는다. 최신 문서를 저장할 수 없는 상태에서는 추가 변경을 막아 미저장 초안을 보존한다.
- 필름스트립·라이브러리·상단 편집기는 같은 store를 구독한다. 체크박스로 고른 batch 사진이 아니라 메인에 열린 사진을 편집한다. 좁거나 세로인 스트립에서는 마킹 버튼으로 동일 컨트롤을 팝업한다.

## 검증 가설

기존 seed 배열·세션객체에 직접 마킹을 붙이면 새로고침/별도뷰/desktop에서 연결이 깨진다. 단일 store와 고정 asset registry를 두면 마킹3상태·별점6상태·태그를 두뷰가 공유하고 새로고침에도 유지해야 한다. 동일 이름의 다른 원본이 서로의 마킹을 가져오지 않고, JSON roundtrip/unknown 필드/오류 데이터 보존·CAS충돌·저장 재시도가 검증돼야 한다.

## RAW 재연결 관찰

실제 RAW 재연결 검사에서 두 번째 store가 이미 존재하는 SHA256 자산에 새 런타임 ID를 연결하면서 문서 revision까지 올렸다. 이어지는 첫 store의 컬렉션 쓰기가 CAS 충돌하는 관찰을 얻었다. 가설: 기존 자산 연결은 문서 수정이 아니므로 저장 없이 binding만 추가하면 불필요한 revision 경쟁이 사라져야 한다. 예상 관찰: 재연결 전후 저장 revision이 같고 마킹 ID/값은 보존되며 다음 컬렉션 추가가 저장된다.

## 현재 검증과 범위

검사 모집단은 카탈로그 모델15개, Chrome 저장/UI20개, 기존 일괄/커브 연동26개, 공개 Sony ARW 실제 등록6개를 합한67개다. GREEN67, RED0, 미검사0이며 다른 판정은0이다. 각각 ui-prototype/evidence/catalog-markings-model-check.json, catalog-markings-browser-check.json, filmstrip-batch-browser-check.json, filmstrip-raw-browser-check.json. 요약은 catalog-markings-verification.json. 3개 리뷰×6개 별점은18개 조합으로 모델 검사에 포함된다.

실행은 worktree에서 node ui-prototype/tests/catalog-markings-check.cjs, node ui-prototype/tests/catalog-markings-browser-check.mjs, node ui-prototype/tests/filmstrip-batch-browser-check.mjs, node ui-prototype/tests/filmstrip-raw-browser-check.mjs. 브라우저 fixture를 Chrome에서 열어 POST 결과를 디스크에서 읽었다. 실제 IDB 재시작 복원/CAS, 알려지지 않은 확장 필드 보존, 저장 실패 초안/재시도, 세로 도킹 팝업, 체크 선택 독립성을 확인했다. quota 실패는 주입했다. 공개 ARW31,793,152byte를 WASM으로 실제 디코딩하고 재연결 후 revision 불변/4별점 유지/후속 컬렉션 저장을 확인했다. 저장 등록 후 생성되는 RAW 썸네일도 기존 마킹 배지를 바로 붙인다.

첫 브라우저 결과19/20은 catalog-markings-first-browser-check.json에 보존했다. 실패는 라이브러리 개폐와 표시 출력 갱신도 바꿀 수 있는 renderVersion을 마킹 전체 구간에 고정하려던 검사였다. 최종 검사는 순서 있는 편집 recipe 자체가 바뀌지 않는지 비교한다. 마킹으로 인한 픽셀 렌더러 변경은 없지만 GPU/물리 HDR의 픽셀 동일성 검증을 주장하지 않는다. 통합 fixture는 GPU 초기화와 무관한 메타데이터 검사이므로 CPU 경로로 실행한다. 최초 RAW 중간 실행은 재연결 쓰기 충돌을 관찰했고, 같은 해시 binding을 비저장으로 바꾼 최종6개 결과가 통과했다.

직접 클릭으로 Pass·4별점·대표 태그를 입력한 뒤 라이브러리의 동일 배지를 확인했다. catalog-markings-editor.png, catalog-markings-library.png가 실제 캡처다. 검토용 주소는 http://127.0.0.1:11304/#manual. 이전8565는 앞선 작업 검토 서버이며 이번 마킹 모듈 경로가 없어 이번 검토에는 사용하지 않는다.

아직 desktop 저장 어댑터/네이티브 앱을 구현한 것은 아니다. JSON 계약의 roundtrip과 unknown 필드 보존만 검증했다. 브라우저 저장소는 origin별이고 사용자 브라우저 데이터 삭제/축출까지 막지 않는다. RAW 원본 File 연결은 세션 한정이며 재시작 후 같은 원본을 다시 가져오면 SHA256에 연결한다. 원본 미연결 자산도 카탈로그에는 남지만 독립 오프라인 사진 카드 화면은 아직 없다. 기존 세션 RAW 가져오기는 경로/이름/크기/mtime 튜플 중복 판정을 유지하므로 기존 동일 튜플 후보를 강제로 재검증하는 기능은 추가하지 않았다. 카탈로그의 서로 다른 등록 원본을 파일명만으로 합치는 동작은 없다. RAW hashing은 현재 입력 전체를 읽으며 대형 파일 스트리밍 해시 최적화는 별도다.


## F061 EDIT-1 Work extension

extensions.workRecipes v1은 기존 schema1 document/asset registry에 Work와 source descriptor를 함께 보관한다. annotations의 review/rating/tagIds와 기존 revision CAS·실패 pending/retry 계약은 유지한다. 상세 형식은 [데이터 계약](data-contracts.md#f061-edit-1-work-recipe-persistence-v1), 화면은 [제품 명세](product-spec.md#jspe-f061-work-저장과-재열기)를 따른다.

이전의 원본 미연결 사용자 사진에 독립 카드가 없다는 제한은 저장된 Work가 있는 자산에 한해 해소한다. 저장된 source로 재연결 카드를 복원하며 original File/썸네일 bytes/localhost URL은 영속화하지 않는다. 모든 카탈로그 자산을 일반 오프라인 라이브러리로 만드는 기능은 아니다. 브라우저 origin 분리·데이터 축출·전체 File hashing 제한은 유지한다.


## F061 pristine RAW와 저장 자산 재연결

assetId/SHA256·마킹·컬렉션은 모델 전환과 별개로 유지한다. 저장된 legacy 자동 기본 Work도 미편집 RAW 조건을 충족하면 원본 재연결 후 scene 재현상 대상이다. 저장된 사용자 Work/unknown/stateful 형식은 보호하고 cached 기본 Work보다 저장 정본을 우선한다. editIntent와 정확한 factory 판정은 데이터 계약을 따른다. model 전환을 자산 중복 등록이나 새 DB 이관으로 처리하지 않는다.

## 카탈로그 사본과 참조 복구

저장 오류의 `카탈로그 사본 저장`은 `CatalogStore.exportText()`의 현재 카탈로그/미저장 초안을 `jspe-catalog.json`으로 받는 동작이다. 읽기 전용 오류에서는 읽지 못한 raw 문자열 또는 JSON 값을 보존한다. 사진 원본·thumbnail cache·별도 NR payload·PresetStore 문서는 자동으로 묶지 않는다. 버튼의 설명과 접근성 설명에 이 범위와 원본 별도 보관·재연결을 안내한다. schemaVersion 1과 기존 JSON 형식은 유지한다.

같은 Lightroom source SHA를 다시 가져올 때 이전 source의 opaque 필드는 유지한다. filename/sha256/byteLength/lastModified/walMode/dbVersion/stableId/sqliteVersion/schemaSignature는 새 snapshot이 권위이며, 새 값이 없다고 옛 값을 채우지 않는다. source SHA가 바뀌면 새 source에는 옛 확장을 이식하지 않고 기존 previousSnapshots에 이전 원자료를 남긴다.

카탈로그 JSON의 중첩 상한은 128이다. Work의 기존 JSON96/작업 트리32 제한과 카탈로그·프로필 백업 wrapper를 수용하되 무제한 중첩을 허용하거나 내용을 잘라 저장하지 않는다. 원본이 없을 때 저장된 Work/Lightroom 참조는 원래 assetId와 자리표시자로 남는다. 새 빈 작업으로 바꾸거나 NR을 끄지 않는다. 실제 NR payload가 없으면 별도의 명시 오류이며 JSON 사본 성공이 NR 복원 성공은 아니다.

현재 확인한 웹 가져오기 UI는 Lightroom .lrcat와 원본 폴더 연결이다. 이 JSON 사본의 전용 전체 복구 UI·portable payload archive는 제공하지 않는다. model/adapter가 JSON을 읽어 참조를 복원하는 계약과 사용자 UI의 지원 범위를 구분한다. PresetLibrary/별도 프리셋 DB도 독립 데이터이며 카탈로그 사본 하나로 전체 복구된다고 안내하지 않는다.

## JSPE-F065 · 가상 사본

카탈로그 v1의 선택 필드 `virtualCopies[]`는 `assetId`(사본 ID), `isVirtualCopy=true`, `sourceAssetId`(원본의 안정 ID), `sourcePhotoId`, `copyIndex`, `copyLabel`을 저장한다. 파일, URL, RAW delta 바이트는 사본 레코드에 넣지 않는다. 카탈로그가 다시 열리면 `virtualCopyPhotos(store, photos)`가 연결된 원본을 찾아 같은 미디어 참조로 런타임 사진을 구성한다.

- `CatalogStore.createVirtualCopy(photoId, {record})`는 전달받은 Work 레코드 또는 현재 저장된 레코드와 마킹을 분기한다. 레시피가 없는 사진은 최초 편집 시 독립 Work를 저장한다. 사본에서 다시 분기해도 파일 참조는 원본을 가리킨다.
- `store.listVirtualCopies(photoId)`는 같은 원본의 사본을 반환한다. 인수를 생략하면 카탈로그의 사본을 반환한다. 마킹·컬렉션·`workRecipes.items` 키와 `source.photoId`는 사본 ID를 사용한다. 파일 검증용 `source.identity.assetId`와 센서 delta 기준은 `store.sourceAssetId(photoId)`로 확인한 원본 ID다.
- `store.deleteVirtualCopy(id)`는 원본 ID를 거부한다. `store.deletePhoto(id)`로 원본을 삭제하면 연결된 사본의 레코드·마킹·컬렉션 참조·레시피도 같은 변경으로 제거한다. 파일과 공유 payload는 삭제하지 않는다. 라이브러리에서 숨기기와 카탈로그 삭제는 별개다.
