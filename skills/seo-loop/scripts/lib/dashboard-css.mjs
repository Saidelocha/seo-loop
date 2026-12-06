// The page's style: a measurement report. Paper with a faint grid, ink, ONE accent (vermilion) that appears only on what
// waits for the owner or what is wrong. A pillar's state is read from its shape, never from a green: solid = healthy,
// half = thin, vermilion = problems, hatched = not measured. A serif for titles and numbers, a mono for labels. Mobile
// first (one column), three block columns from 900 px. System fonts only, no script, no outside font or image.
export const CSS = `:root{--bg:#f2ede2;--paper:#f8f4ea;--fg:#1a2233;--muted:#515c75;--hair:#cdc6b5;--sig:#c23b22;--ink:#1a2233;--grid:rgba(26,34,51,.06);--serif:'Iowan Old Style','Palatino Linotype',Palatino,Georgia,serif;--mono:ui-monospace,'SF Mono',Menlo,Consolas,monospace}
@media (prefers-color-scheme:dark){:root{--bg:#121826;--paper:#182032;--fg:#ede8dc;--muted:#a3adc2;--hair:#2f3a54;--sig:#ff7a5c;--ink:#ede8dc;--grid:rgba(237,232,220,.05)}}
*{box-sizing:border-box}body{margin:0;font:15px/1.55 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;background:var(--bg) linear-gradient(var(--grid) 1px,transparent 1px) 0 0/24px 24px,linear-gradient(90deg,var(--grid) 1px,transparent 1px) 0 0/24px 24px;color:var(--fg);-webkit-text-size-adjust:100%}
main{max-width:1120px;margin:0 auto;padding:24px 16px 56px}
h1{margin:0;font:700 clamp(40px,8vw,72px)/1 var(--serif);letter-spacing:-.03em;word-break:break-word}
h2{margin:0;font:700 20px/28px var(--serif);letter-spacing:-.005em}h3{margin:0;font:600 15px/22px system-ui,-apple-system,sans-serif}p{margin:0}
.muted,.hint,.meta,.measures,.sub{color:var(--muted)}.sub{margin:12px 0 0;font:13px/20px var(--mono)}.top{margin-bottom:32px;padding-bottom:20px;border-bottom:2px solid var(--ink)}
.over{font:700 12px/16px var(--mono);letter-spacing:.16em;text-transform:uppercase;margin:0 0 12px}
.note{margin:0 0 24px;padding:12px 16px;border:1.5px solid var(--ink);background:var(--paper)}.note.warn{border-left:8px solid var(--sig)}.note.ok{border-left:8px solid var(--ink)}
.blocks{display:grid;gap:16px;margin-bottom:48px;align-items:start}.block{background:var(--paper);border:1.5px solid var(--ink);padding:20px 16px;min-width:0}
.block>header{display:flex;gap:16px;align-items:flex-end;margin-bottom:20px;padding-bottom:16px;border-bottom:1.5px solid var(--ink)}.big{font:700 64px/52px var(--serif);font-variant-numeric:tabular-nums;min-width:40px;letter-spacing:-.03em}
#decide .big.on,#todo .big.on{color:var(--sig)}.hint{font-size:13px}
ul.list{list-style:none;margin:0;padding:0}.act{padding:14px 0 0;border-top:1px dashed var(--muted)}.act:first-child{border-top:0;padding-top:0}.why{overflow-wrap:anywhere}
.meta{display:flex;justify-content:space-between;align-items:center;gap:12px;min-height:44px;font-size:13px}.code{font:12px/16px var(--mono);letter-spacing:.02em;overflow-wrap:anywhere}
details>summary{cursor:pointer;list-style:none;min-height:44px}.sec>summary{display:flex;align-items:center}summary::before{content:'\\25B8';display:inline-block;width:16px;color:var(--muted);transition:transform .15s}details[open]>summary::before{transform:rotate(90deg)}.where{margin:2px 0 0;color:var(--muted)}.meta .code{margin-right:auto}details>summary::-webkit-details-marker{display:none}
summary:focus-visible,button:focus-visible,textarea:focus-visible{outline:3px solid var(--sig);outline-offset:2px}
.tag{display:inline-block;padding:0 8px;border:1.5px solid var(--ink);font:700 12px/20px var(--mono);letter-spacing:.08em;text-transform:uppercase;white-space:nowrap}.tag.doubt{border-color:var(--sig);color:var(--sig)}
.more{margin:0 0 12px;padding:8px 12px;background:var(--bg);font-size:13px;color:var(--muted);overflow-wrap:anywhere}code{font:13px var(--mono);overflow-wrap:anywhere}
.sec{margin:0 0 48px}.sec>h2{margin-bottom:8px;padding-bottom:8px;border-bottom:1.5px solid var(--ink)}.counts{font:13px/20px var(--mono);color:var(--muted);margin-bottom:16px}
.legend{margin:0 0 16px;font-size:13px;color:var(--muted)}.legend summary{display:inline-block;padding:8px 0;min-height:44px;font-family:var(--mono)}.legend dl{margin:0;display:grid;gap:8px}.legend dt{color:var(--fg);font-weight:700;display:flex;align-items:center;gap:8px}.legend dd{margin:0 0 0 24px}
.grid{display:grid;gap:12px}.pil{background:var(--paper);border:1.5px solid var(--ink);padding:16px;min-width:0}
.pil header{display:flex;gap:10px;align-items:center}.st{margin:6px 0 8px 26px;font:700 12px/16px var(--mono);letter-spacing:.1em;text-transform:uppercase}.measures{margin:0 0 8px 26px;font-size:13px}.ew{margin:0 0 0 26px;font-size:13px;color:var(--muted)}.pil details{margin:8px 0 0 26px;font-size:13px;color:var(--muted)}.pil ul{margin:4px 0 0;padding-left:16px}
.pil:has(.dot.problem){border-left:8px solid var(--sig)}
.dot{display:inline-block;flex:none;width:16px;height:16px;border-radius:50%;border:2px solid var(--ink);background:transparent}
.dot.healthy{background:var(--ink)}.dot.problem,.dot.problem.red,.dot.problem.amber{background:var(--sig);border-color:var(--sig)}.dot.thin{background:linear-gradient(90deg,var(--ink) 50%,transparent 50%)}.dot.unmeasured{background:repeating-linear-gradient(45deg,var(--ink) 0 1.5px,transparent 1.5px 4px)}
.scroll{overflow-x:auto;background:var(--paper);border:1.5px solid var(--ink)}table{border-collapse:collapse;width:100%;font-size:13px}th,td{padding:8px;border-bottom:1px solid var(--hair);text-align:center;white-space:nowrap}th{font:700 12px/16px var(--mono);letter-spacing:.08em;text-transform:uppercase}th[scope=row]{text-align:left;font:500 13px/20px system-ui,-apple-system,sans-serif;letter-spacing:0;text-transform:none}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}.up{color:var(--sig)}.down{color:var(--fg)}.bad{color:var(--sig)}ul.plain{padding-left:20px;margin:8px 0}ul.plain li{margin:4px 0}.dec{margin-top:16px;font-size:13px}.dec summary{color:var(--muted);padding:8px 0;min-height:44px;display:flex;align-items:center;font-family:var(--mono)}
.act textarea{width:100%;margin-top:12px;padding:10px 12px;border:1.5px solid var(--ink);border-radius:0;background:var(--bg);color:var(--fg);font:inherit;font-size:14px}.ans{display:flex;flex-wrap:wrap;gap:8px;margin:12px 0 0}.ans button{flex:1 1 140px;min-height:44px;padding:0 14px;border:1.5px solid var(--ink);border-radius:0;background:var(--paper);color:var(--fg);font:700 13px var(--mono);letter-spacing:.08em;text-transform:uppercase}.ans button.on{background:var(--ink);color:var(--bg)}.ans button:disabled{opacity:.5}
@media (prefers-reduced-motion:reduce){summary::before{transition:none}}
@media (min-width:600px){main{padding:40px 24px 72px}.grid{grid-template-columns:repeat(2,1fr)}}
@media (min-width:900px){.blocks{grid-template-columns:repeat(3,1fr);gap:24px}.block{padding:24px}}`;
