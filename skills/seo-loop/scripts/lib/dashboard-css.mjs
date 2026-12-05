// The page's style: one small stylesheet, mobile first (one column), three block columns from 900 px. System fonts, one
// voice, an 8 px rhythm. The accent colour appears only on what waits for the owner (the numbers of the two blocks that
// need them). No script, no outside font or image.
export const CSS = `:root{--bg:#f5f5f7;--fg:#1d1d1f;--muted:#6e6e73;--card:#fff;--line:#e3e3e8;--red:#c62828;--amber:#9a5a00;--green:#2e7d32;--grey:#86868b;--accent:#0066cc;--shadow:0 1px 2px rgba(0,0,0,.05)}
@media (prefers-color-scheme:dark){:root{--bg:#000;--fg:#f5f5f7;--muted:#a1a1a6;--card:#1c1c1e;--line:#333336;--red:#ff6961;--amber:#ffb340;--green:#5fd068;--grey:#8e8e93;--accent:#4da3ff;--shadow:none}}
*{box-sizing:border-box}body{margin:0;font:15px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;background:var(--bg);color:var(--fg);-webkit-text-size-adjust:100%}
main{max-width:1120px;margin:0 auto;padding:24px 16px 56px}h1{margin:0;font-size:28px;line-height:32px;font-weight:600;letter-spacing:-.01em;word-break:break-word}
h2{margin:0;font-size:17px;line-height:24px;font-weight:600}h3{margin:0;font-size:15px;font-weight:600}p{margin:0}
.muted,.hint,.meta,.measures,.sub{color:var(--muted)}.sub{margin:8px 0 0;font-size:13px}.top{margin-bottom:24px}.over{font-size:13px;color:var(--muted);margin:0 0 4px}
.note{margin:0 0 16px;padding:12px 16px;border-radius:12px;border:1px solid var(--line);background:var(--card);box-shadow:var(--shadow)}.note.warn{border-left:3px solid var(--amber)}.note.ok{border-left:3px solid var(--green)}
.blocks{display:grid;gap:16px;margin-bottom:40px;align-items:start}.block{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:20px 16px;box-shadow:var(--shadow);min-width:0}
.block>header{display:flex;gap:16px;align-items:center;margin-bottom:16px}.big{font-size:40px;line-height:40px;font-weight:600;font-variant-numeric:tabular-nums;min-width:36px}
#decide .big.on,#todo .big.on{color:var(--accent)}.hint{font-size:13px}
ul.list{list-style:none;margin:0;padding:0}.act{padding:12px 0 0;border-top:1px solid var(--line)}.act:first-child{border-top:0;padding-top:0}.why{overflow-wrap:anywhere}
.meta{display:flex;justify-content:space-between;align-items:center;gap:12px;min-height:44px;font-size:13px}.code{font:12px/16px ui-monospace,Menlo,monospace;overflow-wrap:anywhere}
details>summary{cursor:pointer;list-style:none;min-height:44px}.sec>summary{display:flex;align-items:center}summary::before{content:'\\203A';display:inline-block;width:16px;color:var(--muted);transition:transform .15s}details[open]>summary::before{transform:rotate(90deg)}.where{margin:2px 0 0;color:var(--muted)}.meta .code{margin-right:auto}details>summary::-webkit-details-marker{display:none}
.tag{display:inline-block;padding:0 8px;border-radius:10px;border:1px solid var(--line);font-size:12px;line-height:20px;white-space:nowrap}.tag.doubt{border-color:var(--amber);color:var(--amber)}
.more{margin:0 0 12px;padding:8px 12px;border-radius:10px;background:var(--bg);font-size:13px;color:var(--muted);overflow-wrap:anywhere}code{font-size:13px;overflow-wrap:anywhere}
.sec{margin:0 0 40px}.sec>h2{margin-bottom:8px}.counts{font-size:13px;color:var(--muted);margin-bottom:16px}
.legend{margin:0 0 16px;font-size:13px;color:var(--muted)}.legend summary{display:inline-block;padding:8px 0;min-height:44px}.legend dl{margin:0;display:grid;gap:8px}.legend dt{color:var(--fg);font-weight:600;display:flex;align-items:center;gap:8px}.legend dd{margin:0 0 0 20px}
.grid{display:grid;gap:12px}.pil{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:16px;box-shadow:var(--shadow);min-width:0}
.pil header{display:flex;gap:8px;align-items:center}.st{margin:4px 0 8px 20px;font-size:13px;font-weight:600}.measures{margin:0 0 8px 20px;font-size:13px}.ew{margin:0 0 0 20px;font-size:13px;color:var(--muted)}.pil details{margin:8px 0 0 20px;font-size:13px;color:var(--muted)}.pil ul{margin:4px 0 0;padding-left:16px}
.dot{display:inline-block;flex:none;width:12px;height:12px;border-radius:50%;border:2px solid var(--grey);background:transparent}
.dot.healthy{background:var(--green);border-color:var(--green)}.dot.problem.red{background:var(--red);border-color:var(--red)}.dot.problem.amber{background:var(--amber);border-color:var(--amber)}.dot.thin{border-color:var(--amber)}.dot.unmeasured{border-style:dashed}
.scroll{overflow-x:auto;background:var(--card);border:1px solid var(--line);border-radius:12px}table{border-collapse:collapse;width:100%;font-size:13px}th,td{padding:8px;border-bottom:1px solid var(--line);text-align:center;white-space:nowrap}th[scope=row]{text-align:left;font-weight:500}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}.up{color:var(--red)}.down{color:var(--green)}.bad{color:var(--red)}ul.plain{padding-left:20px;margin:8px 0}ul.plain li{margin:4px 0}.dec{margin-top:16px;font-size:13px}.dec summary{color:var(--muted);padding:8px 0;min-height:44px;display:flex;align-items:center}
.act textarea{width:100%;box-sizing:border-box;margin-top:12px;padding:10px 12px;border:1px solid var(--line);border-radius:10px;background:var(--bg);color:var(--fg);font:inherit;font-size:14px}.ans{display:flex;flex-wrap:wrap;gap:8px;margin:12px 0 0}.ans button{flex:1 1 140px;min-height:44px;padding:0 14px;border:1px solid var(--line);border-radius:10px;background:var(--card);color:var(--fg);font:inherit;font-size:14px}.ans button.on{border-color:var(--fg);font-weight:600}.ans button:disabled{opacity:.5}
@media (prefers-reduced-motion:reduce){summary::before{transition:none}}
@media (min-width:600px){main{padding:40px 24px 72px}h1{font-size:32px;line-height:40px}.grid{grid-template-columns:repeat(2,1fr)}}
@media (min-width:900px){.blocks{grid-template-columns:repeat(3,1fr);gap:24px}.block{padding:24px}}`;
