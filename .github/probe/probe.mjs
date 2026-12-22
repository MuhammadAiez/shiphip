// Temporary: print the shape of candidate APIs. Not part of the product.
const UA = "shiphip-probe/1.1 (+https://github.com/MuhammadAiez/shiphip)";
const urls = [
  ["json", "https://archive.org/services/search/beta/page_production/?user_query=%22climate%20change%22&service_backend=tvs&hits_per_page=2"],
  ["json", "https://archive.org/services/search/beta/page_production/?user_query=%22steam%20engine%22&service_backend=fts&hits_per_page=2"],
  ["json", "https://archive.org/services/search/beta/page_production/?user_query=%22climate%20change%22&service_backend=tvs&hits_per_page=2&filter_map=%7B%22date%22%3A%7B%222024-01-01%22%3A%22gte%22%7D%7D"],
  ["json", "https://api.fatcat.wiki/v0/release/lookup?doi=10.1038/nature14539&expand=files"],
  ["text", "https://scholar.archive.org/api/fatcat/v1/lookup_release?extid_type=doi&extid_value=10.1038/nature14539"],
  ["text", "https://web.archive.org/web/2024id_/https://example.com/"],
];
function strip(o) {
  if (o && typeof o === "object" && !Array.isArray(o)) { const c = { ...o }; delete c.session_context; return c; }
  return o;
}
for (const [kind, u] of urls) {
  await new Promise((r) => setTimeout(r, 4000));
  try {
    const res = await fetch(u, { headers: { "User-Agent": UA, Accept: "application/json, */*" }, redirect: "manual" });
    const text = await res.text();
    let out = text;
    if (kind === "json") { try { out = JSON.stringify(strip(JSON.parse(text)), null, 1); } catch {} }
    console.log(`\n=== ${res.status} ${res.headers.get("content-type")} loc=${res.headers.get("location") ?? ""}\n${u}\n${out.slice(0, 7000)}`);
  } catch (e) {
    console.log(`\n=== ERROR ${u}: ${e.message} ${e.cause?.code ?? ""}`);
  }
}
