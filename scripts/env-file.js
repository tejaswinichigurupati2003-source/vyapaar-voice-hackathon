import fs from 'node:fs/promises';
import dotenv from 'dotenv';
import path from 'node:path';
export const projectRoot=path.resolve(import.meta.dirname,'..');
export const envPath=path.join(projectRoot,'.env');
export async function readEnvironment() {return dotenv.parse(await fs.readFile(envPath,'utf8'));}
export async function saveEnvironment(updates) {
  let source=await fs.readFile(envPath,'utf8');
  for(const [key,value] of Object.entries(updates)) {
    if(!/^[A-Z][A-Z0-9_]*$/.test(key)||/[\r\n]/.test(String(value)))throw new Error('Invalid configuration value.');
    const line=`${key}=${JSON.stringify(String(value))}`,pattern=new RegExp(`^${key}=.*$`,'m');
    source=pattern.test(source)?source.replace(pattern,()=>line):source+`\n${line}\n`;
  }
  await fs.writeFile(envPath,source,{mode:0o600});
}
