// 종목 검색 (B1, docs/spec/screens.md 종목 검색). 정렬은 맞는 방식으로만 정한다(인기 신호 없음).

export const MAX_RESULTS = 30;

export function normalize(s) {
  return s.normalize("NFC").replace(/\s+/g, "").toLowerCase();
}

/** 검색용 색인: stocks.json items → [{ code, name, market, key }] */
export function buildIndex(items) {
  return items.map(([code, name, market]) => ({ code, name, market, key: normalize(name) }));
}

/** → { results: [...최대 30개], more: boolean } */
export function search(index, query) {
  const q = normalize(query);
  if (!q) return { results: [], more: false };
  const codeQ = q.toUpperCase();
  const ranked = [];
  for (const s of index) {
    let rank = 0;
    if (s.key === q || s.code === codeQ) rank = 1;
    else if (s.key.startsWith(q)) rank = 2;
    else if (s.code.startsWith(codeQ)) rank = 3;
    else if (s.key.includes(q)) rank = 4;
    if (rank) ranked.push([rank, s]);
  }
  ranked.sort(
    (a, b) =>
      a[0] - b[0] ||
      a[1].name.length - b[1].name.length ||
      (a[1].code < b[1].code ? -1 : a[1].code > b[1].code ? 1 : 0),
  );
  return {
    results: ranked.slice(0, MAX_RESULTS).map(([, s]) => s),
    more: ranked.length > MAX_RESULTS,
  };
}
