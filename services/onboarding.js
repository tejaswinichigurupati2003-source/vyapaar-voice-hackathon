// Real workspaces start empty. Starter records are an explicit opt-in.
export async function seedStarterData(client,merchantId,enabled=false) {
  if(!enabled)return;
  await client.query("INSERT INTO customers(merchant_id,name,balance_minor) VALUES($1,'Ramesh',500000),($1,'Sita',120000)",[merchantId]);
  await client.query("INSERT INTO products(merchant_id,name,stock,unit) VALUES($1,'Shirt',42,'pieces'),($1,'Blouse',18,'pieces')",[merchantId]);
}
