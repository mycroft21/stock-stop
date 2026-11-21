# 컨벤션

## 언어

- 문서, 커밋 메시지, PR, 화면 문자열은 한국어. 코드 식별자와 파일명은 영어.

## 디렉터리 역할

| 위치 | 역할 |
|---|---|
| `site/` | 서버가 주는 루트. 여기 있는 것만 밖에서 보인다. |
| `site/assets/js/lib/` | DOM·fetch를 쓰지 않는 순수 로직(링크 해석·생성, 한국 시간 날짜, 결과 계산, 미리보기 문구). Node 테스트 대상. 서버도 이것을 import한다. |
| `server/` | `site/`를 주고 `/r/*`에 미리보기 태그를 넣는 Node 서버(표준 라이브러리만). 로직은 `lib/`에 둔다. |
| `deploy/` | 운영 서버의 compose 파일과 갱신 스크립트([deploy.md](deploy.md)). |
| `site/assets/js/` | 화면 코드(DOM, fetch). `lib/`을 import한다. |
| `site/data/` | 수집 봇 전용. 손대지 않는다. |
| `scripts/` | 수집·로컬 서버·검증 스크립트. |
| `tests/js/`, `tests/python/`, `tests/e2e/`, `tests/fixtures/` | 테스트와 API 응답 예시. `tests/e2e/`는 브라우저 E2E와 N1 실측. |
| `docs/` | 요구사항, 스펙, ADR, 개발 가이드. |

## JavaScript

- 브라우저 표준 ES 모듈(ES2022)만 쓴다. 런타임 의존성, 프레임워크, 빌드가 없다. 필요해지면 ADR로 정한다.
- `lib/` 모듈은 서로 상대 경로로만 import하고, 최상위에 바로 실행되는 코드를 두지 않는다(서버도 import한다).
- 포맷·린트는 Biome(`biome.json`): 2칸 들여쓰기, 큰따옴표, 줄 100자.
- 파일명 kebab-case, 함수·변수 camelCase, 상수 UPPER_SNAKE_CASE.
- 날짜는 `YYYYMMDD` 문자열로 다루고, 한국 시간 변환은 `lib/`의 한 곳에서만 한다.
- 돈은 원 단위 정수로 다루고, 표시할 때만 쉼표를 넣는다.

## Python

- 3.12 이상, 표준 라이브러리만 쓴다. 수집은 Actions에서 의존성 설치 없이 돈다.
- 포맷·린트는 ruff(`pyproject.toml`, 버전은 `scripts/check.sh`에 고정): 줄 100자.
- 공개 함수에는 타입 힌트를 단다.

## 테스트

- JS: `node:test`, 파일은 `tests/js/<대상>.test.js`.
- Python: `unittest`, 파일은 `tests/python/test_<대상>.py`. `scripts/`는 `PYTHONPATH`로 import한다.
- 링크 해석 테스트는 [결과 링크 테스트 벡터](spec/result-link.md#테스트-벡터)를 그대로 쓴다. 벡터는 고치지 않고 추가만 한다.
- E2E: `tests/e2e/<대상>.e2e.js`, `node:test` + Playwright(`npm run test:e2e`). 테스트가 가상 데이터와 서버를 스스로 띄운다. `scripts/check.sh`에는 넣지 않고 PR에서 `e2e` 워크플로가 돈다. 스크린샷·측정값은 `tests/e2e/.artifacts/`(제외 대상). N1 실측은 [성능 스펙](spec/performance.md).
- 테스트 전용 devDependency(`playwright`, Biome)는 ADR 없이 추가할 수 있다. 런타임 의존성은 여전히 없다.
- 실제 API를 부르는 테스트는 두지 않는다. 응답 예시는 `tests/fixtures/`에 둔다.

## Git

### 브랜치

- `main`은 항상 배포 가능한 상태다. 운영 서버가 5분마다 main을 끌어간다.
- 작업 브랜치는 `<type>/<요약>`(예: `feat/buy-screen`, `fix/kst-cutoff`). Claude Code 세션이 만든 `claude/*`도 허용한다.
- main에 직접 푸시하는 것은 수집 봇(`site/data/`)뿐이다. 그 밖의 변경은 모두 PR로 한다.

### 커밋

- Conventional Commits: `<type>(<scope>): <한국어 설명>`, scope는 생략 가능.
- type: `feat`, `fix`, `docs`, `chore`, `refactor`, `test`, `ci`.
- scope 예: `link`, `buy`, `result`, `collector`, `data`, `ci`. 봇 커밋은 `chore(data): 시세 갱신 YYYYMMDD`.
- 커밋 하나에 논리적 변경 하나. 생성된 데이터와 코드를 섞지 않는다.

### PR

- draft로 열고, `scripts/check.sh`가 통과하면 ready로 바꾼다.
- PR 템플릿의 체크리스트를 채운다. 화면 변경은 로컬 미리보기 스크린샷을 붙인다.
- `site/data/`를 바꾸는 PR은 CI가 실패시킨다.
- 병합은 squash merge만 쓰고, 병합 후 브랜치를 지운다.

### GitHub 저장소 설정 (손으로 한 번)

- Pull requests: squash merge만 허용, 병합 후 head 브랜치 자동 삭제.
- main ruleset: 강제 푸시 금지, 삭제 금지. "PR 필수"와 "상태 검사 필수"는 걸지 않는다(수집 봇의 직접 푸시가 막힌다).
  비공개 레포의 ruleset·브랜치 보호는 GitHub Pro 이상에서만 쓸 수 있다. Free 플랜이면 보호 없이 위 브랜치 규칙을 지켜서 운영한다.

## 문서

- 요구사항이 바뀌면 `docs/requirements.md`, 동작 규칙이 바뀌면 `docs/spec/`을 같은 PR에서 고친다.
- 되돌리기 어려운 결정(링크 형식, data 스키마, 호스팅, 런타임 의존성·빌드 도입)은 `docs/adr/NNNN-<영문-요약>.md`로 남긴다.
- 링크 형식(v)이나 data 스키마(`index.json`의 `v`)를 바꾸면 이전 링크가 같은 결과로 열린다는 것을 테스트로 보인다.
  data 스키마는 필드·파일 추가만 허용한다([스키마 변경 규칙](spec/data.md#indexjson)).
