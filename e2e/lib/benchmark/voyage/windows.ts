import { copyFileSync, cpSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import * as nodeModule from 'node:module';

// No installer, download, or interaction with a running instance of the workbench.
export function buildWindows(dir:string){
  if(process.platform!=='win32')throw Error('Only Windows playtest builds are supported.');
  const runtime=join(import.meta.dirname,'../../../../apps/desktop/node_modules/electron/dist');
  const folder=join(dir,'Tide');
  const app=join(folder,'resources/app');
  mkdirSync(folder);
  for(const file of readdirSync(runtime)){
    if(['resources','debug.log','electron.exe'].includes(file))continue;
    cpSync(join(runtime,file),join(folder,file),{recursive:true});
  }
  copyFileSync(join(runtime,'electron.exe'),join(folder,'Tide.exe'));
  mkdirSync(app,{recursive:true});
  cpSync(join(dir,'game'),join(app,'game'),{recursive:true});
  writeFileSync(join(app,'package.json'),JSON.stringify({name:'TideVoyage',productName:'TideVoyage',version:'1.0.0',main:'main.cjs'}));
  const {stripTypeScriptTypes}=nodeModule as unknown as {stripTypeScriptTypes:(s:string)=>string};
  const code=stripTypeScriptTypes(readFileSync(join(import.meta.dirname,'host.ts'),'utf8'));
  writeFileSync(join(app,'main.cjs'),code);
  console.log('Windows 本机试玩',join(folder,'Tide.exe'));
}
