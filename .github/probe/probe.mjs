// Temporary: print the shape of candidate APIs. Not part of the product.
const UA = "shiphip-probe/1.3 (+https://github.com/MuhammadAiez/shiphip)";
const urls = [
  ["json", "https://openlibrary.org/search.json?q=pride+and+prejudice&fields=key,title,author_name,first_publish_year,language,ebook_access,has_fulltext,ia,oclc,isbn,lccn,id_project_gutenberg,id_wikisource,public_scan_b,edition_count&limit=2"],
  ["json", "https://en.wikisource.org/w/api.php?action=query&list=search&srsearch=pride+and+prejudice&srnamespace=0&srlimit=2&format=json&formatversion=2"],
  ["json", "https://en.wikisource.org/w/api.php?action=query&prop=extracts|info|pageprops&explaintext=1&exchars=600&titles=Pride_and_Prejudice&inprop=url&format=json&formatversion=2&redirects=1"],
  ["json", "https://en.wikisource.org/w/api.php?action=parse&page=Pride_and_Prejudice/Chapter_1&prop=text|categories&format=json&formatversion=2&disablelimitreport=1"],
  ["json", "https://catalog.hathitrust.org/api/volumes/brief/oclc/424023.json"],
  ["json", "https://www.loc.gov/books/?q=pride+and+prejudice&fo=json&c=2&at=results,pagination"],
  ["head", "https://www.gutenberg.org/cache/epub/feeds/pg_catalog.csv"],
  ["head", "https://aleph.gutenberg.org/1/3/4/1342/"],
];
for (const [kind, u] of urls) {
  await new Promise((r) => setTimeout(r, kind === "head" ? 2500 : 4000));
  try {
    const res = await fetch(u, { method: kind === "head" ? "HEAD" : "GET", headers: { "User-Agent": UA, Accept: "application/json, */*" }, redirect: "manual" });
    let out = "";
    if (kind !== "head") { const t = await res.text(); try { out = JSON.stringify(JSON.parse(t), null, 1); } catch { out = t; } }
    console.log(`\n=== ${res.status} ${res.headers.get("content-type")} len=${res.headers.get("content-length")} loc=${res.headers.get("location") ?? ""} ra=${res.headers.get("retry-after") ?? ""}\n${u}\n${out.slice(0, 6000)}`);
  } catch (e) {
    console.log(`\n=== ERROR ${u}: ${e.message} ${e.cause?.code ?? ""}`);
  }
}
await new Promise((r) => setTimeout(r, 2500));
try {
  const res = await fetch("https://www.gutenberg.org/cache/epub/feeds/pg_catalog.csv", { headers: { "User-Agent": UA, Range: "bytes=0-2999" } });
  console.log(`\n=== CSV ${res.status} ${res.headers.get("content-range")}\n${(await res.text()).slice(0, 3000)}`);
} catch (e) { console.log("CSV error", e.message); }
