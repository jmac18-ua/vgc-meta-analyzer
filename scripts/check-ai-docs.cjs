// Compare committed versions in CI. The working tree is never modified.
const {execFileSync} = require('node:child_process');
const guide = 'docs/ia-vgc.md';
const paths = [
  /^vgc_ai\/.*\.(py|json)$/,
  /^sim\/(?:[^/]+\.(?:js|cjs)|package(?:-lock)?\.json)$/,
  /^src\/(?:assistant|observations|public-log|ai\/.+)\.ts$/,
  /^scripts\/(?:dataset|replays|check-tracker|smogon-sync|teach-export)\.cjs$/,
  /^vgc-frontend\/src\/(?:Assistant|assistant\/.+)\.tsx?$/,
  /^models\/.*(?:manifest\.json|format\.txt)$/,
];

function check(files, before, after) {
  if (!files.some(f=>paths.some(pattern=>pattern.test(f)))) return;
  const marker = '\n## Registro de cambios\n';
  const record = doc=>doc.replace(/\r\n/g,'\n').split(marker)[1]?.trim() || '';
  const current = record(after);
  if (!files.includes(guide) || !current || current===record(before)) {
    throw Error('Se modificó la IA. Actualiza docs/ia-vgc.md y añade una entrada en «Registro de cambios». Consulta AGENTS.md.');
  }
}

function compare(base, head) {
  const git = (...args)=>execFileSync('git',args,{encoding:'utf8'}).trimEnd();
  if (![base,head].every(ref=>/^[a-f0-9]{40,64}$/i.test(ref))) throw Error('Indica dos SHA completos de Git.');
  // A new branch has no previous tip. Its commits are checked in the pull request.
  if (/^0+$/.test(base)) {
    git('cat-file','-e',head+':'+guide);
    return;
  }
  const files = git('diff','--name-only','--no-renames','-z',base,head).split('\0');
  const read = ref=>git('ls-tree','--name-only',ref,'--',guide) ? git('show',ref+':'+guide) : '';
  check(files,read(base),read(head));
}

if (require.main===module) compare(process.argv[2],process.argv[3]);
module.exports={check};
