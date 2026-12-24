const UA = "shiphip-probe/1.6 (+https://github.com/MuhammadAiez/shiphip)";
const wait = (ms = 2000) => new Promise((r) => setTimeout(r, ms));
const cut = (o, n = 2500) => JSON.stringify(o, (k, v) => (typeof v === "string" && v.length > 200 ? v.slice(0, 200) + "…" : v), 1).slice(0, n);
async function get(label, u, f, accept = "application/json") {
  await wait();
  const t0 = Date.now();
  try {
    const res = await fetch(u, { headers: { "User-Agent": UA, Accept: accept }, signal: AbortSignal.timeout(90000) });
    const t = await res.text();
    console.log(`\n=== ${res.status} ${Date.now() - t0}ms ${label}`);
    try { console.log(f ? f(t, res) : t.slice(0, 1200)); } catch (e) { console.log("parse fail", e.message, t.slice(0, 500)); }
  } catch (e) { console.log(`\n=== ERR ${Date.now() - t0}ms ${label} ${e.name} ${e.cause?.code || e.message}`); }
}
const pp = (backend, q, extra = {}) => {
  const u = new URL("https://archive.org/services/search/beta/page_production/");
  u.searchParams.set("service_backend", backend); u.searchParams.set("user_query", q); u.searchParams.set("hits_per_page", "5");
  for (const [k, v] of Object.entries(extra)) u.searchParams.set(k, v);
  return u.toString();
};
const ftsShow = (t) => { const j = JSON.parse(t); const h = j.response?.body?.hits; return `total=${h?.total} errs=${cut(j.response?.errors)}\n` + (h?.hits || []).map((x) => `${x.fields?.identifier} | ${x.fields?.title} | year=${x.fields?.year} date=${x.fields?.date} pub=${x.fields?.publicdate} | coll=${x.fields?.collection} | hl=${JSON.stringify(x.highlight)?.slice(0, 200)}`).join("\n") + "\nfieldkeys=" + Object.keys(h?.hits?.[0]?.fields || {}).join(",") + "\nhitkeys=" + Object.keys(h?.hits?.[0] || {}).join(","); };

const quote = '"a truth universally acknowledged"';
await get("fts quote default", pp("fts", quote), ftsShow);
await get("fts quote sort year:asc", pp("fts", quote, { sort: "year:asc" }), ftsShow);
await get("fts quote sort date:asc", pp("fts", quote, { sort: "date:asc" }), ftsShow);
await get("fts quote mediatype texts year filter", pp("fts", `${quote} AND year:[1700 TO 1830]`), ftsShow);
await get("fts quote2", pp("fts", '"the medium is the message"', { sort: "year:asc" }), ftsShow);
await get("wikisource quote", "https://en.wikisource.org/w/api.php?action=query&list=search&srsearch=%22a%20truth%20universally%20acknowledged%22&srlimit=5&format=json&formatversion=2&maxlag=5", (t) => cut(JSON.parse(t).query));
await get("cdx yearly example.com", "https://web.archive.org/cdx/search/cdx?url=example.com&output=json&fl=timestamp,original,statuscode,digest,length&collapse=timestamp:4&filter=statuscode:200", (t) => { const j = JSON.parse(t); return `rows=${j.length}\n` + j.slice(0, 6).map((r) => r.join(" ")).join("\n") + "\n...\n" + j.slice(-3).map((r) => r.join(" ")).join("\n"); });
await get("cdx yearly showDupeCount", "https://web.archive.org/cdx/search/cdx?url=example.com&output=json&fl=timestamp,digest&collapse=timestamp:4&showDupeCount=true&limit=5", (t) => t.slice(0, 600));
await get("cdx count per year via timestamp:4 collapse showNumPages", "https://web.archive.org/cdx/search/cdx?url=example.com&showNumPages=true", (t) => t.slice(0, 200));
await get("wayback available dead", "https://archive.org/wayback/available?url=" + encodeURIComponent("http://www.geocities.com/") + "&timestamp=2008", (t) => t.slice(0, 600));
await get("snapshot read id_", "https://web.archive.org/web/2010id_/http://example.com/", (t, r) => `final=${r.url} ct=${r.headers.get("content-type")}\n` + t.slice(0, 200), "text/html");
await get("OL isbn", "https://openlibrary.org/search.json?isbn=9780141439518&fields=key,title,author_name,first_publish_year,ebook_access,ia,isbn&limit=2", (t) => cut(JSON.parse(t), 1500));
await get("OL isbn q", "https://openlibrary.org/search.json?q=isbn:9780141439518&fields=key,title,author_name&limit=2", (t) => cut(JSON.parse(t), 800));
for (const u of ["https://httpbin.org/status/404", "https://example.com/", "http://this-domain-should-not-exist-zz9.com/", "https://github.com/MuhammadAiez/does-not-exist-repo-zz"]) {
  await wait(800);
  const t0 = Date.now();
  try { const r = await fetch(u, { method: "HEAD", redirect: "manual", headers: { "User-Agent": UA }, signal: AbortSignal.timeout(8000) }); console.log(`\n=== HEAD ${r.status} ${Date.now() - t0}ms ${u} loc=${r.headers.get("location")}`); }
  catch (e) { console.log(`\n=== HEAD ERR ${u} ${e.cause?.code || e.message}`); }
}
