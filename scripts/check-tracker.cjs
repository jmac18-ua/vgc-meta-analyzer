const {spawnSync}=require('node:child_process');
const script=String.raw`
import json,sys
from vgc_ai.sim.tracker import Tracker
rooms=set()
n=0
with open(sys.argv[1],encoding="utf-8") as f:
    for raw in f:
        row=json.loads(raw)
        o=row["observation"]
        assert row["version"]==1 and set(o)=={"side","turn","format","lines","sheets"}
        assert o["lines"][-1]=="|turn|"+str(o["turn"])
        assert not any(l.startswith(("|request|","|win|","|tie","|player|","|chat|","|c|","|raw|","|inputlog|")) for l in o["lines"])
        assert all(m["slot"].startswith(o["side"]) for m in row["labels"])
        tracker=Tracker(o["side"])
        tracker.feed(o["lines"])
        assert tracker.turn==o["turn"]
        rooms.add(row["room"])
        n+=1
assert n
print("Tracker OK",len(rooms),"rooms",n,"observations")
`;
if(!process.argv[2])throw Error('Indica el archivo JSONL');
const result=spawnSync(process.env.VGC_PYTHON||'python',['-B','-c',script,process.argv[2]],
  {stdio:'inherit',windowsHide:true,env:{...process.env,PYTHONOPTIMIZE:'',PYTHONUTF8:'1'}});
if(result.error)throw result.error;
process.exitCode=result.status??1;
