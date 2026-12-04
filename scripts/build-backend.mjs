// Build tooling only; the shipped business service is the Go executable.
import {mkdirSync, statSync} from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
const root=path.resolve(import.meta.dirname,"..");
const output=path.join(root,".tools/backend");
mkdirSync(output,{recursive:true});
const name="auto-studio-backend"+(process.platform==="win32"?".exe":"");
const result=spawnSync(process.execPath,[path.join(root,"scripts/go.mjs"),"build","-trimpath","-o",path.join(output,name),"./cmd/server"],{cwd:root,stdio:"inherit"});
if (result.status !== 0) process.exit(result.status ?? 1);
if (process.platform === "darwin") {
  const input = path.join(root, "scripts/vision-text.swift");
  const helper = path.join(output, "clipforge-vision");
  if ((statSync(helper, { throwIfNoEntry: false })?.mtimeMs ?? 0) < statSync(input).mtimeMs) {
    const cache = path.join(root, ".tools/swift-cache");
    mkdirSync(cache, { recursive: true });
    const vision = spawnSync("xcrun", ["swiftc", "-module-cache-path", cache, "-O", "-o", helper, input],
      { cwd: root, stdio: "inherit" });
    if (vision.error) console.error(vision.error.message);
    if (vision.status !== 0) process.exit(vision.status ?? 1);
  }
}
