# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## 프로젝트

사고 싶은 주식을 가짜로 사두고, 실제 종가로 "참길 잘했는지" 나중에 확인하는 웹 장난감이다. 운영비 0원이 목표다.
MVP는 사는 화면과 결과 화면 두 개뿐이다(가상 자금·포트폴리오·매도 없음).

| 무엇 | 어디 |
|---|---|
| 요구사항(ID: B·R·W·M·C·N·Q) | `docs/requirements.md` — 요구사항의 기준 |
| 결과 링크 형식, 기준일·체결일, 계산·판정, 테스트 벡터 | `docs/spec/result-link.md` |
| data 파일 스키마, 조정 이벤트, 수집 규칙, 캐시 | `docs/spec/data.md` |
| 화면 상태·문구·동작(사는 화면, 결과 화면, 공유) | `docs/spec/screens.md` |
| 서버 응답 규칙, 캐시 헤더, 결과별 공유 미리보기(`/r/*`) | `docs/spec/share-preview.md` |
| 신선도 목표, 수집 시각, 실패 알림 | `docs/spec/operations.md` |
| 그때 샀다면(`/w/` 가정 링크) | `docs/spec/what-if.md` |
| 매달 샀다면(`/m/` 적립식 가정 링크, 월초 종가 파생 파일) | `docs/spec/monthly.md` |
| 코드·테스트·Git·PR 규칙 | `docs/conventions.md` |
| 되돌리기 어려운 결정 | `docs/adr/` |
| 기획 배경 | Claude Docs "가짜 주식 매수 웹 — 요구사항과 개발 계획" (https://claude.ai/code/artifact/3411e8d1-75f3-4a0f-9db9-368d14f6e955), 문서 도구로 읽는다 |

## 명령어

```bash
scripts/check.sh                                   # 전체 검증(CI와 동일). 변경 후 이게 통과해야 끝난 것이다
npm run format                                     # Biome 자동 수정
node --test tests/js/<file>.test.js                # JS 테스트 하나 (--test-name-pattern으로 골라 실행)
PYTHONPATH=scripts python3 -m unittest discover -s tests/python -k <pattern>   # Python 테스트 골라 실행
python3 scripts/fetch_prices.py --sample --out .sample-data   # 키 없이 가상 data (site/data에는 못 쓴다)
node server/server.js --port 8080 [--data .sample-data]        # 로컬 미리보기(운영과 같은 서버)
```

실제 API(`fetch_prices.py`, `probe_api.py`)는 이 클라우드 세션에서 못 부른다. 확인이 필요하면 probe-api 워크플로를 돌린다.

ruff와 ShellCheck는 레포 의존성이 아니라 `scripts/check.sh`가 고정 버전을 uvx/pipx로 실행한다. 버전을 바꿀 때는 그 파일 상단만 고친다.

## 구조

DB 없이 두 조각으로 끝난다([ADR 0001](docs/adr/0001-static-site-and-hosting.md), [ADR 0004](docs/adr/0004-hosting-on-shared-server.md)).

1. GitHub Actions(서버 cron이 평일 13:15~14:45·19:15 KST에 실행 요청, 예비 `schedule`, 수동, [ADR 0005](docs/adr/0005-collect-trigger-from-server.md)) → `scripts/fetch_prices.py`(표준 라이브러리만) → `site/data/` JSON → main에 직접 커밋.
   수집 뒤 `scripts/build_monthly.py`가 종목별 월초 종가(`site/data/monthly/`, `/m/`용 파생 파일)를 다시 만든다.
   과거 시세는 매일 밤 `backfill-history` 워크플로가 `site/data/history/`에 1년치씩 거슬러 쌓는다(`scripts/backfill_history.py`). 정기 수집·`/r/` 링크와 파일을 같이 쓰지 않는다.
2. hi-there와 같은 Oracle Cloud 서버의 컨테이너에서 `server/server.js`(Node 표준 라이브러리만)가 `site/`를 준다. 주소는 `https://stock-stop.duckdns.org`,
   앞단은 hi-there의 Caddy(Host로 나눔). 서버가 5분마다 `git pull` 한다. `/r/*`에는 결과별 미리보기 태그를 넣은 `index.html`을 주고, 실패해도 기본 `index.html`을 준다([ADR 0003](docs/adr/0003-share-preview.md)).
   브라우저는 같은 도메인의 `site/data/`만 읽고, 주소(`/r/…` 경로 또는 `#b=` 해시, 그때 샀다면은 `/w/…`)로 화면을 고른다. `/w/`는 고른 날이 이르면 `site/data/history/`도 읽는다.

- 화면은 순수 HTML/CSS/JS, 런타임 의존성·빌드 없음. DOM·fetch 없는 로직(링크, 한국 시간 날짜, 계산)은 `site/assets/js/lib/`에 두고 Node로 테스트한다.
- 사는 화면은 `stocks.json` + `holidays.json`. 결과 화면은 `index.json` + `stocks.json` + `close/<체결일>.json` + `adjust.json` + `holidays.json`(+ 필요할 때 `inactive.json`).
- 가짜 영수증은 결과 화면의 체결 대기 상태다. 사면 주소가 결과 링크로 바뀐다. 시각 톤은 "한 줄 미니멀"이고 결과는 무작위 공개 연출(긁기·뜯기·뽑기 + `/r/` 그림일기, `/w/` 타임머신)로 열린다(`docs/spec/screens.md` 스타일·결과 공개 연출).
- `holidays.json`(특일정보 공휴일 + 근로자의 날 + 연말 휴장일)은 예상 체결일 안내용이다. 체결일 판정에는 쓰지 않는다.
- 결과 = 현재가 ÷ (체결가 × 조정 계수) − 1. 조정 계수는 체결일 이후 액면분할 등의 기준가 조정을 곱한 값이다([ADR 0002](docs/adr/0002-price-adjustment.md)).

## 바꾸면 안 되는 것

- **결과 링크가 유일한 저장소다.** `/r/<코드>.<기준일>.<금액>.<이유>.<v>`(새 링크) 또는 `#b=<같은 본문>`(처음 형식, 계속 지원). 이미 공유된 링크는 계속 같은 결과로 열려야 한다.
  필드 뜻을 바꾸려면 v를 올리고 v1 해석을 유지한다. 이유 번호의 순서·뜻, 스펙의 테스트 벡터는 고치지 않는다(추가만).
  그때 샀다면 링크 `/w/<코드>.<날짜>.<금액>.<v>`, 매달 샀다면 링크 `/m/<코드>.<시작 달>.<월 금액>.<v>`도 같다([what-if.md](docs/spec/what-if.md), [monthly.md](docs/spec/monthly.md)).
- **기준일은 한국 시간 기준이다.** 기기 시간대와 무관하게 15:30 전이면 그날, 이후면 다음 날. 체결일은 기준일 이상인 첫 거래일.
- **`site/data/`는 수집 봇만 쓴다.** 사람·PR이 고치면 CI가 실패한다. 가상 데이터는 `.sample-data/`에 둔다.
- **날짜 파일을 지우지 않는다.** 그날 체결된 링크가 깨진다. data 스키마는 필드·파일 추가만 한다(옛 날짜 파일은 옛 형식으로 남는다).
- **data JSON은 결정적으로 쓴다**(키 정렬, 공백 없음). 바뀐 게 없으면 커밋·배포가 생기지 않아야 한다.
- **결과 계산은 스펙의 계산 벡터와 같아야 한다.** 반올림은 0에서 먼 쪽(JS `Math.round`를 그대로 쓰지 않는다).

## 시세 API에서 확인된 사실

공공데이터포털 "금융위원회_주식시세정보"의 `getStockPriceInfo`(일별 시세).

- 기준일 다음 영업일 13시 이후 하루 1회 공개된다. 오늘 산 기록은 다음 영업일 수집 전까지 체결 대기다(목표: 다음 영업일 15시까지, GitHub `schedule`만으로는 4~6시간 늦어 서버가 정시에 요청한다).
- 국내 상장 주식만 있다(2026-09-17 하루 2,870종목). ETF·ETN은 별도 API다.
- 자료는 2020-01-02부터다(그 전 날짜는 0건, 2026-10 probe). 과거 시세 백필도 거기서 멈춘다.
- 엔드포인트는 V2(`.../GetStockSecuritiesInfoService_V2/getStockPriceInfo_V2`)만 쓸 수 있다. `numOfRows=5000`이면 하루치가 한 번에 온다.
- `clpr`(종가)는 원주가다. `vs`(전일 대비)는 거래소 조정 기준가 대비다(카카오 분할로 확인). 거래정지 종목은 `vs` 0으로 목록에 남는다.
- 포털 키는 Encoding 형태로 들어와도 된다(`normalize_key`가 한 번 디코딩한다).
- 단축코드는 6자리지만 숫자만은 아니다(예: 우선주 `00781K`). 코드 검증을 숫자 전용으로 만들지 않는다.
- Claude Code 클라우드 세션에서는 `data.go.kr` 접근이 막혀 있었다(2026-10). 실제 호출 확인은 Actions나 로컬에서 하고, 테스트는 가짜 응답을 쓴다.
- 키는 로그에 남기지 않는다. Actions는 Secret 원문만 가리고 URL 인코딩된 키는 못 가린다(`fetch_prices.redact_url`).

## GitHub Actions·호스팅 주의점

- `schedule` cron은 UTC다(KST = UTC+9). 부하가 높으면 지연된다.
- `GITHUB_TOKEN`으로 푸시한 커밋은 다른 Actions 워크플로를 트리거하지 않는다. 데이터 커밋에는 CI가 돌지 않고, 배포는 서버의 `git pull`이 맡는다.
- main에는 PR 필수·상태 검사 필수 규칙을 걸지 않는다(봇의 직접 푸시가 막힌다). 사람·Claude의 변경은 그래도 PR로만 한다.
  비공개 레포의 ruleset은 GitHub Pro 이상에서만 된다.
- 운영 서버는 hi-there와 같이 쓴다. Caddyfile·DuckDNS 설정은 hi-there 레포에 있다. 이 레포의 배포 파일은 `deploy/`, 절차는 `docs/deploy.md`.

## 제품 규칙 (구현이 어기면 안 되는 것)

- 증권앱처럼 보이지 않는다. 국내에서 "가짜 주식앱"은 투자사기 용어라 가짜임이 분명해야 한다. "가짜 매수", "실제로 나간 돈 0원", 하단 고지("진짜 돈은 오가지 않아요")로 전한다. "장난감"을 문구마다 붙이지 않는다.
- 상승률 순위, 인기 종목, 추천을 넣지 않는다.
- 모든 화면 하단에 "투자 권유가 아님", "전일 종가 기준, 실시간 아님", 공공데이터 출처를 표기한다.
- 로그인·쿠키·개인정보 수집이 없다. 분석은 쿠키 없는 Cloudflare Web Analytics만.
- 카톡·인스타 인앱 브라우저의 모바일이 기준이다. 결과 링크는 3G급에서 2초 안에 보여야 한다.
- 상승·하락을 색만으로 전달하지 않는다(+/− 기호와 문구 병기). 키보드 포커스, 모션 줄이기, 다크 모드.

## 아직 정하지 않은 것 (임의로 정하지 말고 물어본다)

- 서비스 이름(화면 제목, 미리보기). 주소는 `stock-stop.duckdns.org`로 정했다(ADR 0004). 퍼진 링크는 그 주소에 묶인다.
- 라이선스.
- 감자·회생 재상장처럼 기준가를 평가가격으로 다시 정한 조정을 결과 계산에 그대로 반영할지(ADR 0002 "알려진 한계").

## 작업 규칙

- 커밋은 Conventional Commits, 설명은 한국어(`feat(link): ...`). 세부는 `docs/conventions.md`.
- 요구사항·동작이 바뀌면 `docs/requirements.md`, `docs/spec/`을 같은 PR에서 고친다.
- 되돌리기 어려운 결정(링크 형식, data 스키마, 호스팅, 런타임 의존성·빌드 도입)은 `docs/adr/`에 ADR로 남긴다.
