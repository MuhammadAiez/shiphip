const UA = "shiphip-probe/1.4 (+https://github.com/MuhammadAiez/shiphip)";
const wait = () => new Promise((r) => setTimeout(r, 2000));
async function get(u, accept = "application/json") {
  await wait();
  try {
    const res = await fetch(u, { headers: { "User-Agent": UA, Accept: accept } });
    const t = await res.text();
    return { status: res.status, ct: res.headers.get("content-type"), t };
  } catch (e) { return { status: "ERR " + (e.cause?.code || e.message), t: "" }; }
}
function show(label, r, f) {
  console.log(`\n=== ${r.status} ${r.ct} ${label}`);
  try { console.log(f ? f(r.t) : r.t.slice(0, 1500)); } catch (e) { console.log("parse fail", r.t.slice(0, 600)); }
}
const cut = (o) => JSON.stringify(o, (k, v) => (typeof v === "string" && v.length > 160 ? v.slice(0, 160) + "…" : v), 1).slice(0, 3500);

let r = await get("https://standardebooks.org/feeds/atom/new-releases", "application/atom+xml");
show("SE atom new-releases", r, (t) => `entries=${(t.match(/<entry>/g) || []).length}\n` + t.slice(0, 600) + "\n...\n" + (t.split("<entry>")[1] || "").slice(0, 2500));
r = await get("https://standardebooks.org/feeds/rss/new-releases", "application/rss+xml");
show("SE rss new-releases", r, (t) => `items=${(t.match(/<item>/g) || []).length}`);

for (const q of ["search=biology", "q=biology", "term=biology&page=2"]) {
  r = await get("https://open.umn.edu/opentextbooks/textbooks.json?" + q);
  show("OTL " + q, r, (t) => { const j = JSON.parse(t); return `keys=${Object.keys(j)} n=${j.data?.length} titles=${j.data?.slice(0, 5).map((d) => d.title).join(" | ")}\nmeta=${cut(j.meta || j.links || {})}\nfirst=${cut(j.data?.[0])}`; });
}
r = await get("https://openstax.org/apps/cms/api/v2/pages/?type=books.Book&fields=*&limit=2");
show("OpenStax fields=*", r, (t) => { const j = JSON.parse(t); const it = j.items[0]; return `total=${j.meta.total_count} keys=${Object.keys(it).join(",")}\n` + cut(Object.fromEntries(Object.entries(it).filter(([k]) => /licen|title|slug|webview|pdf|state|subject|author|meta|isbn|publish/.test(k)))); });
r = await get("https://openstax.org/apps/cms/api/v2/pages/?type=books.Book&fields=title,license_name,license_url,webview_rex_link,book_state,book_subjects&limit=200");
show("OpenStax all", r, (t) => { const j = JSON.parse(t); return `n=${j.items.length} total=${j.meta.total_count} bytes=${t.length}\n` + cut(j.items.slice(0, 2)); });

r = await get("https://librivox.org/api/feed/audiobooks/?title=%5Epride%20and&format=json&limit=2&extended=1&coverart=1");
show("LibriVox", r, (t) => { const j = JSON.parse(t); const b = j.books[0]; return `n=${j.books.length} keys=${Object.keys(b)}\n` + cut({ ...b, sections: (b.sections || []).slice(0, 1) }); });
r = await get("https://librivox.org/api/feed/audiobooks/?title=%5Ezzzqqq&format=json");
show("LibriVox none", r);

r = await get("https://directory.doabooks.org/oai/request?verb=Identify", "text/xml");
show("DOAB OAI identify", r);
r = await get("https://library.oapen.org/rest/search?query=climate&expand=metadata&limit=1");
show("OAPEN rest search", r);
r = await get("https://directory.doabooks.org/discover?query=climate", "text/html");
show("DOAB discover html", r, (t) => t.slice(0, 400));

r = await get("https://api.europeana.eu/record/v2/search.json?wskey=api2demo&query=pride%20and%20prejudice&rows=2&profile=standard&qf=TYPE:TEXT");
show("Europeana demo", r, (t) => { const j = JSON.parse(t); return `keys=${Object.keys(j)} total=${j.totalResults}\n` + cut(j.items?.slice(0, 1)); });
console.log("\nheaders:", [...(await fetch("https://api.europeana.eu/record/v2/search.json?wskey=api2demo&query=x&rows=0", { headers: { "User-Agent": UA } })).headers].filter(([k]) => /rate|limit|retry/i.test(k)));
