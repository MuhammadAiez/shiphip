const UA = "shiphip-probe/1.4 (+https://github.com/MuhammadAiez/shiphip)";
const wait = () => new Promise((r) => setTimeout(r, 2500));
for (const u of [
  "https://librivox.org/api/feed/audiobooks/?title=prejudice&format=json&limit=3",
  "https://librivox.org/api/feed/audiobooks/?title=pride%20and%20prejudice&format=json&limit=3",
  "https://librivox.org/api/feed/audiobooks/?author=austen&format=json&limit=3",
  "https://open.umn.edu/opentextbooks/textbooks.json?q=biology",
  "https://www.googleapis.com/books/v1/volumes?q=pride&key=AIzaSyBADBADBADBADBADBADBADBADBADBADBA",
  "https://standardebooks.org/feeds/atom/all?query=austen&per-page=3",
]) {
  await wait();
  const res = await fetch(u, { headers: { "User-Agent": UA, Accept: "application/json" } });
  const t = await res.text();
  let out = t.slice(0, 700);
  try { const j = JSON.parse(t); if (j.books) out = j.books.map((b) => `${b.id} ${b.title} | ${b.url_librivox}`).join("\n"); if (j.data) out = Object.keys(j.data[0]).join(",") + "\n" + JSON.stringify({ url: j.data[0].url, slug: j.data[0].slug, id: j.data[0].id }); } catch {}
  console.log(`\n=== ${res.status} ${u.replace(/key=[^&]+/, "key=X")}\n${out}`);
}
