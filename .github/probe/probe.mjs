// Temporary: print the shape of candidate APIs. Not part of the product.
const UA = "shiphip-probe/1.1 (+https://github.com/MuhammadAiez/shiphip)";
const urls = [
  ["hits", "https://archive.org/services/search/beta/page_production/?user_query=%22climate%20change%22&service_backend=tvs&hits_per_page=2&filter_map=%7B%22date%22%3A%7B%222026-01-01%22%3A%22gte%22%7D%7D&sort=date%3Adesc"],
  ["err", "https://archive.org/services/search/beta/page_production/?user_query=climate&service_backend=scholar&hits_per_page=1"],
  ["raw", "https://archive.org/advancedsearch.php?q=identifier%3Apaper-doi-10*&fl%5B%5D=identifier&fl%5B%5D=title&fl%5B%5D=collection&rows=3&output=json"],
  ["raw", "https://archive.org/advancedsearch.php?q=collection%3Ajournals+AND+climate&fl%5B%5D=identifier&fl%5B%5D=title&fl%5B%5D=collection&rows=3&output=json"],
  ["hits", "https://archive.org/services/search/beta/page_production/?user_query=%22climate%20change%22%20AND%20collection%3Ajournals&service_backend=fts&hits_per_page=2"],
];
for (const [kind, u] of urls) {
  await new Promise((r) => setTimeout(r, 3000));
  try {
    const res = await fetch(u, { headers: { "User-Agent": UA, Accept: "application/json" } });
    const text = await res.text();
    let out = text;
    try {
      const j = JSON.parse(text);
      if (kind === "hits") out = JSON.stringify({ total: j.response?.body?.hits?.total, hits: j.response?.body?.hits?.hits, aggs: Object.keys(j.response?.body?.aggregations ?? {}) }, null, 1);
      if (kind === "err") { delete j.session_context; out = JSON.stringify(j.response ?? j, null, 1); }
    } catch {}
    console.log(`\n=== ${res.status} ${u}\n${out.slice(0, 9000)}`);
  } catch (e) {
    console.log(`\n=== ERROR ${u}: ${e.message}`);
  }
}
