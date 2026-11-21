# 공유 미리보기와 서버 스펙

`server/server.js`가 `site/`를 주고, 경로 형식 결과 링크(`/r/<링크 본문>`)에는 그 결과의 미리보기 태그를 넣는다.
결정은 [ADR 0003](../adr/0003-share-preview.md)(미리보기), [ADR 0004](../adr/0004-hosting-on-shared-server.md)(호스팅).
링크 본문의 형식은 [result-link.md](result-link.md#형식), 계산과 판정은 같은 문서의 [결과 해석](result-link.md#결과-해석-링크를-열-때)을 따른다.

## 구성

| 위치 | 역할 |
|---|---|
| `server/server.js` | Node 22 표준 라이브러리만 쓰는 HTTP 서버. 파일 응답, `/r/*`·`/w/*` 미리보기, 캐시 헤더. 해석·계산·문구는 `lib/`을 부른다. |
| `site/assets/js/lib/preview.js` | 링크와 data로 미리보기 태그 값을 고르는 순수 함수. Node로 테스트한다. |
| `site/assets/og/img2/*.png` | 판정별 고정 이미지, 1200×630. |
| `site/index.html` | 기본 미리보기 태그를 둔다. 서버는 이 태그의 값만 바꾼다. |
| `site/404.html` | 없는 경로의 응답([screens.md](screens.md#없는-페이지-404html)). |
| `deploy/compose.yml`, `deploy/update.sh` | 운영 배포([deploy.md](../deploy.md)). |

`lib/` 모듈은 서로 상대 경로로만 import하고, 최상위에 바로 실행되는 코드를 두지 않는다(서버도 import한다).

## 실행

`node server/server.js [--port 8080] [--data DIR] [--stats DIR]`

- `--data`를 주면 `/data/` 요청을 그 폴더(예: `.sample-data`)에서 읽는다. 로컬 미리보기용이고, 운영은 `site/data`다.
- **캐시하지 않는다.** 페이지 파일과 data는 요청마다 디스크에서 읽는다(봇의 정정·갱신이 바로 반영되게, 파일이 작아 충분히 빠르다).
  예외는 하나: 마지막으로 정상 읽은 `index.html`을 메모리에 두고, 읽기에 실패하면 그것을 쓴다(시작할 때 못 읽으면 시작하지 않는다).
- 로그에는 시작과 오류만 남긴다. 요청 경로·링크 본문·IP를 쓰지 않는다. 오류는 `err.code`만 쓴다(fs 오류 메시지에는 경로가 들어간다).
  요청 개수는 로그가 아니라 아래 [요청 집계](#요청-집계)로만 남는다.
- `--stats`를 주면 요청 집계를 파일로 남긴다. 없으면 메모리에서만 세고 아무 파일도 쓰지 않는다(로컬 미리보기·테스트 기본).

## 요청 집계

[ADR 0008](../adr/0008-count-only-metrics.md). 구현은 `server/stats.js`다(시간은 `now()` 주입, `lib/kst.js`의 한국 시간 변환을 쓴다).

- 세는 종류: `home`(`/`, `/index.html`), `r`(`/r/*`), `w`(`/w/*`), `m`(`/m/*`). 종류는 **경로 접두사만으로** 정하고 응답 결과(404·500·304)와 무관하게 센다
  (`/m/`은 feat/monthly 병합 전까지 404지만 미리 센다). 정적 파일·`/data/`·그 밖 경로는 세지 않는다. GET만 센다(HEAD·405는 세지 않는다).
- 쿼리와 경로는 종류를 고르는 데만 쓰고 어디에도 남기지 않는다. IP·UA·Referer·요청 시각도 남기지 않는다. 날짜(KST `YYYYMMDD`)별 종류별 개수가 전부다.
- 파일: `DIR/<YYYYMMDD>.json`, 내용 `{"home":n,"m":n,"r":n,"w":n}`(키 정렬, 공백 없음, 끝 개행 없음). 네 키가 항상 있다.
- 시작할 때 오늘 날짜 파일이 있으면 읽어 이어 센다(재시작해도 누적). 깨진 파일은 0에서 시작하고 오류를 남긴다.
- 쓰기: 개수가 바뀐 뒤 60초 안에 한 번(타이머 하나, `unref`). 날짜가 바뀌면 이전 날짜 파일을 바로 쓴다. 종료(SIGTERM) 때도 쓴다.
  임시 파일(`<파일>.tmp`)에 쓰고 `rename`으로 바꾼다. 쓰기 실패는 `err.code`만 로그에 남기고 서버는 계속 돈다(그 기간 개수는 메모리에만 있다).
- `#b=` 해시 링크는 해시가 서버에 오지 않으므로 `/` GET으로 `home`에 섞여 들어간다. 링크를 열고 다시 사러 온 흐름도 알 수 없어, `home` 대 `r`의 비율은 그만큼 부풀 수 있는 거친 대리 지표다([operations.md 사용량 측정](operations.md#사용량-측정)).
- 같은 오류 코드는 로그에 한 번만 남긴다(코드가 바뀌면 다시 한 번, 쓰기에 성공하면 처음부터). 60초마다 쌓이면 분 단위 활동 기록이 되기 때문이다.

## 응답 규칙

| 요청 | 응답 |
|---|---|
| `/` | `site/index.html`(기본 태그), 200 |
| `/r/` 로 시작하는 모든 경로(끝 `/`, 여러 구간 포함) | 미리보기 태그를 넣은 `index.html`, 200. 아래 [`/r/*` 처리](#r-처리) |
| `/w/` 로 시작하는 모든 경로 | 같은 방식, 태그는 [what-if.md 공유와 미리보기](what-if.md#공유와-미리보기). 고른 날이 정기 첫 날보다 이르면 과거 시세 파일도 읽는다 |
| 아래 [정적 경로 규칙](#정적-경로-규칙)을 통과한 파일 | 그 파일, 200 |
| 그 밖 | `site/404.html`, 404 |

- GET과 HEAD만 받는다. 그 밖은 405(`Allow: GET, HEAD`, 본문 없음).
- HEAD는 GET과 같은 헤더(`Content-Length` 포함, `/r/*`는 만들어진 HTML 길이)를 주고 본문을 보내지 않는다.
- Content-Type은 확장자로 정한다(`.html` `text/html; charset=utf-8`, `.js` `text/javascript; charset=utf-8`, `.json` `application/json`,
  `.css` `text/css; charset=utf-8`, `.png`, `.svg` `image/svg+xml`, `.ico`). 표에 없는 확장자는 404.
- 모든 응답에 `Referrer-Policy: strict-origin`, `X-Content-Type-Options: nosniff`를 붙인다.
- 압축은 앞단의 Caddy(`encode zstd gzip`)가 한다. 로컬 미리보기는 압축하지 않는다.

### 정적 경로 규칙

- 경로를 퍼센트 디코딩하지 않는다. `[A-Za-z0-9._/-]` 밖의 글자(`%` 포함)가 있으면 404.
- `//`로 시작하거나, `/`로 나눈 구간 중 빈 구간·`.`으로 시작하는 구간(점 파일, `..`)이 있으면 404.
- `site/`(또는 `--data` 폴더) 아래 경로를 만들고 `realpath`로 실제 위치를 구해 그 폴더 안인지 다시 확인한다(심볼릭 링크 탈출 방지). 아니면 404.
- 일반 파일이 아니면(디렉터리 등) 404.

### 캐시 헤더

| 응답 | Cache-Control | 검증자 |
|---|---|---|
| `/data/index.json`, `stocks.json`, `adjust.json`, `inactive.json`, `holidays.json` | `public, max-age=300` | ETag |
| `/data/close/*` | `public, max-age=3600` | ETag |
| `/assets/og/*` | `public, max-age=31536000, immutable` | ETag |
| `/`, 그 밖의 `/assets/*` | `no-cache`(빌드가 없어 파일명이 고정이다. 옛 모듈과 새 모듈이 섞이지 않게 매번 재검증) | ETag |
| `/r/*`, `/w/*` | `no-cache` | 없음(태그가 data에 따라 달라진다) |
| 404, 405, 그 밖의 오류 | `no-store` | 없음(아직 없는 `close/` 파일의 404가 캐시되면 수집 뒤에도 불러오기 실패가 난다) |

- ETag는 `"<크기>-<수정 시각 ms>"` 형식의 강한 검증자다. `Last-Modified`는 붙이지 않고 `If-Modified-Since`는 보지 않는다.
- `If-None-Match`는 쉼표 목록을 받고, `*`나 목록 안의 값(`W/` 접두사는 떼고 비교)이 지금 ETag와 같으면 304를 준다. 304에도 `ETag`와 `Cache-Control`을 싣는다.
- Caddy의 압축이 ETag를 바꾸므로, 304가 Caddy를 거쳐서도 동작하는지 배포 후 확인한다([deploy.md](../deploy.md#배포-후-확인)).

## `/r/*` 처리

모든 요청(사람과 수집기)에 같은 처리를 한다.

1. 처리 전체를 try/catch로 감싼다. 무엇이든 실패하면 기본 태그의 `index.html`을 200으로 준다.
2. `request.url`의 경로 부분(쿼리 앞)을 **디코딩하지 않고** 브라우저와 같은 `lib` 해석 함수에 넣는다(`hash`는 빈 값). 실패하면 기본 태그.
3. data(`index.json`, `stocks.json`, `adjust.json`, `inactive.json`, `close/<체결일>.json`)를 디스크에서 읽는다.
4. 결과 화면과 같은 규칙으로 상태를 정하고 아래 표대로 값을 고른다. "오늘"은 `lib/`의 한국 시간 함수로 구한다.
   종목명을 `stocks.json`·`inactive.json` 어디에서도 못 찾으면 종목 코드를 대신 쓴다.
5. `index.html`의 `<!-- og:start -->`와 `<!-- og:end -->` 사이를 통째로 새로 만든 태그로 바꾼다. 값은 HTML 이스케이프한다.
   표식이 없으면 기본 `index.html`을 준다(테스트가 실제 `site/index.html`에 표식이 있는지 확인한다).
6. `/r/*`·`/w/*` 응답에는 분석 비콘을 넣지 않는다. 비콘 스니펫은 `<!-- beacon:start -->`·`<!-- beacon:end -->` 사이에 두고 서버가 지운다([ADR 0004](../adr/0004-hosting-on-shared-server.md)).

### 미리보기 태그

`og:start`와 `og:end` 사이에 만드는 태그다.

| 태그 | 값 |
|---|---|
| `<title>`, `og:title`, `twitter:title`, `og:image:alt` | 아래 상태별 제목 |
| `description`, `og:description`, `twitter:description` | 아래 상태별 설명 |
| `og:image`, `twitter:image` | 정식 origin + 이미지 경로(절대 URL) |
| `og:url` | 정식 origin + `/r/<본문>`(`/w/`면 `/w/<본문>`) + (요청의 `d`가 하나이고 실제 날짜인 `YYYYMMDD`이면 `?d=<d>`). 그 밖의 쿼리는 뺀다. 해석 실패·기본 상태에서도 넣는다. |
| 고정 | `og:type`=`website`, `og:site_name`=서비스 이름(미정), `og:image:width`=1200, `og:image:height`=630, `twitter:card`=`summary_large_image` |

- **정식 origin**은 `lib/`의 상수 하나(`https://stock-stop.duckdns.org`)다. 화면이 만드는 링크도 이 상수를 쓴다.
- `/`의 `index.html`에는 `og:url`을 두지 않는다.
- 화면은 화면마다 `document.title`을 다시 정한다(서버가 바꾼 제목이 사는 화면으로 가도 남지 않게, [screens.md](screens.md)).

## 상태별 미리보기

| 상태 | 제목 | 설명 | 이미지 |
|---|---|---|---|
| 결과 | `<종목명> 참았더니 <표시 수익률>, <판정>` | `<기준 날짜> 종가 기준 · 투자 권유 아님` | 판정별 |
| 체결 대기, 체결 완료 | `<종목명> 가짜로 샀어요. 참길 잘했을까요?` | `결과가 나오면 이 링크에서 볼 수 있어요 · 투자 권유 아님` | 체결 대기 |
| 그 밖의 상태(오류, 자료 없음 등) | 기본 | 기본 | 기본 |

- 기본 제목은 `<서비스 이름>`, 기본 설명은 `사고 싶었던 주식을 가짜로 사 두고, 나중에 실제 종가로 확인해요 · 투자 권유 아님`.
- 금액은 넣지 않는다. 표시 수익률·판정·기준 날짜는 결과 화면과 같은 값이다(같은 `lib/` 코드, 지금 data 기준).
  그래서 `?d=` 날짜와 카드의 기준 날짜가 다를 수 있다(새 data가 나온 뒤 수집되면). 카드는 수집 시점의 결과다.
- 이미지 파일명: `result-good.png`, `result-even.png`, `result-missed.png`, `pending.png`, `default.png`.
  모든 이미지에 "가짜 매수 · 투자 권유 아님"을 넣는다. 카톡은 이미지를 주소별로 기기에도 캐시하므로,
  이미지를 바꿀 때는 덮어쓰지 않고 새 폴더(`img3/` …)를 만든다. 지금은 `img2/`. 시각 톤이 정해질 때까지는 최소 디자인으로 둔다.

## 다시 공유하는 주소

- 결과 상태에서 공유하는 주소는 `/r/<링크 본문>?d=<기준 날짜>`다. 기준 날짜는 결과 화면이 계산에 쓴 날짜
  (`stocks.json`의 날짜, 거래가 끊긴 종목이면 `inactive.json`의 마지막 날짜)다.
- 체결 대기·체결 완료 상태에서는 `?d`를 붙이지 않는다.
- 화면은 `?d`를 포함한 모든 쿼리를 무시한다.

## 확인 방법

- `tests/js/preview.test.js`: 상태별 제목·설명·이미지, 해석 실패, data 누락, `og:url` 정규화, 이스케이프.
- `tests/js/server.test.js`: 서버를 임시 포트로 띄워 응답 규칙 표, 캐시 헤더 표(404의 `no-store` 포함), 304와 `If-None-Match` 목록·`W/`·`*`,
  정적 경로 규칙(`%2F`, `%00`, 잘못된 `%`, `..`, 점 파일, `//`, 디렉터리, 심볼릭 링크 탈출), HEAD 길이, 405, data 오류 시 기본 태그,
  실제 `site/index.html`의 표식으로 모든 태그가 바뀌는지, `/r/*`에 비콘이 없는지.
- `tests/js/stats.test.js`: 종류 분류, KST 날짜 넘김, 기존 파일 이어 세기, `--stats` 없으면 파일 없음, 결정적 직렬화, 쓰기 실패 감내, 서버 연결(경로 접두사로 셈, HEAD·405·정적·data는 안 셈), 60초 타이머(`mock.timers`), 같은 오류 코드는 한 번만 로그.
- 배포 후 카카오 개발자 도구의 "카카오톡 URL 메타정보 관리"로 실제 수집 결과를 본다.
