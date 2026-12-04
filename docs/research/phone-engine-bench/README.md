# Phone engine bench

Times Fotufilm's hosted browser build (fotufilm.com/demo) on a device. `server.mjs` serves
`bench.html` and three samples (one JPEG, one D3200 NEF, one DJI DNG, not committed: copy them
into `samples/`) and proxies the engine on the same origin so its workers load. Each step's
numbers are appended to `results.jsonl`.

    node server.mjs 8787
    tailscale serve --bg --https=8443 http://127.0.0.1:8787   # WebGPU needs HTTPS
    tailscale serve --https=8443 off                          # afterwards

`results.jsonl` holds two runs from Firefox 160 on a Pixel 10 (4 December 2026).
