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
const ftsShow = (t) => { const j = JSON.parse(t); const h = j.response?.body?.hits; return `total=${h?.total} errs=${JSON.stringify(j.response?.errors ?? null).slice(0,300)}\n` + (h?.hits || []).map((x) => `${x.fields?.identifier} | ${x.fields?.title} | year=${x.fields?.year} date=${x.fields?.date} pub=${x.fields?.publicdate} | coll=${x.fields?.collection} | hl=${JSON.stringify(x.highlight)?.slice(0, 200)}`).join("\n") + "\nfieldkeys=" + Object.keys(h?.hits?.[0]?.fields || {}).join(",") + "\nhitkeys=" + Object.keys(h?.hits?.[0] || {}).join(","); };

const quote = '"a truth universally acknowledged"';
await get("fts quote default", pp("fts", quote), ftsShow);
await get("fts quote sort year:asc", pp("fts", quote, { sort: "year:asc" }), ftsShow);
await get("fts quote2 default", pp("fts", '"the medium is the message"'), ftsShow);
await get("fts quote2 year:asc", pp("fts", '"the medium is the message"', { sort: "year:asc" }), ftsShow);
