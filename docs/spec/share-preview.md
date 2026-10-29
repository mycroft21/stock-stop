# 공유 미리보기 스펙

경로 형식 결과 링크(`/r/<링크 본문>`)의 카톡 미리보기에 그 결과를 보인다. 결정과 이유는 [ADR 0003](../adr/0003-share-preview.md).
링크 본문의 형식은 [result-link.md](result-link.md#형식), 계산과 판정은 같은 문서의 [결과 해석](result-link.md#결과-해석-링크를-열-때)을 따른다.

## 구성

| 위치 | 역할 |
|---|---|
| `site/_redirects` | `/r/*  /index.html  200`. Worker가 없거나 멈춰도 모든 `/r/*`가 결과 화면으로 열린다. |
| `workers/preview/index.js` | `<도메인>/r/*` 라우트의 Worker. 얇게 두고, 해석·계산·문구는 `lib/`을 부른다. |
| `workers/preview/wrangler.toml` | 라우트(`<도메인>/r/*`), 한도 초과 시 fail open. 비밀값은 없다. |
| `site/assets/js/lib/preview.js` | 링크와 data로 미리보기 태그 값을 고르는 순수 함수. Node로 테스트한다. |
| `site/assets/og/img1/*.png` | 판정별 고정 이미지, 1200×630. |
| `site/index.html` | 기본 미리보기 태그를 둔다. Worker는 이 태그의 값만 바꾼다. |

- `lib/` 모듈은 서로 **상대 경로로만** import한다(브라우저와 wrangler 번들 모두에서 해석되게).
- `/r/*` 응답의 본문은 언제나 `index.html`이고 상태 코드는 200이다(Worker가 있든 없든).

## Worker 처리 순서

1. `ctx.passThroughOnException()`을 먼저 부르고, 핸들러 전체를 try/catch로 감싼다. 어떤 실패든 원본 응답을 그대로 돌려준다.
2. 원본 응답(`fetch(request)` → Pages의 `index.html`)과 data를 **동시에** 요청한다.
   data는 같은 도메인의 `/data/index.json`, `stocks.json`, `adjust.json`, `inactive.json`(Worker 라우트 밖이라 Pages가 바로 준다).
3. `new URL(request.url).pathname`을 **디코딩하지 않고** 브라우저와 같은 `lib` 해석 함수에 넣는다. 실패하면 원본 그대로.
4. `index.json`에서 체결일을 찾으면 `close/<체결일>.json`을 받는다. data 읽기 전체가 1초를 넘으면 원본 그대로 준다.
5. 결과 화면과 같은 규칙으로 상태를 정하고 아래 표대로 값을 고른다. "오늘"은 `lib/`의 한국 시간 함수로 구한다.
6. `HTMLRewriter`로 아래 태그의 `content`와 `<title>`을 바꾼다. 값은 `setAttribute`·`setInnerContent`(텍스트)로 넣어 이스케이프한다.
7. GET과 HEAD를 같게 처리한다. URL과 링크 본문을 로그에 쓰지 않는다.

## 바꾸는 태그

| 태그 | 값 |
|---|---|
| `<title>`, `og:title`, `twitter:title` | 아래 상태별 제목 |
| `og:description`, `twitter:description` | 아래 상태별 설명 |
| `og:image`, `twitter:image` | 요청 origin + 이미지 경로(절대 URL) |
| `og:url` | 요청 origin + `/r/<본문>` + (요청에 `d`가 있으면 `?d=<d>`). 그 밖의 쿼리는 뺀다. |

고정값(바꾸지 않음): `og:type`=`website`, `og:site_name`=서비스 이름(미정), `og:image:width`=1200, `og:image:height`=630,
`og:image:alt`=제목과 같은 문구(Worker가 바꾼다), `twitter:card`=`summary_large_image`.
기본 `index.html`에는 `og:url`을 두지 않는다(Worker가 없을 때 `/r/` 주소가 루트 카드로 캐시되지 않게).

## 상태별 미리보기

| 상태 | 제목 | 설명 | 이미지 |
|---|---|---|---|
| 결과 | `[가짜 매수] <종목명> 참았더니 <표시 수익률>, <판정>` | `가짜 매수 장난감 · <기준 날짜> 종가 기준 · 투자 권유 아님` | 판정별 |
| 체결 대기, 체결 완료 | `[가짜 매수] <종목명> 가짜로 샀어요. 참길 잘했을까요?` | `가짜 매수 장난감 · 결과가 나오면 이 링크에서 볼 수 있어요` | 체결 대기 |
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

- `tests/js/preview.test.js`: 상태별 제목·설명·이미지, 해석 실패, data 누락, `og:url` 정규화.
- 개인 도메인 연결 후 카카오 개발자 도구의 "카카오톡 URL 메타정보 관리"로 실제 수집 결과를 본다(`curl`로는 수집기를 재현할 수 없다).
- Worker를 끈 상태(라우트 삭제)에서도 `/r/…`가 결과 화면으로 열리는지 본다.
- 배포 후 대시보드에서 요청 수와 CPU 시간을 확인해 ADR 0003의 "확인할 것"을 닫는다.
