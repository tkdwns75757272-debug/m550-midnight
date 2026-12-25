# M550i Midnight · 2.0.0

G30 iDrive 7용 비공식 계기판 시험 앱입니다. 정차 중에 짧은 웰컴 애니메이션을 보여 주고 좌우 원형 계기판으로 이어집니다. 차량이 제공하는 신호에 따라 기어, 회전수, 유온, 수온, 부스트 등을 표시합니다. 문을 열 때 나오는 순정 웰컴은 유지됩니다.

> **주차 상태에서만 시험하세요.** PC 모의 신호로 검사했습니다. 실제 차량에서 설치 성공 여부, 경고등 가시성, 화면 여백, 속도 표시 정확도는 검증되지 않았습니다. 안전 표시는 순정 계기판을 기준으로 확인하세요.

## MGU Store로 설치

1. 차량이 안전하게 주차된 상태에서 인터넷에 연결합니다. MGU Store와 호환되는 cluster-render가 필요합니다. 대상은 iDrive 7의 1920 × 720 계기판입니다.
2. MGU Store → Settings → Add source에서 이 페이지 상단의 `소유자명/저장소명`을 입력하고 `main`을 선택하세요. 공개 저장소는 차량에서 GitHub 로그인이 필요 없습니다.
3. **M550i Midnight 2.0.0**을 열고 Install을 누릅니다. 앱이 보이지 않으면 Settings → Check now로 목록을 갱신하세요. 빌드에 쓰는 SDK는 차량 쪽에서 제공됩니다.
4. 첫 실행은 기본적으로 표시가 꺼져 있습니다. P단, 정지, 주행 준비 신호가 확인되면 **Preview in P**로 약 4.4초의 웰컴과 15초의 계기판 표시를 확인하세요. 미리보기는 자동으로 끝납니다. **Stop and disable**로 표시와 자동 실행을 끌 수 있습니다.

### 기존 앱과 함께 사용할 때

- 앱 ID는 `m550_midnight`입니다. 독립적인 저장소이며 bimmer-lab의 기존 앱이나 설정을 변경하지 않습니다.
- USB에서 Midnight를 설치한 적이 있다면 기존 Midnight에서 **Stop and disable**을 먼저 선택하세요. 다른 출처로 설치하면 같은 앱이 중복될 수 있습니다.
- 다른 계기판 앱과 화면이 겹칠 수 있습니다. 표시가 잘리거나 경고등을 가리면 즉시 끄고 순정 화면을 확인하세요. 기존 HUD 앱은 그대로 유지할 수 있습니다.

## 구성 및 출처

- [MGU Store 문서](https://github.com/cauliflowermossgrape/mgu-store#sources) · [배포 형식](https://github.com/cauliflowermossgrape/mgu-store/blob/main/docs/PUBLISHING.md)
- [bimmer-lab/apps](https://github.com/bimmer-lab/apps/tree/bfecc14c23053159a461fe39f8977fa9686d66bf)의 빌드 도구와 런타임 일부가 포함되어 있습니다. [MIT 라이선스](LICENSE)와 [kit 라이선스](kit/LICENSE)를 참고하세요.
- [클러스터 렌더링 클라이언트](shared/cluster_render_client.js)는 MPL 2.0을 따릅니다. 글꼴과 제삼자 코드에 관한 고지는 [NOTICE](apps/m550_midnight/NOTICE)에 있습니다.
- BMW, bimmer-lab, MGU Store 운영진의 공식 배포물이 아닙니다. BMW SDK는 배포하지 않습니다.

