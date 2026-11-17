import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
const source = 'packages/edl/schema/edl.schema.json';
const schema = JSON.parse(await fs.readFile(source,'utf8'));
const definitions = {...schema.$defs, Document:schema};
const name = key => key === 'Document' ? 'Edl' : 'Edl'+key;
function type(s,lang) {
  if (s.$ref) return name(s.$ref.split('/').at(-1));
  if (lang==='ts' && 'const' in s) return JSON.stringify(s.const);
  if (lang==='py' && 'const' in s) return `Literal[${JSON.stringify(s.const)}]`;
  if (s.enum && lang!=='go') return lang==='ts' ? s.enum.map(x=>JSON.stringify(x)).join(' | ') : `Literal[${s.enum.map(x=>JSON.stringify(x)).join(', ')}]`;
  if (s.type==='array') return lang==='ts' ? `Array<${type(s.items,lang)}>` : lang==='go' ? `[]${type(s.items,lang)}` : `List[${type(s.items,lang)}]`;
  return ({ts:{integer:'number',number:'number',string:'string',boolean:'boolean'},go:{integer:'int64',number:'float64',string:'string',boolean:'bool'},py:{integer:'int',number:'float',string:'str',boolean:'bool'}})[lang][s.type];
}
const ts=['// Generated from edl.schema.json. Do not edit by hand.'];
const go=['// Code generated from edl.schema.json; DO NOT EDIT.','package edl'];
const py=['# Generated from edl.schema.json. Do not edit by hand.','from typing import List, Literal','from typing_extensions import TypedDict, NotRequired'];
for (const [key,def] of Object.entries(definitions)) {
  const props=def.properties, required=new Set(def.required);
  ts.push(`export interface ${name(key)} {`,...Object.entries(props).map(([k,s])=>`  ${k}${required.has(k)?'':'?'}: ${type(s,'ts')};`),'}');
  go.push(`type ${name(key)} struct {`,...Object.entries(props).map(([k,s])=>` ${k[0].toUpperCase()+k.slice(1)} ${required.has(k)?'':'*'}${type(s,'go')} \`json:"${k}${required.has(k)?'':',omitempty'}"\``),'}');
  py.push(`class ${name(key)}(TypedDict):`,...Object.entries(props).map(([k,s])=>`    ${k}: ${required.has(k)?type(s,'py'):`NotRequired[${type(s,'py')}]`}`));
}
await fs.writeFile('packages/edl/src/types.ts',ts.join('\n')+'\n');
await fs.writeFile('packages/edl/src/schema.ts','// Generated from edl.schema.json.\nexport const schema = '+JSON.stringify(schema,null,2)+' as const;\n');
await fs.writeFile('services/backend/internal/edl/types_generated.go',go.join('\n')+'\n');
await fs.writeFile('services/backend/internal/edl/schema.json',JSON.stringify(schema,null,2)+'\n');
await fs.writeFile('services/ai-service/app/edl_types.py',py.join('\n')+'\n');

const formatted=spawnSync(existsSync('.tools/go/bin/gofmt')?'.tools/go/bin/gofmt':'gofmt',['-w','services/backend/internal/edl/types_generated.go'],{stdio:'inherit'});
if(formatted.error||formatted.status!==0)throw new Error('gofmt is required for protocol generation');
