import {existsSync,mkdirSync} from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
const root=path.resolve(import.meta.dirname,'..');
const local=path.join(root,'.tools/go/bin/go');
const options={cwd:path.join(root,'services/backend'),stdio:'inherit',env:{...process.env,GOCACHE:path.join(root,'.tools/go-cache'),GOMODCACHE:path.join(root,'.tools/go-mod')}};
mkdirSync(options.env.GOCACHE,{recursive:true});
const result=spawnSync(existsSync(local)?local:'go',process.argv.slice(2),options);
if(result.error){console.error('Go toolchain unavailable:',result.error.message);process.exit(1);}
process.exit(result.status??1);
