# 0004. hi-there 서버에 함께 올린다

- 상태: 채택
- 날짜: 2026-10-30
- ADR 0001의 3번(Cloudflare Pages 호스팅)을 대신한다. 나머지(DB 없음, Actions 수집, `site/` 배포 루트, 빌드 없음)는 그대로다.

## 배경

결과별 공유 미리보기(ADR 0003)에는 요청을 받는 코드가 필요하다. Cloudflare Pages + Worker로 하면 무료 한도·fail open·도메인 구입 같은
조건이 붙는다. 그런데 이미 운영 중인 hi-there(Oracle Cloud 서버 1대, docker compose, Caddy가 80/443과 인증서 담당, DuckDNS 주소)가 있다.
같은 서버에 작은 서버 하나를 더 올리면 한도 걱정 없이 미리보기를 만들 수 있고, 도메인도 사지 않아도 된다.

## 결정

1. **주소는 `https://stock-stop.duckdns.org`.** hi-there와 같은 DuckDNS 계정의 무료 이름이다. 퍼진 링크는 이 주소에 묶인다.
2. **hi-there 서버에 컨테이너 하나(`stock-stop`)를 더 띄운다.** 내부 포트 8080, 호스트에 포트를 열지 않는다.
   hi-there의 Caddy가 주소 이름(Host)으로 나눠 이 컨테이너로 넘긴다. 둘은 전용 docker 네트워크 `edge`로만 이어진다
   (stock-stop은 hi-there의 DB·앱 네트워크에 붙지 않는다).
3. **서버는 의존성 없는 Node 스크립트 하나(`server/server.js`)다.** `site/`의 파일을 주고, `/r/*`에는 결과별 미리보기 태그를 넣은
   `index.html`을 준다(ADR 0003). 공식 `node` 이미지(고정 태그)에 레포를 읽기 전용으로 마운트해 실행한다. 이미지 빌드가 없다.
   data와 페이지 파일은 요청마다 디스크에서 읽는다(캐시하지 않는다).
4. **배포는 서버가 끌어온다.** 호스트 cron이 5분마다 `deploy/update.sh`로 main을 받아 오고, 코드가 바뀌었으면 컨테이너를 재시작한다.
   GitHub에 서버 접속 키를 두지 않는다. 서버는 읽기 전용 deploy key로 레포를 받는다.
5. **분석은 쿠키 없는 Cloudflare Web Analytics 비콘을 쓰되 `/r/*` 응답에는 넣지 않는다.** 비콘은 페이지 주소를 Cloudflare로 보내는데,
   `/r/` 주소에는 종목·금액이 들어 있다. 결과 링크 열람 수는 집계하지 않는다.

절차는 [deploy.md](../deploy.md).

## 대안

- **Cloudflare Pages + Worker (ADR 0003 초안)**: CDN이 있고 서버 관리가 없다. 무료 한도 초과·CPU 초과 시 동작, fail open, 도메인 구입(연 1~2만원)이 필요하다.
- **hi-there 앱(Next.js) 안에 라우트로 넣기**: 컨테이너가 하나 줄지만 두 프로젝트의 배포·장애가 묶인다.
- **포트를 붙인 주소(`hey-there.duckdns.org:8080`)**: Caddy 설정이 필요 없다. 카톡 미리보기가 포트 붙은 주소를 잘 수집하지 않는다는 보고가 있고, 인증서를 따로 다뤄야 한다.
- **hi-there 기본 네트워크에 붙기**: 설정이 가장 적다. 네트워크 이름이 hi-there clone 디렉터리 이름에 묶이고, hi-there를 내리면 네트워크가 지워져 stock-stop이 다시 뜨지 못하며, DB가 있는 네트워크를 같이 쓴다.

## 결과

- 장점: 운영비 0원(이미 있는 서버, 무료 DNS). 한도·fail open 걱정이 없다. 로컬 미리보기와 운영이 같은 `server.js`다.
- 비용과 위험:
  - **서버나 hi-there의 Caddy가 멈추면 그동안 모든 링크가 열리지 않는다**(N6). hi-there를 `down`하면 같이 끊긴다(deploy.md 운영 규칙).
  - **주소가 남의 무료 도메인(DuckDNS)에 묶인다.** DuckDNS가 서비스를 끝내거나 계정·이름을 잃으면 퍼진 링크는 영구히 죽고,
    다른 주소로 옮겨 줄 방법도 없다. Oracle Always Free 인스턴스가 회수되는 것도 같은 범주다. 장난감 규모라 받아들인다.
  - CDN이 없다. 3G에서 2초(N1)는 서버 지역에 달렸다. 배포 후 측정한다.
  - 봇의 data 커밋이 반영되기까지 최대 5분 더 걸린다. `git` 갱신 중 몇 ms 동안은 옛 파일과 새 파일이 섞여 읽힐 수 있다(다음 요청에서 바로 맞춰진다).
  - PR별 미리보기 배포가 없다. 화면 변경은 로컬 미리보기 스크린샷으로 확인한다.
  - hi-there 레포의 compose·Caddyfile·`.env.production`을 함께 고쳐야 한다(deploy.md).
  - 기록: `server.js`는 요청 경로를 로그에 쓰지 않는다. Caddy는 접근 로그를 켜지 않지만, stock-stop이 재시작하는 동안 업스트림 오류가 나면
    Caddy의 오류 로그에 요청 주소와 IP가 남을 수 있다(N4).
