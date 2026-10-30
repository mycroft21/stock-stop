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

화면이 들어오면 생기는 명령(스펙 기준): `node server/server.js --data .sample-data`(로컬 미리보기, 운영과 같은 서버. `/data/`를 가상 데이터로).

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
2. **운영 서버(hi-there와 같은 서버)** — [ADR 0004](adr/0004-hosting-on-shared-server.md):
   - DuckDNS: hi-there와 같은 계정에 `stock-stop`을 만든다(같은 IP). hi-there 서버의 `.env.production`에서
     `DUCKDNS_SUBDOMAIN=hey-there,stock-stop`으로 바꿔 IP가 바뀌어도 함께 따라가게 한다.
   - 레포: 이 레포의 읽기 전용 deploy key를 서버에 두고 `/opt/stock-stop`에 clone한다.
   - 컨테이너: `/opt/stock-stop`에서 `docker compose -f deploy/compose.yml up -d`. 공식 `node` 이미지에 레포를 읽기 전용으로 마운트하고,
     호스트에 포트를 열지 않는다. hi-there compose의 네트워크(`docker network ls`로 확인, 보통 `hi-there_default`)에 붙는다.
   - Caddy(hi-there 레포의 `Caddyfile`)에 블록을 더하고 Caddy를 다시 띄운다. 주소 이름(Host)으로 나뉘므로 포트·경로를 따로 쓰지 않는다.
     ```
     stock-stop.duckdns.org {
         encode zstd gzip
         reverse_proxy stock-stop:8080
     }
     ```
   - 갱신: 호스트 cron `*/5 * * * * /opt/stock-stop/deploy/update.sh`. `git pull --ff-only` 하고, `server/`나 `site/assets/js/lib/`가 바뀌었으면 컨테이너를 재시작한다.
   - Cloudflare Web Analytics에서 사이트(`stock-stop.duckdns.org`)를 만들고 비콘 스니펫을 `index.html`에 넣는다.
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
| [spec/share-preview.md](spec/share-preview.md) | 서버 응답 규칙, 캐시 헤더, `/r/*` 결과별 미리보기 태그 |
| [conventions.md](conventions.md) | 코드·테스트·Git·PR 규칙 |
| [adr/](adr/) | 되돌리기 어려운 결정 |
