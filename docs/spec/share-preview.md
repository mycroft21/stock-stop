# 공유 미리보기와 서버 스펙

`server/server.js`가 `site/`를 주고, 경로 형식 결과 링크(`/r/<링크 본문>`)에는 그 결과의 미리보기 태그를 넣는다.
결정은 [ADR 0003](../adr/0003-share-preview.md)(미리보기), [ADR 0004](../adr/0004-hosting-on-shared-server.md)(호스팅).
링크 본문의 형식은 [result-link.md](result-link.md#형식), 계산과 판정은 같은 문서의 [결과 해석](result-link.md#결과-해석-링크를-열-때)을 따른다.

## 구성

| 위치 | 역할 |
|---|---|
| `server/server.js` | Node 22 표준 라이브러리만 쓰는 HTTP 서버. 파일 응답, `/r/*` 미리보기, 캐시 헤더. 해석·계산·문구는 `lib/`을 부른다. |
| `site/assets/js/lib/preview.js` | 링크와 data로 미리보기 태그 값을 고르는 순수 함수. Node로 테스트한다. |
| `site/assets/og/img1/*.png` | 판정별 고정 이미지, 1200×630. |
| `site/index.html` | 기본 미리보기 태그를 둔다. 서버는 이 태그의 값만 바꾼다. |
| `site/404.html` | 없는 경로의 응답([screens.md](screens.md#없는-페이지-404html)). |
| `deploy/compose.yml`, `deploy/update.sh` | 운영 배포([development.md](../development.md)). |

`lib/` 모듈은 서로 상대 경로로만 import하고, 최상위에 바로 실행되는 코드를 두지 않는다(서버도 import한다).

## 실행

`node server/server.js [--port 8080] [--data DIR]`

- `--data`를 주면 `/data/` 요청을 그 폴더(예: `.sample-data`)에서 읽는다. 로컬 미리보기용이고, 운영은 `site/data`다.
- 요청 경로와 링크 본문을 로그에 쓰지 않는다. 시작·오류만 남긴다(오류에도 경로를 넣지 않는다).

## 응답 규칙

| 요청 | 응답 |
|---|---|
| `/` | `site/index.html`(기본 태그), 200 |
| `/r/` 로 시작하는 모든 경로(끝 `/`, 여러 구간 포함) | 미리보기 태그를 넣은 `index.html`, 200. 아래 [`/r/*` 처리](#r-처리) |
| `site/` 아래 있는 파일 | 그 파일, 200. 디렉터리 밖으로 나가는 경로(`..`, 인코딩된 `/` 포함)는 404 |
| 그 밖 | `site/404.html`, 404 |

- GET과 HEAD만 받는다. 그 밖은 405.
- Content-Type은 확장자로 정한다(`.html` `text/html; charset=utf-8`, `.js` `text/javascript`, `.json` `application/json`, `.css`, `.png`, `.svg`, `.ico`).
- 압축은 앞단의 Caddy(`encode zstd gzip`)가 한다. 로컬 미리보기는 압축하지 않는다.

### 캐시 헤더

| 경로 | Cache-Control | 이유 |
|---|---|---|
| `/data/index.json`, `stocks.json`, `adjust.json`, `inactive.json`, `holidays.json` | `public, max-age=300` | 하루 두 번 바뀐다 |
| `/data/close/*` | `public, max-age=3600` | 최근 3일은 정정으로 다시 쓰일 수 있다 |
| `/assets/og/*` | `public, max-age=31536000, immutable` | 바꿀 때는 새 폴더를 만든다 |
| HTML, 그 밖의 `/assets/*` | `no-cache` | 빌드가 없어 파일명이 고정이다. 매번 재검증해 옛 모듈과 새 모듈이 섞이지 않게 한다 |

파일 응답에는 `ETag`(크기와 수정 시각)와 `Last-Modified`를 붙이고 `If-None-Match`에 304로 답한다.

## `/r/*` 처리

모든 요청(사람과 수집기)에 같은 처리를 한다. 서버의 디스크에서 읽으므로 빠르다.

1. 처리 전체를 try/catch로 감싼다. 무엇이든 실패하면 기본 태그의 `index.html`을 200으로 준다.
2. `new URL(request.url, origin).pathname`을 **디코딩하지 않고** 브라우저와 같은 `lib` 해석 함수에 넣는다(`hash`는 빈 값). 실패하면 기본 태그.
3. data(`index.json`, `stocks.json`, `adjust.json`, `inactive.json`, `close/<체결일>.json`)를 읽는다.
   파싱한 data는 메모리에 두고, `index.json`의 수정 시각이 바뀌면 다시 읽는다. `close/` 파일은 최근 몇 개만 둔다.
4. 결과 화면과 같은 규칙으로 상태를 정하고 아래 표대로 값을 고른다. "오늘"은 `lib/`의 한국 시간 함수로 구한다.
5. 값은 HTML 이스케이프해 `index.html`의 태그 자리에 넣는다.

### 바꾸는 태그

| 태그 | 값 |
|---|---|
| `<title>`, `og:title`, `twitter:title`, `og:image:alt` | 아래 상태별 제목 |
| `og:description`, `twitter:description` | 아래 상태별 설명 |
| `og:image`, `twitter:image` | 정식 origin + 이미지 경로(절대 URL) |
| `og:url` | 정식 origin + `/r/<본문>` + (요청의 `d`가 `YYYYMMDD` 하나이면 `?d=<d>`). 그 밖의 쿼리는 뺀다. 해석 실패·기본 상태에서도 넣는다. |

- **정식 origin**은 `lib/`의 상수 하나(`https://stock-stop.duckdns.org`)다. 화면이 만드는 링크도 이 상수를 쓴다.
- 고정값: `og:type`=`website`, `og:site_name`=서비스 이름(미정), `og:image:width`=1200, `og:image:height`=630, `twitter:card`=`summary_large_image`.
- `/`의 `index.html`에는 `og:url`을 두지 않는다.
- 화면은 화면마다 `document.title`을 다시 정한다(서버가 바꾼 제목이 사는 화면으로 가도 남지 않게, [screens.md](screens.md)).

## 상태별 미리보기

| 상태 | 제목 | 설명 | 이미지 |
|---|---|---|---|
| 결과 | `[가짜 매수] <종목명> 참았더니 <표시 수익률>, <판정>` | `가짜 매수 장난감 · <기준 날짜> 종가 기준 · 투자 권유 아님` | 판정별 |
| 체결 대기, 체결 완료 | `[가짜 매수] <종목명> 가짜로 샀어요. 참길 잘했을까요?` | `가짜 매수 장난감 · 결과가 나오면 이 링크에서 볼 수 있어요 · 투자 권유 아님` | 체결 대기 |
| 그 밖의 상태(오류, 자료 없음 등) | 기본 | 기본 | 기본 |

- 기본 제목은 `[가짜 매수] <서비스 이름>`, 기본 설명은 `가짜 매수 장난감 · 사고 싶었던 주식을 가짜로 사 두고 나중에 참길 잘했는지 확인해요 · 투자 권유 아님`.
- 금액은 넣지 않는다. 표시 수익률·판정·기준 날짜는 결과 화면과 같은 값이다(같은 `lib/` 코드, 지금 data 기준).
  그래서 `?d=` 날짜와 카드의 기준 날짜가 다를 수 있다(새 data가 나온 뒤 수집되면). 카드는 수집 시점의 결과다.
- 이미지 파일명: `result-good.png`, `result-even.png`, `result-missed.png`, `pending.png`, `default.png`.
  모든 이미지에 "가짜 매수 장난감 · 투자 권유 아님"을 넣는다. 카톡은 이미지를 주소별로 기기에도 캐시하므로,
  이미지를 바꿀 때는 덮어쓰지 않고 새 폴더(`img2/`)를 만든다. 시각 톤이 정해질 때까지는 최소 디자인으로 둔다.

## 다시 공유하는 주소

- 결과 상태에서 공유하는 주소는 `/r/<링크 본문>?d=<기준 날짜>`다. 기준 날짜는 결과 화면이 계산에 쓴 날짜
  (`stocks.json`의 날짜, 거래가 끊긴 종목이면 `inactive.json`의 마지막 날짜)다.
- 체결 대기·체결 완료 상태에서는 `?d`를 붙이지 않는다.
- 화면은 `?d`를 포함한 모든 쿼리를 무시한다.

## 확인 방법

- `tests/js/preview.test.js`: 상태별 제목·설명·이미지, 해석 실패, data 누락, `og:url` 정규화, 이스케이프.
- `tests/js/server.test.js`: 서버를 임시 포트로 띄워 응답 규칙 표, 캐시 헤더, 304, 경로 탈출 404, HEAD, 405, data 오류 시 기본 태그.
- 배포 후 카카오 개발자 도구의 "카카오톡 URL 메타정보 관리"로 실제 수집 결과를 본다.
