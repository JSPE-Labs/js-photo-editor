# CPU 계산과 HDR 표시를 분리한다

CPU fallback의 보정 수학은 유지하면서 표시 복사본을 기존 WebGPU 표면으로 전달한다. 2D context의 HDR 노출 제약 때문에 실험 플래그를 제품에 넣거나 계산 엔진을 바꾸지 않는다. 실제 WebGPU 표면의 format/colorSpace/toneMapping 확인을 표시 지원의 경계로 사용한다.

CPU copy는 이미 색변환·transfer·백색 매핑을 마쳤다. 기존 scene render shader에 넣으면 이를 중복 적용하므로, SceneGpu 안의 작은 display-copy pass가 RGB×alpha만 수행한다. display-only 초기화는 compute pipeline/Oklab probe를 만들지 않으며 기존 계산 경로는 같은 device 준비 단계를 공유한다.

GPU 실패 후 scene 재평가와 worker 분석 cache 변경을 피하려고 2D fallback을 먼저 준비하고 worker 전에 공통 실제 색역을 확정한다. 이렇게 얻은 하나의 copy는 GPU 표시가 늦게 실패해도 2D가 그대로 소비한다. 실제 surface와 다른 P3/sRGB 라벨을 붙이지 않는다. 이 방식은 GPU만 지원하는 색역보다 공통 fallback의 색역이 좁을 때 공통 색역을 선택하는 보수적 경계다.

forceCpu의 기존 ‘GPU 없음’ 의미는 유지한다. 계산만 CPU로 고정하는 내부 forceCpuProcessing 선택을 별도로 두되 사용자 옵션이나 recipe 필드로 노출하지 않는다. 결과 backend는 계산 경로를 유지하고 presentationBackend를 추가해 CPU 편집을 GPU 수학 성공으로 오인하지 않게 한다.

fit/detail의 독립 lane과 queue 완료를 지키며 연결된 이전 front를 같은 slot의 다음 프레임 준비까지 보존한다. copy buffers는 제출별로 소유하고 current/epoch/version과 ownerDocument가 달라지면 stale 결과를 게시하지 않는다. 실제 device loss에는 같은 copy의 2D fallback을 사용한다.

표시의 실제 texture 값 검증은 물리 HDR·모니터 휘도·사진 아티팩트 검증과 다르다. 작은 fixture의 성공을 전체 RAW/Work·다른 GPU·OS·공개 EXE qualification으로 확대하지 않는다.

첫 native readback에서 최종 rgba16float 저장이 0 방향 절삭 패턴을 보였다. 자체 RNE 표시 저장 계약을 유지하기 위해 기존 halfStore 정수 함수를 alpha 결합 후 재사용하고, 그 half 값을 정확한 f32로 풀어 attachment에 쓴다. oracle나 허용 오차를 완화하지 않는다. WGSL은 일반적인 부동소수 반올림 방향을 고정하지 않으므로 pack2x16float/quantizeToF16의 이름만으로 RNE를 가정하지 않는다. [WGSL 반올림 규칙](https://www.w3.org/TR/WGSL/#floating-point-accuracy), [16float texel 형식](https://www.w3.org/TR/WGSL/#texel-formats).


표시 결과를 더 이상 게시하지 않는 판단과 GPU job의 완료 소유권은 분리한다. caller가 job을 채택하기 전 또는 stale 반환 후에도 producer는 마지막 Promise rejection을 관찰해야 한다. consumer도 stale 검사 전에 done/capture를 모두 관찰하며, current failure는 원 오류를 보존해 기존 fallback으로 보낸다. 관찰용 catch를 추가했다고 반환된 done이 fulfilled가 되는 것은 아니다. queue retirement나 shader·수학을 바꾸는 대신 Promise 제어 경계만 닫는다.
