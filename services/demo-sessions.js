import crypto from 'node:crypto';
const hash=value=>crypto.createHash('sha256').update(value).digest('hex');
const encode=state=>({...state,drafts:[...state.drafts],idempotency:[...state.idempotency]});
const decode=state=>({...state,drafts:new Map(state.drafts||[]),idempotency:new Map(state.idempotency||[])});

export function demoSessions({database,fresh,basePath='',publicOrigin=''}) {
  const sessions=new Map();
  return async(req,res,next)=>{
    if(req.method==='POST') {
      if(!req.is('application/json')&&!(req.path==='/transcribe'&&req.is('multipart/form-data')))return res.status(415).json({error:'Unsupported request format.'});
      if(req.headers.origin&&![`${req.protocol}://${req.headers.host}`,publicOrigin].filter(Boolean).includes(req.headers.origin))return res.status(403).json({error:'Cross-origin changes are blocked.'});
    }
    let token=req.cookies.vv_demo;
    if(!/^[a-f0-9-]{36}$/i.test(token||''))token=crypto.randomUUID();
    req.demoToken=token;
    res.cookie('vv_demo',token,{httpOnly:true,sameSite:'strict',secure:process.env.NODE_ENV==='production',maxAge:86400000,path:basePath||'/'});
    if(!database) {
      if(!sessions.has(token)) {
        if(sessions.size>=500)sessions.delete(sessions.keys().next().value);
        sessions.set(token,fresh());
      }
      req.demo=sessions.get(token);req.resetDemo=()=>{req.demo=fresh();sessions.set(token,req.demo);};
      req.closeDemo=()=>sessions.delete(token);return next();
    }
    const json=res.json.bind(res),end=res.end.bind(res);
    let respond;
    try {
      const result=await database.transaction(async c=>{
        const key=hash(token);
        await c.query('INSERT INTO demo_sessions(token_hash,state) VALUES($1,$2) ON CONFLICT DO NOTHING',[key,JSON.stringify(encode(fresh()))]);
        const stored=(await c.query('SELECT state,expires_at FROM demo_sessions WHERE token_hash=$1 FOR UPDATE',[key])).rows[0];
        req.demo=new Date(stored.expires_at)<new Date()?fresh():decode(stored.state);
        req.demoClient=c;
        req.resetDemo=()=>{req.demo=fresh();};
        let closed=false;req.closeDemo=()=>{closed=true;};
        const payload=await new Promise((resolve,reject)=>{
          respond=resolve;
          res.json=body=>{resolve({body,status:res.statusCode});return res;};
          res.end=()=>{resolve({status:res.statusCode,empty:true});return res;};
          req.once('aborted',()=>reject(new Error('Demo request aborted.')));
          next();
        });
        if(closed)await c.query('DELETE FROM demo_sessions WHERE token_hash=$1',[key]);
        else {
          const state=JSON.stringify(encode(req.demo));
          if(Buffer.byteLength(state)>100000)throw new Error('Demo workspace is full. Reset sample data.');
          await c.query("UPDATE demo_sessions SET state=$1,expires_at=now()+interval '1 day' WHERE token_hash=$2",[state,key]);
        }
        return payload;
      });
      res.json=json;res.end=end;res.status(result.status);
      if(result.empty)end();else json(result.body);
    }catch(error){res.json=json;res.end=end;res.status(503).json({error:'The demo workspace could not be saved. Please retry or reset sample data.'});}
  };
}

export async function reserveDemoVoice(req,{dailyLimit=50,sessionLimit=5}={}) {
  if(req.demoClient) {
    const c=req.demoClient,day=new Date().toISOString().slice(0,10);
    await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`demo-voice:${day}`]);
    for(const [bucket,limit] of [['global',dailyLimit],[hash(req.demoToken),sessionLimit]]) {
      const result=await c.query(`INSERT INTO demo_voice_usage(bucket,day,uses) VALUES($1,$2,1) ON CONFLICT(bucket,day) DO UPDATE SET uses=demo_voice_usage.uses+1 WHERE demo_voice_usage.uses<$3 RETURNING uses`,[bucket,day,limit]);
      if(!result.rowCount)return false;
    }
    return true;
  }
  req.demo.voiceUses=(req.demo.voiceUses||0)+1;
  return req.demo.voiceUses<=sessionLimit;
}
