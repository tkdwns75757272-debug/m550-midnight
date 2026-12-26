# M550i Midnight 2.3.0

**통합 계기판 · P단 미리보기**는 2.0처럼 큰 원 두 개와 타이어 네 개의 수치를 운전석에서 한 화면으로 보여 줍니다. iDrive 7용 비공식 앱입니다.

| 위치 | 표시 내용 |
| --- | --- |
| 왼쪽 원 | 속도 눈금, 냉각수 온도, 연료량 |
| 오른쪽 원 | 회전수 눈금, 엔진오일 온도, RPM |
| 좌우 각 두 곳 | 바퀴별 공기압(bar)과 온도(°C). FL·FR은 좌우 앞바퀴, RL·RR은 좌우 뒷바퀴입니다. |
| 가운데 | 큰 속도 숫자, 주행 모드, 부스트와 최고값, 부스트 바 |
| 아래 | 주행가능거리와 외기온, 순정 시계와 기어 문자 |

주행 모드가 SPORT+로 확인되면 **전손모드**라는 사용자 지정 이름을 표시합니다. 센서값이나 단위가 확인되지 않으면 대시로 표시합니다. 2.0에서도 실제 신호가 없었던 흡기온 칸은 RPM에 사용합니다. 계기판이 켜진 직후에는 타이어 값이 아직 수신되지 않았을 수 있습니다.

> **통합 화면은 주차 상태에서 15초 동안 위치를 확인하는 시험 기능입니다.** 실차에서 모든 경고등과 제한속도 표지, 체크컨트롤, 운전자 보조 알림의 위치를 검증하지 못했습니다. 필수 표시가 조금이라도 가려지면 **표시 중지 및 자동 실행 끄기**를 누르고 순정 계기판을 사용하세요.

## 설치와 확인

1. 안전하게 주차하고 이전 버전에서 **표시 중지 및 자동 실행 끄기** 또는 **Stop and disable**을 누릅니다.
2. 기존 출처로 설치한 경우 **MGU Store → Settings → Check now → Installed → M550i Midnight → Update**에서 **2.3.0**을 확인합니다. 처음 추가한다면 출처는 `tkdwns75757272-debug/m550-midnight`, 브랜치는 `main`입니다.
3. **M550i Midnight → 통합 계기판 · P단 미리보기**를 선택합니다. 주행 준비 상태, P단과 속도 0, 호환되는 표시 영역이 확인되어야 시작합니다. 다른 계기판 테마와 동시에 사용하지 마세요.
4. 양쪽 경고등, 제한속도 표지, 하단 안내문, 기어 글자가 온전히 보이는지 확인하세요. 15초가 지나거나 메뉴를 벗어날 때, P단이나 정지 조건을 잃을 때, 잠금이나 표시 충돌을 감지할 때 미리보기를 종료합니다.
5. **계기판 영역 미확인**은 표시 가능 여부를 확인하지 못했다는 뜻입니다. 앱은 강제 점유나 다른 위치로의 자동 전환을 시도하지 않습니다.

## 표시 방식과 한계

BMW 계기판은 계속 작동합니다. 이 테마는 1920 × 720 패널 위에 두 개의 960 × 720 이미지를 표시합니다. 중앙 지도와 순정 눈금, 기존 보조계와 중복 정보 위에 자체 화면을 그립니다. 순정 지도 설정은 바꾸지 않습니다. [기어 글자를 가렸을 때 검은 박스가 생긴 사례](https://github.com/bimmer-lab/apps/blob/main/apps/cluster_themes/README.md)를 고려해 순정 기어 글자는 한 번만 보이도록 자리를 비웠습니다.

- 한 가지 G30 배치를 기준으로 카메라, 양옆 경고등, 제한속도, 하단 메시지, 시계, 기어, 안전벨트와 에어백 표시 자리에 투명 영역을 두었습니다. 순정 테두리 일부가 이 여백에 남을 수 있습니다.
- 별도로 감지되는 경고, 안내 및 잠금에는 출력을 중단합니다. [일부 팝업이 테마 아래에 표시될 수 있습니다](https://github.com/robertnisipeanu/idrive-apps/blob/main/native/cluster-render/PROTOCOL.md#cut-outs). 앱은 차량의 모든 경고를 인식하거나 실제 위치를 자동으로 찾아낼 수 없습니다. 통합 화면은 주행 중 표시하거나 자동 실행할 수 없습니다.
- **중앙 화면 계기판**은 iDrive 중앙 화면의 기존 보조 메뉴입니다. 타이어 값을 보려고 전환할 필요가 없습니다. **기존 소형 지도형**은 2.1의 별도 웰컴 및 소형 화면입니다. 자동 표시 설정은 업데이트 후 꺼지며 소형 지도형 미리보기를 마쳐야 다시 선택할 수 있습니다. 기존 bimmer-lab 앱이나 HUD 설정은 바꾸지 않습니다.

## 오프라인 확인

저장소 루트에서 Node.js로 `node tests/sides.test.cjs`, `node tests/sideguard.test.cjs`, `node tests/telemetry.test.cjs`, `node tests/display.test.cjs`, `node tests/mapguard.test.cjs`를 실행할 수 있습니다. 바퀴별 신호와 단위, 무효값, 투명 영역, 부분 갱신, 렌더러 중단 조건을 검사합니다. 실차 시험을 대신할 수 없습니다.

## 코드와 출처

- [표시 위치 및 우선순위](https://github.com/robertnisipeanu/idrive-apps/blob/main/native/cluster-render/README.md#arbitration) · [표시 옵션 문서](https://github.com/robertnisipeanu/idrive-apps/blob/main/native/cluster-render/PROTOCOL.md#L92-L105)
- [MGU Store](https://github.com/cauliflowermossgrape/mgu-store#sources) · [배포 형식](https://github.com/cauliflowermossgrape/mgu-store/blob/main/docs/PUBLISHING.md)
- [bimmer-lab/apps](https://github.com/bimmer-lab/apps/tree/bfecc14c23053159a461fe39f8977fa9686d66bf)의 빌드 도구와 런타임 일부가 포함되어 있습니다. [MIT 라이선스](LICENSE)와 [kit 라이선스](kit/LICENSE)를 참고하세요.
- [클러스터 렌더링 클라이언트](shared/cluster_render_client.js)는 MPL 2.0을 따릅니다. 글꼴과 제삼자 코드에 관한 고지는 [NOTICE](apps/m550_midnight/NOTICE)에 있습니다.
- BMW, bimmer-lab, MGU Store 운영진의 공식 배포물이 아닙니다. BMW SDK는 배포하지 않습니다.
