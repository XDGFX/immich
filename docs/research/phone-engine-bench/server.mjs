// Serves the bench page and samples, proxies the hosted engine (fotufilm.com/demo) on the same
// origin so its workers load, and appends posted results to results.jsonl.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";

const here = path.dirname(new URL(import.meta.url).pathname);
const port = Number(process.argv[2] || 8787);

const local = {
  "/demo/bench.html": ["bench.html", "text/html; charset=utf-8"],
  "/demo/samples/P1199267.JPG": ["samples/P1199267.JPG", "image/jpeg"],
  "/demo/samples/DSC_0766.NEF": ["samples/DSC_0766.NEF", "application/octet-stream"],
  "/demo/samples/DJI_0514.DNG": ["samples/DJI_0514.DNG", "application/octet-stream"],
};

http
  .createServer(async (req, res) => {
    const url = new URL(req.url, "http://x");
    try {
      if (req.method === "POST" && url.pathname === "/demo/results") {
        let body = "";
        for await (const chunk of req) body += chunk;
        fs.appendFileSync(path.join(here, "results.jsonl"), body.trim() + "\n");
        res.writeHead(204).end();
        return;
      }
      if (url.pathname === "/" || url.pathname === "/demo" || url.pathname === "/demo/") {
        res.writeHead(302, { location: "/demo/bench.html" }).end();
        return;
      }
      const mine = local[url.pathname];
      if (mine) {
        const file = path.join(here, mine[0]);
        res.writeHead(200, {
          "content-type": mine[1],
          "content-length": fs.statSync(file).size,
          "cache-control": "no-store",
        });
        fs.createReadStream(file).pipe(res);
        return;
      }
      const upstream = await fetch("https://fotufilm.com" + url.pathname + url.search);
      const headers = {};
      for (const name of ["content-type", "cache-control", "etag", "last-modified"]) {
        const value = upstream.headers.get(name);
        if (value) headers[name] = value;
      }
      const bytes = Buffer.from(await upstream.arrayBuffer());
      headers["content-length"] = bytes.length;
      res.writeHead(upstream.status, headers).end(bytes);
    } catch (error) {
      res.writeHead(502, { "content-type": "text/plain" }).end(String(error));
    }
  })
  .listen(port, "127.0.0.1", () => console.log(`bench on http://127.0.0.1:${port}/demo/bench.html`));
