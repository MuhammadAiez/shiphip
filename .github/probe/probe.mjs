// Temporary: print the shape of candidate APIs. Not part of the product.
const UA = "shiphip-probe/1.1 (+https://github.com/MuhammadAiez/shiphip)";
const base = "https://archive.org/services/search/beta/page_production/?service_backend=tvs&hits_per_page=3";
const enc = (o) => encodeURIComponent(JSON.stringify(o));
const urls = [
  `${base}&user_query=${encodeURIComponent('"climate change"')}&filter_map=${enc({ creator: { CNNW: "inc" } })}`,
  `${base}&user_query=${encodeURIComponent('"climate change" AND creator:CNNW')}`,
  `${base}&user_query=${encodeURIComponent('"climate change"')}&filter_map=${enc({ date: { "2025-01-01": "gte", "2025-02-01": "lte" } })}&sort=date:asc`,
  `${base}&user_query=${encodeURIComponent('"climate change"')}&page=2`,
  `${base}&user_query=${encodeURIComponent('"climate change"')}&filter_map=${enc({ language: { eng: "inc" } })}`,
  "https://archive.org/services/search/beta/page_production/?service_backend=fts&hits_per_page=2&user_query=" + encodeURIComponent('"mosquito" AND collection:journals') + "&page=2",
  "https://archive.org/services/search/beta/page_production/?service_backend=tvs&hits_per_page=2&user_query=" + encodeURIComponent("((("),
];
for (const u of urls) {
  await new Promise((r) => setTimeout(r, 3000));
  const t0 = Date.now();
  try {
    const res = await fetch(u, { headers: { "User-Agent": UA, Accept: "application/json" } });
    const j = await res.json();
    const hits = j.response?.body?.hits;
    console.log(`\n=== ${res.status} ${Date.now() - t0}ms ${decodeURIComponent(u)}\n total=${hits?.total} returned=${hits?.returned}`);
    for (const h of hits?.hits ?? []) console.log(`  ${h.fields.identifier} | ${h.fields.creator} | ${h.fields.date} | ${h.fields.language} | start=${h.fields.start}`);
    if (!hits) console.log(JSON.stringify(j.response?.errors ?? j.error ?? j).slice(0, 600));
  } catch (e) {
    console.log(`\n=== ERROR ${u}: ${e.message}`);
  }
}
