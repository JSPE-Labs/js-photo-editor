# 내보내기 포맷의 무상 상업 이용 경로

확인일: 2026-10-19 KST. 대상 제품: 광고 수익 웹판, 후원금 기반 앱판. 두 제품 모두 상업 이용을 허용하는 조건으로 검토한다. 후원금 방식이라는 이유로 비상업 전용 조건의 예외라고 가정하지 않는다.

여기서 무상은 별도 유료 계약/사용료 없이 공개 라이선스의 조건에 따라 구현·배포할 수 있는 경로가 있다는 뜻이다. 라이선스 자체가 없다는 뜻이나, 세계 각국의 제3자 특허를 전수 조사했다는 뜻은 아니다. 특정 배포 바이너리의 종속 라이브러리·빌드 옵션 검사는 아직 하지 않았다.

검토 모집단은 사진 내보내기 후보로 선택한8종(JPEG, PNG, TIFF, WebP, JPEG XL, OpenEXR, AVIF, HEIC/HEVC)이다. 공식 문서상 무상 상업 구현 경로 확인 기준: GREEN7, UNKNOWN1(HEIC), RED0, NOT-SUPPORTED0, NOT-YET0, BLOCKED0, 미검토0. 이8종 외 포맷은 이번 조사 범위 밖이다.

| 포맷 | 구현 후보/공식 조건 | 결과 |
| --- | --- | --- |
| JPEG/JPG | libjpeg-turbo: IJG + BSD-3-Clause 계열. 바이너리 배포 시 IJG 인정 문구와 적용되는 BSD 고지 등을 포함 | GREEN |
| PNG | libpng: PNG Reference Library License v2. 어떤 목적이든 무상 사용 허용. 소스 고지 보존·수정 표시 등 조건 | GREEN |
| TIFF/TIF | LibTIFF License: 사용·수정·배포·판매를 무상 허용. 고지 보존. 압축 코덱과 추가 의존성은 별도 검사 | GREEN |
| WebP | libwebp: BSD 계열 COPYING + Google의 무상 특허 허여 PATENTS. 허여 범위·특허 소송 시 종료 조건 확인 | GREEN |
| JPEG XL/JXL | libjxl: BSD-3-Clause + PATENTS. JPEG 위원회도 royalty-free reference implementation으로 명시 | GREEN |
| OpenEXR/EXR | 공식 OpenEXR: BSD-3-Clause. 배포물의 저작권/라이선스 고지 보존 | GREEN |
| AVIF | libavif: BSD-2-Clause 본체 + 선택 AV1 인코더. AOMedia는 무상 특허 정책과 Patent License1.0 제공. 인코더/내부 의존성·특허 허여 조건 확인 | GREEN |
| HEIC(HEVC 압축) | HEVC 특허 라이선스와 제품/배포 방식별 면제 범위를 별도 검토. libheif 자체 LGPL과 실제 인코더 라이선스도 구분 | UNKNOWN |

## 중요한 구분

- 저작권 라이선스와 코덱 특허 라이선스는 별개다. 오픈소스 인코더가 있다는 사실만으로 제3자 특허 문제까지 해소되지는 않는다.
- AVIF의 무상 공식 정책은 확인했으나 AV1에는 제3자의 특허 라이선스 주장도 존재한다. AOMedia 특허 허여는 허여자가 통제하는 권리에 한정된다. Access Advance의 VDP는 AV1 등을 포함하는 **인터넷 동영상 배포** 프로그램이다. 이 프로그램 설명만으로 정지영상 AVIF 내보내기에도 비용이 발생한다고 판단하지 않는다. 반대로 제3자 특허가 없다고 확정하지도 않는다.
- HEIF는 컨테이너 계열이고 HEIC는 통상 HEVC 압축을 사용한다. HEIC 검토 결과를 AVIF에 그대로 적용하지 않는다. libheif는 여러 코덱을 사용할 수 있으며 기본 HEVC 인코더 x265는 GPL이다. BSD 인코더를 선택해도 HEVC 특허 검토는 별개다.
- 이 문서의 공개 라이선스는 광고·후원 기반 배포를 배제하지 않는다. 고지/특허 문구와 필요한 변경 표시를 보존하고, 최종 배포에 포함되는 모든 의존성의 조건을 확인한다. WASM을 사용자 브라우저로 보내는 웹판도 라이브러리 배포 조건을 확인한다.
- GPL도 상업 이용을 금지하는 라이선스는 아니다. 다만 해당 코드를 결합·배포하는 방식에 따른 소스 제공/라이선스 의무가 있으므로, 비용 문제와 제품 공개 범위 문제를 혼동하지 않는다.

## 구현 방향

권고: 기본 출력은 JPEG·PNG·TIFF·WebP, 추가 출력은 JPEG XL·OpenEXR·AVIF로 계획한다. HEIC는 라이선스 경로 확인 후 별도 결정한다. 이 권고는 새 인코더 도입/구현 승인이나 브라우저 기본 API 지원 보장을 뜻하지 않는다. 배포 버전이 정해지면 encoder 및 종속성 LICENSE/PATENTS/NOTICE를 고정 버전 기준으로 다시 확인한다.

## 확인한 공식 자료

- JPEG: https://github.com/libjpeg-turbo/libjpeg-turbo/blob/main/LICENSE.md
- PNG: https://www.libpng.org/pub/png/src/libpng-LICENSE.txt ; https://www.w3.org/TR/png-3/
- TIFF: https://libtiff.gitlab.io/libtiff/project/license.html
- WebP: https://chromium.googlesource.com/webm/libwebp/+/refs/heads/main/COPYING ; https://chromium.googlesource.com/webm/libwebp/+/refs/heads/main/PATENTS
- JXL: https://jpeg.org/jpegxl/ ; https://raw.githubusercontent.com/libjxl/libjxl/main/LICENSE ; https://raw.githubusercontent.com/libjxl/libjxl/main/PATENTS
- EXR: https://raw.githubusercontent.com/AcademySoftwareFoundation/openexr/main/LICENSE.md
- AVIF: https://github.com/AOMediaCodec/libavif/blob/main/LICENSE ; https://aomedia.org/license/patent/ ; https://aomedia.org/about/faqs/
- AV1 제3자 주장/범위: https://accessadvance.com/licensing-programs/vdp-pool/ ; https://aomedia.org/the-alliance-for-open-media-statement/
- HEVC: https://accessadvance.com/topic-what-do-we-license/ ; https://accessadvance.com/faq/
- libheif/연결 코덱: https://github.com/strukturag/libheif
- GPL 상업 사용과 배포 조건: https://www.gnu.org/licenses/gpl-faq.en.html ; https://www.gnu.org/licenses/gpl

## 실제 출력 의존성 제출

실제 출력은 @jsquash/jpeg1.6.0, @jsquash/webp1.5.0와 fflate0.8.2의 고정 runtime subset을 사용한다. manifest의 archive integrity/SHA256와 원문 LICENSE 및 하위 codec 고지는 ui-prototype/vendor/export-codecs에 보존한다. 다운로드/설치 없이 로컬 WASM으로 실행한다. 이 개발 제출의 실제 형식은 JPEG/PNG/TIFF/WebP다. 기존8종 포맷 조사 결과와 encoder 구현 여부를 혼동하지 않는다. 상업 배포 전 정확한 대응 소스·빌드 의존성 재현성 확인은 PROVENANCE.md의 남은 항목이다.
