// Isolate local practice records even when an individual test does not set VGC_REVIEWS.
const fs=require('node:fs');
const {join}=require('node:path');
const dir=fs.mkdtempSync(join(require('node:os').tmpdir(),'vgc-node-tests-'));
process.env.VGC_REVIEWS=join(dir,'reviews.json');
process.env.VGC_TEACHING=join(dir,'teaching.sqlite');
process.env.VGC_OWN_TEAMS=join(dir,'teams.json');
process.on('exit',()=>fs.rmSync(dir,{recursive:true,force:true}));
