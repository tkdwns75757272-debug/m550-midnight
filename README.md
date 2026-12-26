# M550i Midnight 2.4.1

**2.4.1**에서 앱 내부 메뉴, 색상 선택지, 작동 상태와 오류 안내를 한국어로 정리했습니다. 앱 목록의 이름은 **M550i Midnight**, 내부 메뉴 제목은 **M550i 미드나이트**입니다. 운전석 계기판, 중앙 화면의 계기 그래픽과 웰컴 영상은 2.4.0과 같습니다.

BMW iDrive 7용 비공식 계기판 앱입니다. **웰컴 + 통합 계기판 켜기**를 선택하면 웰컴이 한 번 재생되고 양쪽 원형 계기판이 이어집니다. 통합 화면은 15초 후에도 유지됩니다.

> **모의 시험까지 마친 실험 버전입니다.** 한 가지 G30 화면에 맞춘 배치여서 실제 차의 모든 경고등, 체크컨트롤, 제한속도와 운전자 보조 알림을 보장할 수 없습니다. 안전하게 주차한 상태에서 확인하세요. 가려짐, 겹침, 지연이나 값 차이가 있으면 **표시 중지 및 자동 실행 끄기**를 누르고 순정 화면을 사용하세요. 주행 중에는 조작하지 마세요.

## 업데이트와 첫 실행

1. 안전하게 주차한 상태에서 업데이트하세요. 기존 앱은 삭제할 필요가 없습니다. 다른 계기판 테마를 동시에 사용하지 마세요.
2. **MGU Store → Settings → Check now → Installed → M550i Midnight → Update**에서 **2.4.1**을 확인합니다. 처음 추가하는 경우 출처는 `tkdwns75757272-debug/m550-midnight`, 브랜치는 `main`입니다.
3. 2.4.0에서 업데이트할 때 기기에 남아 있는 색상과 자동 실행 설정을 그대로 사용합니다. 처음 사용하거나 자동 실행이 꺼져 있다면 주행 준비 상태, P단, 속도 0에서 **M550i Midnight → 웰컴 + 통합 계기판 켜기**를 한 번 누르세요.
4. 차량 신호와 양쪽 표시 영역을 확인한 뒤 웰컴이 시작되면 자동 실행을 저장합니다. **통합 계기판 표시 중 · 자동 실행 켜짐**이 뜨면 iDrive 메뉴를 나가도 계기판이 유지됩니다. **소형 계기판 미리보기 · 15초**는 별도 메뉴입니다.
5. 자동 실행을 해제하려면 **표시 중지 및 자동 실행 끄기**를 누릅니다. 순정 계기판과 안내가 정상적으로 보이는지 확인합니다.

## 언제 표시되나요?

- 정상적인 주행 준비 전환을 확인하면 P단에서 약 4.4초간 웰컴을 재생합니다. 문을 열었을 때 나오는 BMW 기본 웰컴은 그대로입니다. 앱이 늦게 시작해 이미 주행 준비 상태라면 정차한 P단에서 계기판부터 표시할 수 있습니다.
- 웰컴 재생 중 P단을 벗어나면 즉시 영상을 내립니다. 전진 기어와 속도가 확인되면 통합 계기판으로 이어집니다. 신호 대기 중 0 km/h가 되거나 P단으로 돌아와도 웰컴을 반복하지 않습니다.
- 후진, 감지한 차량 경고나 표시 잠금, 신호 손실 또는 다른 화면과의 충돌 시 두 표시 영역을 함께 해제합니다. 변속 신호가 일시적으로 어긋나면 확인될 때까지 숨깁니다. 중지 후에는 주행 중에 다시 켜지지 않습니다. 문제가 해소되면 주차한 상태에서 다시 켜거나 다음 주행 준비 시점까지 기다리세요.
- **차량 경고 신호 미확인**은 사용 가능한 체크컨트롤 신호를 확인할 수 없다는 뜻입니다. **계기판 표시 불가**는 표시 장치 또는 호환되는 영역을 확보하지 못했다는 뜻입니다. 이 경우 순정 화면을 유지합니다.

## 한 화면에 표시하는 정보

| 위치 | 표시 내용 |
| --- | --- |
| 왼쪽 원 | 속도 눈금, 냉각수 온도, 연료량 |
| 오른쪽 원 | 회전수 눈금, 엔진오일 온도, RPM |
| 좌우 각 두 곳 | 바퀴별 공기압(bar)과 온도(°C). FL·FR은 좌우 앞바퀴, RL·RR은 좌우 뒷바퀴입니다. |
| 가운데 | 큰 속도 숫자, 주행 모드, 부스트와 최고값, 부스트 바 |
| 아래 | 주행가능거리와 외기온, 순정 시계와 기어 문자 |

주행 모드가 SPORT+로 확인되면 **전손모드**라는 사용자 지정 이름을 표시합니다. 센서값이나 단위가 확인되지 않으면 대시로 표시합니다. 2.0에서도 실제 신호가 없었던 흡기온 칸은 RPM에 사용합니다. 계기판이 켜진 직후에는 타이어 값이 아직 수신되지 않았을 수 있습니다.

## 화질과 표시 영역

- 실차용 통합 화면은 1920×720이며 각 960×720인 두 영역으로 구성됩니다. 속도와 회전수를 따라 바늘과 눈금 띠가 함께 움직입니다. 왼쪽 경고등 옆으로 비치던 순정 눈금 두 조각의 윤곽을 보정했습니다.
- 통합 웰컴은 고해상도 원본에서 896×336으로 다시 제작했습니다. 앱은 24fps 기준으로 저장한 106개 프레임 중 현재 재생 시점에 맞는 화면을 표시합니다. 실제 갱신 속도는 [렌더러의 전송량 제한](https://github.com/robertnisipeanu/idrive-apps/blob/main/native/cluster-render/PROTOCOL.md#assets)과 차량의 처리 속도에 따라 달라집니다. 소형 지도형은 예전 리소스를 사용합니다.
- 순정 계기판은 계속 작동합니다. 테마가 중앙 지도와 순정 눈금 위에 그려지는 동안에도 카메라, 양쪽 경고등, 제한속도, 하단 메시지, 시계, 기어, 안전벨트와 에어백 자리에 같은 투명 영역을 유지합니다. [일부 팝업은 테마 아래에 나타날 수 있습니다](https://github.com/robertnisipeanu/idrive-apps/blob/main/native/cluster-render/PROTOCOL.md#cut-outs). 경고 신호 감지와 화면 위치 추정에는 한계가 있습니다.
- **중앙 화면에서 차량 정보 보기**는 iDrive 중앙 디스플레이의 별도 메뉴입니다. 이 앱은 차량 코딩, 순정 지도 설정, bimmer-lab 앱이나 HUD 설정을 변경하지 않습니다.

## 오프라인 확인

저장소 루트에서 `node tests/korean.test.cjs`로 메뉴 문구와 주행 모드 표시를 확인할 수 있습니다. Node.js로 `node tests/drive.test.cjs`를 실행하면 모의 차량과 렌더러에서 웰컴 전환, 주행 유지, 재실행 및 중단 조건을 확인합니다. `node tests/checkcontrol.test.cjs`, `node tests/wide.test.cjs`, `node tests/sides.test.cjs`, `node tests/sideguard.test.cjs`, `node tests/telemetry.test.cjs`, `node tests/display.test.cjs`, `node tests/mapguard.test.cjs`는 신호와 프레임, 표시 영역을 검사합니다. 실차 시험은 별도로 필요합니다.

## 코드와 출처

- [표시 위치 및 우선순위](https://github.com/robertnisipeanu/idrive-apps/blob/main/native/cluster-render/README.md#arbitration) · [표시 옵션 문서](https://github.com/robertnisipeanu/idrive-apps/blob/main/native/cluster-render/PROTOCOL.md#L92-L105)
- [MGU Store](https://github.com/cauliflowermossgrape/mgu-store#sources) · [배포 형식](https://github.com/cauliflowermossgrape/mgu-store/blob/main/docs/PUBLISHING.md)
- [bimmer-lab/apps](https://github.com/bimmer-lab/apps/tree/bfecc14c23053159a461fe39f8977fa9686d66bf)의 빌드 도구와 런타임 일부가 포함되어 있습니다. [MIT 라이선스](LICENSE)와 [kit 라이선스](kit/LICENSE)를 참고하세요.
- [클러스터 렌더링 클라이언트](shared/cluster_render_client.js)는 MPL 2.0을 따릅니다. 글꼴과 제삼자 코드에 관한 고지는 [NOTICE](apps/m550_midnight/NOTICE)에 있습니다.
- BMW, bimmer-lab, MGU Store 운영진의 공식 배포물이 아닙니다. BMW SDK는 배포하지 않습니다.

## G30 배기 플랩 앱

이 저장소에는 계기판 앱과 별도로 **G30 배기 플랩** 앱(`apps/g30_flap`)이 있습니다.

- 에코 프로 계열만 빼고 모든 주행 모드에서 양쪽 플랩을 항상 열림
- 엔진 시동(rpm 400) 순간 즉시 OPEN 전송, 5초마다 재송신
- 스티어링 휠 Cancel 3초 길게: 상시 열림 ON/OFF (끄면 순정)
- D·고rpm에서도 자동 닫힘 없음

설치·처음 한 번의 Cancel 학습·한계는 [앱 안내](apps/g30_flap/README_KO.md)를 보세요.
로컬 시험: `node tests/g30_flap.test.cjs`
