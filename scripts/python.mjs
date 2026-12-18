import {spawnSync} from "node:child_process";
import path from "node:path";
const root=path.resolve(import.meta.dirname,"..");
const executable=path.join(root,".venv",process.platform==="win32"?"Scripts/python.exe":"bin/python");
const result=spawnSync(executable,process.argv.slice(2),{cwd:root,stdio:"inherit"});
if(result.error){console.error("Python environment unavailable:",result.error.message);process.exit(1);}
process.exit(result.status??1);
