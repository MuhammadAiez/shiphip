// Temporary: print the shape of candidate APIs. Not part of the product.
const UA = "shiphip-probe/1.1 (+https://github.com/MuhammadAiez/shiphip)";
const urls = [
  "https://search.fatcat.wiki/fatcat_release/_search?q=%22climate%20change%22%20AND%20in_ia:true&size=2",
  "https://scholar.archive.org/search?q=climate+change&limit=2&format=json",
  "https://scholar.archive.org/api/search?q=climate+change&limit=2",
  "https://scholar.archive.org/feed/rss?q=climate+change",
  "https://scholar.archive.org/api/fatcat/v1/lookup_release?extid_type=doi&extid_value=10.1038/nature14539",
  "https://archive.org/services/search/beta/page_production/?user_query=climate&service_backend=tvs&hits_per_page=2",
  "https://archive.org/services/search/beta/page_production/?user_query=climate&service_backend=fts&hits_per_page=2",
  "https://archive.org/advancedsearch.php?q=collection%3Atvnews+AND+climate&fl%5B%5D=identifier&fl%5B%5D=title&rows=2&output=json",
  "https://web.archive.org/web/20240101000000id_/https://example.com/",
  "https://web.archive.org/cdx/search/cdx?url=example.com&output=json&limit=-2",
];
for (const u of urls) {
  await new Promise((r) => setTimeout(r, 1500));
  try {
    const res = await fetch(u, { headers: { "User-Agent": UA, Accept: "application/json, */*" }, redirect: "manual" });
    const text = await res.text();
    console.log(`\n=== ${res.status} ${res.headers.get("content-type")} loc=${res.headers.get("location") ?? ""}\n${u}\n${text.slice(0, 2500)}`);
  } catch (e) {
    console.log(`\n=== ERROR ${u}: ${e.message}`);
  }
}
