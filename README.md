# M550i Midnight 2.2.0

G30 iDrive 7용 비공식 계기판 앱입니다. **좌우 대형 원형 · P단 미리보기**에서 왼쪽은 속도와 수온, 오른쪽은 RPM과 유온을 표시합니다. 기본 설정에서 두 게이지의 지름은 각각 약 468픽셀입니다. 바늘이 가리키는 값에 따라 원호와 눈금이 밝아집니다.

> **대형 표시는 정차 상태에서 15초 동안 위치를 확인하는 시험 기능입니다.** 실차의 모든 경고등, 체크컨트롤, 제한속도 표지, 운전자 보조 알림을 검증하지 못했습니다. 경고나 필수 정보가 조금이라도 가려지면 즉시 **표시 중지 및 자동 실행 끄기**를 누르고 순정 표시를 사용하세요. 주행 판단에는 순정 계기판을 사용하세요.

## 업데이트와 확인

1. 안전하게 주차하고 기존 버전에서 **표시 중지 및 자동 실행 끄기** 또는 **Stop and disable**을 선택합니다.
2. 기존 출처를 그대로 쓰는 경우 **MGU Store → Settings → Check now → Installed → M550i Midnight → Update**에서 버전 **2.2.0**을 확인합니다. 처음 추가할 때의 출처는 `tkdwns75757272-debug/m550-midnight`, 브랜치는 `main`입니다.
3. **M550i Midnight → 좌우 대형 원형 · P단 미리보기**를 선택합니다. 주행 준비 상태, P단과 속도 0, 호환되는 빈 표시 영역이 확인되어야 시작됩니다. 다른 테마가 계기판을 사용 중이면 동시 출력을 시도하지 마세요.
4. 양쪽 경고등 자리, 속도 제한 표지, 하단 안내문과 주행 정보, 바깥 연료·온도 표시를 확인하세요. 메뉴를 벗어나거나, P단 또는 정지 조건을 잃거나, 표시 충돌이나 잠금이 감지되면 미리보기를 종료합니다.
5. **계기판 영역 미확인**은 렌더러가 해당 영역을 사용할 수 있음을 확인하지 못했다는 뜻입니다. 강제 점유나 다른 위치로의 자동 전환은 하지 않습니다.

## 표시 원리와 한계

- BMW가 그리는 계기판은 계속 작동합니다. 앱은 1920 × 720 패널 좌우에 별도 그림 두 장을 표시합니다. 기존의 속도계와 회전계 눈금을 가리는 범위를 G30의 한 화면에 맞춰 추정했습니다. 양옆 경고등과 인접한 흰 테두리, 지도와 하단 상태 줄 등은 남을 수 있습니다.
- 기본 **대형 원 안쪽 → 속도·RPM과 수온·유온**을 사용하면 두 원을 크게 채웁니다. **순정 속도·주행정보 유지**를 고르면 원 안에 창을 내어 순정 표시를 보여 줍니다. 다음 미리보기부터 적용됩니다.
- 앱에는 실제 경고등 위치를 읽어 자동으로 피하는 기능이 없습니다. 차량과 계기판 설정, 소프트웨어 버전 및 알림 종류에 따라 위치가 달라질 수 있습니다. 렌더러가 모든 경고를 앱에 알려 준다고 가정할 수 없습니다. 실차 주행용 대형 자동 표시는 제공하지 않습니다.
- **기존 소형 지도형**은 2.1의 별도 웰컴 및 지도 영역 표시입니다. 자동 표시 설정은 업데이트 시 꺼집니다. 대형 미리보기로는 소형 자동 표시가 활성화되지 않습니다. 소형 자동 표시 버튼은 소형 지도형 미리보기를 완료한 뒤에만 동작합니다.
- **중앙 화면 계기판**은 iDrive 중앙 화면의 별도 메뉴입니다. 부스트, 타이어, 온도, 주행 거리 등을 확인할 수 있습니다. 기존 bimmer-lab 앱이나 HUD 설정은 변경하지 않습니다.

## 오프라인 확인

Node.js에서 `node tests/sides.test.cjs`, `node tests/sideguard.test.cjs`, `node tests/display.test.cjs`, `node tests/mapguard.test.cjs`를 각각 실행할 수 있습니다. 투명 영역, 눈금 위치, 바늘과 원호가 움직일 때의 부분 갱신, 렌더러 상태 응답을 모의 시험합니다. 실차 검증을 대신할 수 없습니다.

## 코드와 출처

- [표시 위치 및 우선순위](https://github.com/robertnisipeanu/idrive-apps/blob/main/native/cluster-render/README.md#arbitration) · [표시 옵션 문서](https://github.com/robertnisipeanu/idrive-apps/blob/main/native/cluster-render/PROTOCOL.md#L92-L105)
- [MGU Store](https://github.com/cauliflowermossgrape/mgu-store#sources) · [배포 형식](https://github.com/cauliflowermossgrape/mgu-store/blob/main/docs/PUBLISHING.md)
- [bimmer-lab/apps](https://github.com/bimmer-lab/apps/tree/bfecc14c23053159a461fe39f8977fa9686d66bf)의 빌드 도구와 런타임 일부가 포함되어 있습니다. [MIT 라이선스](LICENSE)와 [kit 라이선스](kit/LICENSE)를 참고하세요.
- [클러스터 렌더링 클라이언트](shared/cluster_render_client.js)는 MPL 2.0을 따릅니다. 글꼴과 제삼자 코드에 관한 고지는 [NOTICE](apps/m550_midnight/NOTICE)에 있습니다.
- BMW, bimmer-lab, MGU Store 운영진의 공식 배포물이 아닙니다. BMW SDK는 배포하지 않습니다.
