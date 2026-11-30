import crypto from 'node:crypto';
import { createBusinessService, failure, audit } from '../../services/business.js';
import { hash } from './security.js';

const allowed=user=>['owner','manager'].includes(user?.role);
const userShape=row=>({id:row.user_id,merchantId:row.merchant_id,role:row.role,language:row.language});
export function createWhatsAppStore({query,transaction,extractIntent}) {
  const lookup=async (phone,q=query)=>{
    const result=await q(`SELECT l.*,u.merchant_id,u.role,m.language FROM whatsapp_links l JOIN users u ON u.id=l.user_id JOIN merchants m ON m.id=u.merchant_id WHERE l.phone=$1`,[phone]);
    return result.rows[0]||null;
  };
  return {
    lookup,
    async createMedia(audio,baseUrl) {
      const token=crypto.randomBytes(32).toString('hex');
      await query('DELETE FROM whatsapp_media WHERE expires_at<now()');
      const result=await query('INSERT INTO whatsapp_media(token_hash,audio) VALUES($1,$2) RETURNING id',[hash(token),audio]);
      return `${baseUrl}/media/whatsapp/${result.rows[0].id}/${token}/reply.ogg`;
    },
    async readMedia(id,token) {
      const result=await query('SELECT audio FROM whatsapp_media WHERE id=$1 AND token_hash=$2 AND expires_at>now()',[id,hash(token)]);
      return result.rows[0]?.audio||null;
    },
    async enqueue({messages,receipts}) {
      await transaction(async client=>{
        for(const message of messages)await client.query('INSERT INTO whatsapp_jobs(message_id,sender,payload) VALUES($1,$2,$3) ON CONFLICT(message_id) DO NOTHING',[message.messageId,message.sender,JSON.stringify(message)]);
        for(const receipt of receipts)await client.query('INSERT INTO whatsapp_receipts(message_id,status,provider_timestamp) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',[receipt.id,receipt.status,receipt.timestamp]);
      });
    },
    async createLinkToken(user,phone) {
      if(!allowed(user))throw failure('Only an owner or manager can connect WhatsApp.',403);
      const token=crypto.randomBytes(32).toString('hex');
      await transaction(async c=>{
        const linked=await c.query('SELECT 1 FROM whatsapp_links WHERE user_id=$1',[user.id]);
        if(linked.rowCount)throw failure('Disconnect your current number before linking another.',409);
        await c.query(`INSERT INTO whatsapp_link_tokens(token_hash,user_id,expected_phone) VALUES($1,$2,$3) ON CONFLICT(user_id) DO UPDATE SET token_hash=excluded.token_hash,expected_phone=excluded.expected_phone,expires_at=now()+interval '10 minutes'`,[hash(token),user.id,phone]);
        await audit(c,user,'whatsapp_link_requested',{});
      });
      return {command:`LINK ${token}`,expiresInSeconds:600};
    },
    async status(user) {
      const result=await query('SELECT phone,consented_at FROM whatsapp_links WHERE user_id=$1',[user.id]);
      return {linked:Boolean(result.rowCount),...(result.rows[0]||{})};
    },
    async revoke(user) {
      await transaction(async c=>{
        const result=await c.query('SELECT phone FROM whatsapp_links WHERE user_id=$1',[user.id]);
        if(result.rowCount)await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`wa:${result.rows[0].phone}`]);
        await c.query('DELETE FROM whatsapp_links WHERE user_id=$1',[user.id]);
        await c.query('DELETE FROM whatsapp_link_tokens WHERE user_id=$1',[user.id]);
        await audit(c,user,'whatsapp_disconnected',{});
      });
    },
    async claim() {
      // Exhausted leases must stop blocking this phone's later messages.
      await query("UPDATE whatsapp_jobs SET status='failed',finished_at=now(),last_error='Worker lease exhausted' WHERE status='processing' AND lease_until<now() AND attempts>=5");
      const result=await query(`WITH candidate AS (
        SELECT j.id FROM whatsapp_jobs j WHERE j.attempts<5 AND
          ((j.status='queued' AND j.available_at<=now()) OR (j.status='processing' AND j.lease_until<now()))
          AND NOT EXISTS(SELECT 1 FROM whatsapp_jobs earlier WHERE earlier.sender=j.sender AND earlier.sequence<j.sequence AND earlier.status IN ('queued','processing'))
        ORDER BY j.sequence FOR UPDATE OF j SKIP LOCKED LIMIT 1
      ) UPDATE whatsapp_jobs j SET status='processing',attempts=j.attempts+1,lease_token=gen_random_uuid(),lease_until=now()+interval '10 minutes'
        FROM candidate WHERE j.id=candidate.id RETURNING j.*`);
      return result.rows[0]||null;
    },
    async heartbeat(job) {
      const result=await query("UPDATE whatsapp_jobs SET lease_until=now()+interval '10 minutes' WHERE id=$1 AND lease_token=$2 AND status='processing'",[job.id,job.lease_token]);
      return result.rowCount===1;
    },
    async process(job,handler) {
      return transaction(async c=>{
        const locked=await c.query("SELECT * FROM whatsapp_jobs WHERE id=$1 AND lease_token=$2 AND status='processing' AND lease_until>now() FOR UPDATE",[job.id,job.lease_token]);
        if(!locked.rowCount)throw failure('Worker lease expired.',409);
        if(locked.rows[0].outcome)return locked.rows[0].outcome;
        await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`wa:${job.sender}`]);
        const link=await lookup(job.sender,c.query.bind(c));
        const user=link?userShape(link):null;
        const business=createBusinessService({query:c.query.bind(c),transaction:fn=>fn(c),extractIntent});
        const context={
          link,user,business,
          async consumeLinkToken(token) {
            const found=await c.query('SELECT t.*,u.merchant_id,u.role FROM whatsapp_link_tokens t JOIN users u ON u.id=t.user_id WHERE t.token_hash=$1 AND t.expected_phone=$2 AND t.expires_at>now() FOR UPDATE OF t',[hash(token),job.sender]);
            const account=found.rows[0];if(!account||!allowed(account))return false;
            const conflict=await c.query('SELECT 1 FROM whatsapp_links WHERE phone=$1 OR user_id=$2',[job.sender,account.user_id]);
            if(conflict.rowCount)return false;
            await c.query('INSERT INTO whatsapp_links(phone,user_id) VALUES($1,$2)',[job.sender,account.user_id]);
            await c.query('DELETE FROM whatsapp_link_tokens WHERE token_hash=$1',[hash(token)]);
            await audit(c,{id:account.user_id,merchantId:account.merchant_id},'whatsapp_connected',{});
            return true;
          },
          async unlink() {
            if(!link)return;
            await c.query('DELETE FROM whatsapp_links WHERE id=$1',[link.id]);
            await c.query('DELETE FROM whatsapp_link_tokens WHERE user_id=$1',[link.user_id]);
            await audit(c,user,'whatsapp_disconnected',{});
          },
          async setPending(pending) {await c.query('UPDATE whatsapp_links SET pending=$1 WHERE id=$2',[pending?JSON.stringify(pending):null,link.id]);}
        };
        const outcome=await handler(context);
        // The ledger operation, conversation state, and reply checkpoint commit together.
        await c.query('UPDATE whatsapp_jobs SET outcome=$1,processed_at=now() WHERE id=$2',[JSON.stringify(outcome),job.id]);
        return outcome;
      });
    },
    async saveDelivery(job,delivery) {
      const result=await query("UPDATE whatsapp_jobs SET delivery=$1 WHERE id=$2 AND lease_token=$3 AND status='processing'",[JSON.stringify(delivery),job.id,job.lease_token]);
      if(!result.rowCount)throw failure('Worker lease expired.',409);
    },
    async finish(job) {await query("UPDATE whatsapp_jobs SET status='completed',finished_at=now(),lease_until=NULL WHERE id=$1 AND lease_token=$2",[job.id,job.lease_token]);},
    async retry(job,error) {
      const terminal=job.attempts>=5||error.retryable===false;
      await query(`UPDATE whatsapp_jobs SET status=$1,last_error=$2,available_at=now()+($3*interval '1 second'),lease_until=NULL,finished_at=CASE WHEN $1='failed' THEN now() ELSE NULL END WHERE id=$4 AND lease_token=$5`,[terminal?'failed':'queued',String(error.name||'WorkerError').slice(0,80),Math.min(300,2**job.attempts*5),job.id,job.lease_token]);
    }
  };
}
