# stock-stop

사고 싶은 주식을 가짜로 사두고, 실제 종가로 "참길 잘했는지" 나중에 확인하는 웹 장난감.
서버·DB 없이 정적 사이트(Cloudflare Pages) + GitHub Actions 시세 수집으로 동작하고, 가짜 매수 기록은 결과 링크 안에만 있다.

> 투자 권유가 아니다. 시세는 공공데이터포털 "금융위원회_주식시세정보"의 전일 종가이며 실시간이 아니다.

## 문서

- [요구사항](docs/requirements.md)
- 스펙: [결과 링크](docs/spec/result-link.md), [시세 데이터](docs/spec/data.md), [화면](docs/spec/screens.md), [공유 미리보기](docs/spec/share-preview.md)
- [컨벤션](docs/conventions.md), [개발 가이드](docs/development.md), [결정 기록(ADR)](docs/adr/)

## 시작

```bash
npm ci
scripts/check.sh   # 전체 검증(CI와 동일)
```

필요한 도구와 처음 한 번 하는 설정(공공데이터 API 키, Cloudflare Pages, GitHub 설정)은 [개발 가이드](docs/development.md)에 있다.
