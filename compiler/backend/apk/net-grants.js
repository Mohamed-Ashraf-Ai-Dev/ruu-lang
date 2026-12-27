// THE HOSTS A BUILD MAY REACH COME FROM TWO PLACES, AND ONE OF THEM WAS BEING DROPPED.
//
// --net-allow=host[,host] on the command line was the only source bin/ruu.js ever read, so a project
// file's "netAllow" reached parseManifest (once parseManifest returned it) and then went nowhere: the
// same shape of defect as netLan one layer up, and the reason the two are fixed together.
//
// One function so the merge is a thing that can be tested rather than an expression inside a CLI
// script, and so the two callers cannot disagree about case or duplicates.
export function mergeNetAllow(cli = [], manifest = []) {
  const out = [];
  for (const h of [...(cli ?? []), ...(manifest ?? [])]) {
    const t = String(h).trim().toLowerCase();
    if (t && !out.includes(t)) out.push(t);
  }
  return out;
}
