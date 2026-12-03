// Build tooling only; the shipped business service is the Go executable.
import {mkdirSync} from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
const root=path.resolve(import.meta.dirname,"..");
const output=path.join(root,".tools/backend");
mkdirSync(output,{recursive:true});
const name="auto-studio-backend"+(process.platform==="win32"?".exe":"");
const result=spawnSync(process.execPath,[path.join(root,"scripts/go.mjs"),"build","-trimpath","-o",path.join(output,name),"./cmd/server"],{cwd:root,stdio:"inherit"});
process.exit(result.status??1);
