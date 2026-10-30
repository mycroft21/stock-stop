# 개발 가이드

## 요구 도구

| 도구 | 버전 | 쓰는 곳 |
|---|---|---|
| Node.js | 22 이상 (`.nvmrc`) | Biome, JS 테스트 |
| Python | 3.12 이상 | 수집 스크립트, Python 테스트 |
| uv 또는 pipx | | `scripts/check.sh`가 고정 버전 ruff·ShellCheck를 실행한다(버전은 그 파일 상단) |

## 명령어

```bash
scripts/check.sh      # 전체 검증(CI와 동일): shellcheck, ruff, Python 테스트, Biome, JS 테스트
npm run format        # Biome 자동 수정(포맷, import 정리)
npm test              # JS 테스트 전체

node --test tests/js/link.test.js                          # JS 테스트 파일 하나
node --test --test-name-pattern "기준일" tests/js/*.test.js  # 이름으로 골라 실행

PYTHONPATH=scripts python3 -m unittest discover -s tests/python             # Python 테스트 전체
PYTHONPATH=scripts python3 -m unittest discover -s tests/python -k adjust   # 이름으로 골라 실행
```

수집:

```bash
python3 scripts/fetch_prices.py --days 10                     # 실제 API로 site/data 갱신 (DATA_GO_KR_SERVICE_KEY 필요)
python3 scripts/fetch_prices.py --days 3 --out .sample-data   # 실제 API, 다른 폴더에
python3 scripts/fetch_prices.py --sample --out .sample-data   # API 키 없이 가상 데이터
python3 scripts/probe_api.py                                  # API 실제 동작 확인 (키 필요)
```

로컬 미리보기: `node server/server.js --port 8080` 후 http://localhost:8080 (운영과 같은 서버). 가상 데이터로 보려면 `--data .sample-data`.

Claude Code 클라우드 세션에서는 `data.go.kr` 접근이 막혀 있다(2026-10). 실제 API 확인은 Actions(probe-api)나 로컬에서 하고,
테스트는 가짜 응답을 쓴다.

## 환경변수·Secrets

| 이름 | 어디에 | 설명 |
|---|---|---|
| `DATA_GO_KR_SERVICE_KEY` | GitHub Actions Secrets, 로컬 셸 | 공공데이터포털 디코딩 서비스 키("금융위원회_주식시세정보", "한국천문연구원_특일 정보" 활용신청) |

## 처음 한 번 하는 설정

1. **공공데이터 API 키**: 공공데이터포털에서 "금융위원회_주식시세정보"와 "한국천문연구원_특일 정보"를 활용 신청하고,
   디코딩 키를 Actions Secrets `DATA_GO_KR_SERVICE_KEY`에 등록한다(키는 계정당 하나라 두 API가 같은 키를 쓴다).
   특일정보를 신청하지 않으면 수집은 되고 `holidays.json` 갱신만 경고와 함께 건너뛴다.
2. **운영 서버**: [deploy.md](deploy.md)대로 hi-there 서버에 올린다(hi-there 레포 변경 포함).
3. **GitHub 저장소 설정**: [컨벤션의 저장소 설정](conventions.md#github-저장소-설정-손으로-한-번)대로 한다.
4. **API 확인**: Actions → probe-api → Run workflow. 결과는 실행 로그에 있다.
5. **첫 데이터**: Actions → update-prices → Run workflow, `days` 예: 30으로 백필한다.

## 문서 지도

| 문서 | 내용 |
|---|---|
| [requirements.md](requirements.md) | 요구사항(ID), 범위, 비기능 요구사항 |
| [spec/result-link.md](spec/result-link.md) | 결과 링크 형식 v1, 기준일·체결일, 계산·판정, 테스트 벡터 |
| [spec/data.md](spec/data.md) | data 파일 스키마, 조정 이벤트, 수집 규칙, 워크플로, 캐시 |
| [spec/screens.md](spec/screens.md) | 사는 화면·결과 화면의 상태, 문구, 데이터 받기, 공유 |
| [spec/operations.md](spec/operations.md) | 신선도 목표(N8), 수집 시각, 신선도 확인, 실패 알림 |
| [deploy.md](deploy.md) | 운영 서버(hi-there와 같은 서버) 설치·갱신·확인 |
| [spec/share-preview.md](spec/share-preview.md) | 서버 응답 규칙, 캐시 헤더, `/r/*` 결과별 미리보기 태그 |
| [conventions.md](conventions.md) | 코드·테스트·Git·PR 규칙 |
| [adr/](adr/) | 되돌리기 어려운 결정 |
