const UA = "shiphip-probe/1.3 (+https://github.com/MuhammadAiez/shiphip)";
const W = "https://en.wikisource.org/w/api.php?format=json&formatversion=2&maxlag=5&";
const urls = [
  W + "action=query&list=allpages&apprefix=" + encodeURIComponent("Pride and Prejudice (1817)/") + "&apnamespace=0&aplimit=10",
  W + "action=query&prop=extracts|info&explaintext=1&exsectionformat=plain&inprop=url&redirects=1&titles=" + encodeURIComponent("Pride and Prejudice (1817)/Chapter 1"),
  W + "action=query&prop=extracts|info&explaintext=1&exsectionformat=plain&inprop=url&redirects=1&titles=" + encodeURIComponent("Pride and Prejudice (1817)/Volume 1/Chapter 1"),
  W + "action=query&prop=extracts&explaintext=1&redirects=1&titles=" + encodeURIComponent("The Time Machine (Heinemann text)/Chapter 1"),
];
for (const u of urls) {
  await new Promise((r) => setTimeout(r, 2000));
  const res = await fetch(u, { headers: { "User-Agent": UA } });
  const t = await res.text();
  console.log(`\n=== ${res.status} ${decodeURIComponent(u)}\n${t.slice(0, 2500)}`);
}
