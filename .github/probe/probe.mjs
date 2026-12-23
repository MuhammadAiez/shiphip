const UA = "shiphip-probe/1.4 (+https://github.com/MuhammadAiez/shiphip)";
const urls = [
  "https://standardebooks.org/feeds/opds/all",
  "https://standardebooks.org/feeds/atom/all?query=pride",
  "https://standardebooks.org/ebooks?query=pride+prejudice",
  "https://standardebooks.org/feeds/opds/new-releases",
  "https://www.googleapis.com/books/v1/volumes?q=pride+and+prejudice&filter=free-ebooks&maxResults=3&printType=books",
  "https://librivox.org/api/feed/audiobooks/?title=%5Epride&format=json&limit=3&extended=1",
  "https://openstax.org/apps/cms/api/v2/pages/?type=books.Book&fields=title,cover_url,book_state,license_name,license_url,webview_rex_link,high_resolution_pdf_url,authors,description&limit=3",
  "https://open.umn.edu/opentextbooks/textbooks.json?term=biology",
  "https://open.umn.edu/opentextbooks/textbooks/search.json?term=biology",
  "https://directory.doabooks.org/rest/search?query=climate&expand=metadata,bitstreams&limit=2",
  "https://nap.nationalacademies.org/robots.txt",
  "https://nap.nationalacademies.org/search/?term=climate",
  "https://api.dp.la/v2/items?q=pride&page_size=1",
  "https://api.europeana.eu/record/v2/search.json?query=pride&rows=1",
  "https://standardebooks.org/robots.txt",
  "https://librivox.org/robots.txt",
];
for (const u of urls) {
  await new Promise((r) => setTimeout(r, 2000));
  try {
    const res = await fetch(u, { headers: { "User-Agent": UA, Accept: "application/json, application/atom+xml, */*" } });
    const t = await res.text();
    console.log(`\n=== ${res.status} ${res.headers.get("content-type")} ${u}\n${t.slice(0, 3000)}`);
  } catch (e) { console.log(`\n=== ERR ${u} ${e.cause?.code || e.message}`); }
}
