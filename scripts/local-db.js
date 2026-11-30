import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import EmbeddedPostgres from 'embedded-postgres';

const root=path.resolve(import.meta.dirname,'..'),stateDir=path.join(root,'.local');
await fs.mkdir(stateDir,{recursive:true});
let state;
try{state=JSON.parse(await fs.readFile(path.join(stateDir,'database.json'),'utf8'));}
catch(error){if(error.code!=='ENOENT')throw error;state={password:crypto.randomBytes(24).toString('hex'),port:55432};await fs.writeFile(path.join(stateDir,'database.json'),JSON.stringify(state),{mode:0o600,flag:'wx'});}
const pg=new EmbeddedPostgres({databaseDir:path.join(stateDir,'postgres'),user:'vyapaar',password:state.password,port:state.port,persistent:true,authMethod:'scram-sha-256',autoRehydrateSymlinks:true,initdbFlags:['--encoding=UTF8','--locale=C'],postgresFlags:['-h','127.0.0.1'],onLog:()=>{},onError:()=>{}});
try{await fs.access(path.join(stateDir,'postgres','PG_VERSION'));}catch{console.log('Initializing the project-local PostgreSQL database…');await pg.initialise();}
await pg.start();
const client=pg.getPgClient('postgres','127.0.0.1');await client.connect();
try{const exists=await client.query("SELECT 1 FROM pg_database WHERE datname='vyapaar_voice'");if(!exists.rowCount)await client.query('CREATE DATABASE vyapaar_voice');}finally{await client.end();}
const envPath=path.join(root,'.env');
try{await fs.access(envPath);}catch{let env=await fs.readFile(path.join(root,'.env.example'),'utf8');env=env.replace(/^DATABASE_URL=.*$/m,`DATABASE_URL=postgresql://vyapaar:${state.password}@127.0.0.1:${state.port}/vyapaar_voice`).replace(/^PORT=.*$/m,'PORT=3100');await fs.writeFile(envPath,env,{mode:0o600,flag:'wx'});}
console.log(`Project-local PostgreSQL ready on 127.0.0.1:${state.port}. Data persists in .local/postgres. Keep this process running.`);
let stopping=false;
const stop=async()=>{if(stopping)return;stopping=true;await pg.stop();process.exit(0);};
process.on('SIGINT',stop);process.on('SIGTERM',stop);
setInterval(()=>{},60000);
