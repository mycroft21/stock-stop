# 운영 배포 (hi-there 서버)

`https://stock-stop.duckdns.org`는 hi-there와 같은 Oracle Cloud 서버에서 돈다. 결정과 위험은 [ADR 0004](adr/0004-hosting-on-shared-server.md).

```
인터넷 ─443→ caddy (hi-there compose) ─Host로 나눔─┬→ app:3000        (hi-there)
                                                    └→ stock-stop:8080 (이 레포, 네트워크 edge)
```

## hi-there 쪽 변경 (hi-there 레포에서 PR)

1. **전용 네트워크 `edge`**. 서버에서 한 번 `docker network create edge`. hi-there `docker-compose.yml`의 `caddy`만 이 네트워크에도 붙인다.
   `db`·`app`이 있는 hi-there 기본 네트워크에는 stock-stop을 붙이지 않는다.
   ```yaml
   services:
     caddy:
       networks: [default, edge]
   networks:
     edge:
       external: true
   ```
2. **Caddyfile**에 블록을 더한다. 주소 이름(Host)으로 나뉘므로 포트·경로를 따로 쓰지 않는다.
   ```
   stock-stop.duckdns.org {
       encode zstd gzip
       reverse_proxy stock-stop:8080 {
           lb_try_duration 10s
       }
   }
   ```
   `lb_try_duration`은 stock-stop이 재시작하는 몇 초 동안 502 대신 기다리게 한다.
   Caddyfile은 파일 하나를 마운트하므로 고친 뒤 `docker compose up -d --force-recreate caddy`로 다시 만든다(`caddy reload`는 옛 파일을 읽을 수 있다).
3. **DuckDNS**: `.env.production`과 `.env.production.example`을 `DUCKDNS_SUBDOMAIN=hey-there,stock-stop`으로 바꾸고
   `docker compose up -d duckdns`로 다시 만든다(`restart`는 `env_file` 변경을 반영하지 않는다).
4. **운영 규칙**(hi-there CLAUDE.md에 적는다): Caddy가 stock-stop도 받는다. `docker compose down` 대신 서비스별 `up -d`를 쓴다(내리면 stock-stop 링크도 끊긴다).
   Caddy에 접근 로그를 켜지 않는다. docker 로그 로테이션(`logging: max-size`)을 둔다.

## stock-stop 설치 (서버에서 한 번)

1. **배포 사용자**: docker 그룹에 속한 사용자로 한다(이하 그 사용자 기준).
2. **deploy key**: `ssh-keygen -t ed25519 -f ~/.ssh/stock-stop-deploy -N ''` 후 공개키를 GitHub 레포 Settings → Deploy keys에 읽기 전용으로 등록한다.
   `~/.ssh/config`:
   ```
   Host github-stock-stop
       HostName github.com
       User git
       IdentityFile ~/.ssh/stock-stop-deploy
       IdentitiesOnly yes
   ```
   `ssh-keyscan github.com >> ~/.ssh/known_hosts`(cron은 확인 질문에 답하지 못한다).
3. **clone**: `git clone git@github-stock-stop:mycroft21/stock-stop.git /opt/stock-stop`. 이 clone은 배포 전용이다. 손으로 고치지 않는다.
4. **컨테이너**: `cd /opt/stock-stop && docker compose -f deploy/compose.yml up -d`.
   `deploy/compose.yml`은 다음을 지킨다.
   - 최상위 `name: stock-stop`(프로젝트 이름이 디렉터리 이름 `deploy`가 되지 않게).
   - 서비스 이름과 `container_name`은 `stock-stop`(hi-there의 `app`·`db`·`caddy`·`duckdns`와 겹치지 않게).
   - 이미지는 공식 `node`의 고정 태그(예: `node:22.11.0-alpine`), 명령 `node server/server.js --port 8080`.
   - 레포 **디렉터리** 전체를 `/app`에 읽기 전용으로 마운트한다(파일 하나씩 마운트하면 `git pull`이 만든 새 파일을 못 본다).
   - `user: node`, `read_only: true`, `restart: unless-stopped`, `logging: {driver: json-file, options: {max-size: 10m, max-file: "3"}}`.
   - 포트를 열지 않고 `edge` 네트워크(`external: true`)에만 붙는다.
   - 이름 있는 볼륨 `stats`를 `/var/lib/stock-stop`에 붙이고 명령에 `--stats /var/lib/stock-stop`을 더한다(요청 종류별 개수, [ADR 0008](adr/0008-count-only-metrics.md)).

   **볼륨 소유자(처음 한 번)**: 새 볼륨은 root 소유라 `user: node`가 쓰지 못한다. 컨테이너를 처음 띄운 뒤 한 번만 한다.
   ```
   docker compose -f deploy/compose.yml run --rm --no-deps --user root stock-stop chown node:node /var/lib/stock-stop
   ```
   하지 않아도 서버는 돈다. 쓰기 오류(`EACCES`)만 로그에 남고 개수는 메모리에만 쌓인다.
   볼륨은 `--force-recreate`에도 남는다(`down -v`만 지운다).
5. **cron**(갱신): `*/5 * * * * flock -n /tmp/stock-stop-update.lock /opt/stock-stop/deploy/update.sh >> ~/stock-stop-update.log 2>&1`.
6. **수집 실행 토큰**([ADR 0005](adr/0005-collect-trigger-from-server.md)): GitHub에서 fine-grained 토큰을 만든다(Repository access `stock-stop` 하나,
   Permissions: Actions read and write, 만료 1년). `~/.config/stock-stop/github-auth`에 `Authorization: Bearer <토큰>` 한 줄로 넣고 `chmod 600`.
   만료 2주 전 캘린더 알림을 둔다.
7. **cron**(수집 실행): 먼저 `timedatectl`로 서버 시간대를 본다. 시각표는 [operations.md](spec/operations.md#수집-시각).
   - UTC이면 `15,45 4,5 * * 1-5` 와 `15 10 * * 1-5`
   - Asia/Seoul이면 `15,45 13,14 * * 1-5` 와 `15 19 * * 1-5`
   - 명령: `/opt/stock-stop/deploy/trigger-collect.sh >> ~/stock-stop-trigger.log 2>&1`
8. **GitHub 알림**: Settings → Notifications → System → Actions에서 실패한 워크플로만 메일로 받게 한다([operations.md](spec/operations.md#알림)).

## `deploy/update.sh`

1. `git fetch origin main` 후 `git reset --hard origin/main`(배포 전용 clone이라 로컬 변경을 버린다. 강제 푸시에도 멈추지 않는다).
2. 마지막으로 **배포에 성공한** 커밋을 레포 밖 파일(`~/.stock-stop-deployed`)에서 읽어 지금 HEAD와 비교한다.
   - `deploy/`가 바뀌었으면 `docker compose -f deploy/compose.yml up -d`.
   - 그렇지 않고 `server/`나 `site/assets/js/lib/`가 바뀌었으면 `docker compose -f deploy/compose.yml restart stock-stop`.
   - data와 그 밖의 `site/` 파일은 서버가 요청마다 디스크에서 읽으므로 아무것도 하지 않는다.
3. 위 명령이 성공했을 때만 HEAD를 그 파일에 쓴다. 실패하면 다음 회차가 다시 시도한다.
4. 실패하면 0이 아닌 코드로 끝나고 로그에 남는다. `deploy/`를 만드는 PR에서 `scripts/check.sh`의 ShellCheck 대상에 `deploy/*.sh`를 더한다.

## `deploy/trigger-collect.sh`

`POST https://api.github.com/repos/mycroft21/stock-stop/actions/workflows/update-prices.yml/dispatches`를 보낸다.
- 본문 `{"ref":"main","inputs":{"days":"10","source":"server"}}`. 헤더 `-H @~/.config/stock-stop/github-auth`, `Accept: application/vnd.github+json`,
  `X-GitHub-Api-Version: 2022-11-28`. 토큰을 명령 인자·출력에 넣지 않는다.
- `--max-time 30`. 네트워크 오류와 5xx는 10초 간격으로 2번 더 시도한다.
- 2xx면 성공. 아니면 시각과 상태 코드만 로그에 남기고 0이 아닌 코드로 끝난다(알림은 없다. 늦어지면 신선도 확인이 알린다).

## 배포 후 확인

- 집계: 홈과 `/r/아무거나`를 한 번씩 연 뒤 1분 지나 `docker compose -f deploy/compose.yml exec stock-stop cat /var/lib/stock-stop/$(TZ=Asia/Seoul date +%Y%m%d).json`.
  `{"home":…,"m":…,"r":…,"w":…}`이 나오면 된다. 파일이 없고 `docker logs stock-stop`에 `stats EACCES`가 있으면 위 소유자 절차를 한다.

- `curl -sI https://stock-stop.duckdns.org/` 200, `/data/index.json`의 `Cache-Control`, 없는 경로 404와 `no-store`.
- Caddy를 거쳐 `If-None-Match`로 304가 오는지(`encode`가 ETag를 바꾸는지 함께 본다).
- `/r/<실제 링크>` 응답의 미리보기 태그, 카카오 개발자 도구 "카카오톡 URL 메타정보 관리"의 수집 결과.
- 3G 측정: 카톡 인앱 브라우저, 첫 방문과 재방문, 결과 링크가 2초 안에 보이는지(N1). 서버 리전이 한국이 아니면 ADR 0004를 다시 본다.
- Caddy는 HTTP/3를 광고하지만 compose가 `443/udp`를 열지 않는다. 측정에서 문제가 보이면 `443:443/udp`를 연다.
