// Test bot: plays whole campaigns of Primordia in a headless browser and reports how far lineages get.
//
//   node tools/sim.js                      20 campaigns of 10 lineages each, a new player's tree
//   C=5 R=8 node tools/sim.js              5 campaigns of 8 lineages
//   MAXED=1 node tools/sim.js              every Evolution Tree upgrade bought from the start
//   H=4 node tools/sim.js                  base difficulty (the game's G.HARSH) set to 4
//   HOOK=path/to/hook.js node tools/sim.js run this script in the page first (to wrap G.tick and record things
//                                          in window.__REPORT, which is printed at the end)
//
// It needs Playwright (preinstalled at /opt/node22 in Claude's cloud containers). Saving is switched off.
const path = require('path');
const fs = require('fs');
let chromium;
try { ({ chromium } = require('playwright')); } catch (e) { ({ chromium } = require('/opt/node22/lib/node_modules/playwright')); }

const opts = {
  C: Number(process.env.C || 20), R: Number(process.env.R || 10), H: process.env.H != null ? Number(process.env.H) : null,
  maxed: process.env.MAXED === '1', hook: process.env.HOOK ? fs.readFileSync(process.env.HOOK, 'utf8') : '',
};
const page = path.resolve(__dirname, '..', 'index.html');

(async () => {
  const browser = await chromium.launch();
  const tab = await browser.newPage();
  const errors = [];
  tab.on('pageerror', (e) => errors.push(String(e)));
  await tab.addInitScript(() => { Storage.prototype.setItem = function () {}; });
  await tab.goto(`file://${page}`);
  await tab.waitForTimeout(300);
  const out = await tab.evaluate((o) => {
    if (o.hook) (0, eval)(o.hook);
    if (o.H != null) G.HARSH = o.H;
    const STEPS = ['multi', 'creature', 'giants', 'mind', 'tribe', 'society', 'renaissance', 'colonial', 'won'];
    const reach = (run) => {
      const r = { multi: run.multicellular || run.stage !== 'cell', creature: run.stage !== 'cell', giants: run.era >= 2 || G.people(run), mind: !!run.mind || G.people(run),
        tribe: ['tribe', 'society', 'renaissance', 'colonial'].includes(run.stage), society: ['society', 'renaissance', 'colonial'].includes(run.stage),
        renaissance: ['renaissance', 'colonial'].includes(run.stage), colonial: run.stage === 'colonial', won: !!(run.result && run.result.victory) };
      return STEPS.map((k) => (r[k] ? 1 : 0));
    };
    const table = Array.from({ length: o.R }, () => STEPS.map(() => 0));
    const turns = Array.from({ length: o.R }, () => 0);
    const learnTrees = (run) => {
      const have = run.special || 0;
      const tryList = (list, avail, cost, learn, gateId) => {
        const ok = list.filter((x) => avail(run, x).ok && cost(run, x.id) <= have);
        const gate = ok.find((x) => x.id === gateId);
        const pickX = gate || ok.sort((a, b) => cost(run, a.id) - cost(run, b.id))[0];
        if (pickX) { learn(pickX.id); return true; }
        return false;
      };
      if (run.stage === 'tribe') return tryList(G.DISCOVERIES, G.loreAvailable, G.discoveryCost, G.learnLore, 'founding_gate');
      if (run.stage === 'society') return tryList(G.TRADITIONS, G.lawAvailable, G.lawCost, G.learnLaw, 'union_gate');
      if (run.stage === 'renaissance') return tryList(G.REASON, G.reasonAvailable, G.reasonCost, G.learnReason, 'sail_gate');
      if (run.stage === 'colonial') return tryList(G.CROWN, G.crownAvailable, G.crownCost, G.learnCrown, 'crown_gate');
      return false;
    };
    const play = () => {
      let guard = 0;
      while (G.run.phase !== 'end' && guard++ < 6000) {
        const run = G.run; const d = G.diet(run);
        if (G.gimmick(run) !== 'drifter' || G.drifterFree(run)) G.setInstinct(G.gimmick(run) === 'predator' ? 'hunt' : d === 'carn' ? 'hunt' : 'forage');
        if (run.phase === 'event') {
          const ev = G.EVENT[run.event.id];
          const ok = ev.options.map((x, i) => [x, i]).filter(([x]) => G.optionState(run, x).ok);
          if (!ok.length) { run.phase = 'map'; continue; }
          ok.sort((a, b) => (G.optionState(run, b[0]).chance ?? 100) - (G.optionState(run, a[0]).chance ?? 100));
          G.chooseOption(ok[Math.random() < 0.8 ? 0 : Math.floor(Math.random() * ok.length)][1]);
        } else if (run.phase === 'scene') G.continueScene();
        else if (run.phase === 'draft') {
          const pid = run.draft.options[0]; const p = G.PART[pid];
          if (!p) G.pickDraft(pid, 'learn');
          else { const socks = G.socketsFor(run, p); const free = socks.find((k) => !run.parts[k]); const key = free || socks[0]; const s = run.parts[key]; G.pickDraft(pid, !s ? 'grow' : s.merged ? 'swapBase' : 'merge', key); }
          if (G.run.phase === 'draft') G.skipDraft();
        } else if (run.phase === 'mutated') G.continueMutation();
        else if (run.phase === 'mind') { const av = G.INNOVATIONS.filter((x) => G.innovationAvailable(run, x).ok).sort((a, b) => b.tier - a.tier); if (av[0]) G.setFascination(av[0].id); else run.phase = 'map'; }
        else if (run.phase === 'evolved') G.continueEvolved();
        else if (run.phase === 'map') { if (!learnTrees(run)) G.tick(); }
        else run.phase = 'map';
      }
      if (G.run.phase !== 'end') G.endRunEarly();
    };
    const spend = () => {
      let bought = true;
      while (bought) {
        bought = false;
        const opts2 = G.BOONS.filter((b) => G.boonOpen(b) && G.boonCost(b) != null && G.boonCost(b) <= G.meta.genes).sort((a, b) => G.boonCost(a) - G.boonCost(b));
        if (opts2[0] && G.buy('boon', opts2[0].id)) bought = true;
      }
    };
    for (let c = 0; c < o.C; c++) {
      G.resetAll(); G.meta.guide.on = false; G.meta.tipsOff = true;
      if (o.maxed) G.BOONS.forEach((b) => { G.meta.boons[b.id] = b.costs.length; });
      for (let r = 0; r < o.R; r++) {
        const arch = G.meta.unlocked.archetypes[r % G.meta.unlocked.archetypes.length];
        G.newRun(arch, 'tidal', 0);
        play();
        reach(G.run).forEach((v, i) => { table[r][i] += v; });
        turns[r] += G.run.turn;
        if (!o.maxed) spend();
      }
    }
    const pct = (n) => `${String(Math.round((n / o.C) * 100)).padStart(3)}%`;
    return { lines: table.map((row, r) => `run ${String(r + 1).padStart(2)}: ${STEPS.map((k, i) => `${k} ${pct(row[i])}`).join('  ')}  turns ${Math.round(turns[r] / o.C)}`), report: window.__REPORT || null };
  }, opts);
  out.lines.forEach((l) => console.log(l));
  if (out.report) console.log('REPORT', JSON.stringify(out.report));
  console.log('errors', JSON.stringify(errors.slice(0, 5)));
  await browser.close();
})();
