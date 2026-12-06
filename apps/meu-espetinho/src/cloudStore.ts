import { supabase } from './lib/supabase';
import type { AppState, Order, OrderItem, Product, Settings } from './store';

export type CustomerCredit = {
  id: string;
  name: string;
  phone: string;
  creditEnabled: boolean;
  creditLimit: number | null;
  balance: number;
};

export type OperationUser = {
  userId: string;
  name: string;
  role: 'owner' | 'manager' | 'cashier' | 'attendant';
  active: boolean;
};

export type SeatSummary = {
  activeUsers: number;
  includedUsers: number;
  extraUsers: number;
  extraMonthlyAmount: number;
};

const DEFAULT_PRODUCTS = [
  { name: 'Carne', price: 10, category: 'Espetinhos' },
  { name: 'Frango', price: 8, category: 'Espetinhos' },
  { name: 'Linguiça', price: 8, category: 'Espetinhos' },
  { name: 'Cerveja', price: 8, category: 'Bebidas' },
  { name: 'Refrigerante', price: 6, category: 'Bebidas' },
];

async function ensureCategory(tenantId:string,name:string){
  if(!supabase)return null;
  const clean=name.trim()||'Outros';
  const existing=await supabase.from('categories').select('id').eq('tenant_id',tenantId).eq('name',clean).maybeSingle();
  if(existing.data)return existing.data.id as string;
  const created=await supabase.from('categories').insert({tenant_id:tenantId,name:clean}).select('id').single();
  return created.data?.id as string||null;
}

async function ensureSeedProducts(tenantId: string) {
  if (!supabase) return;
  const { data: existing } = await supabase.from('products').select('id').eq('tenant_id', tenantId).limit(1);
  if (existing?.length) return;
  const categoryNames = ['Espetinhos', 'Bebidas', 'Acompanhamentos', 'Outros'];
  const { data: currentCategories } = await supabase.from('categories').select('id,name,active,happy_hour_menu').eq('tenant_id', tenantId);
  const categories = [...(currentCategories || [])] as { id: string; name: string }[];
  for (let i = 0; i < categoryNames.length; i++) {
    const name = categoryNames[i];
    if (categories.some(c => c.name === name)) continue;
    const { data } = await supabase.from('categories').insert({ tenant_id: tenantId, name, sort_order: i }).select('id,name').single();
    if (data) categories.push(data as { id: string; name: string });
  }
  await supabase.from('products').insert(DEFAULT_PRODUCTS.map(product => ({
    tenant_id: tenantId,
    category_id: categories.find(c => c.name === product.category)?.id || null,
    name: product.name,
    price: product.price,
    active: true,
  })));
}

async function profileMapFor(ids: string[]) {
  if (!supabase || !ids.length) return new Map<string,string>();
  const { data } = await supabase.from('profiles').select('id,full_name').in('id', [...new Set(ids)]);
  return new Map((data || []).map((p:any)=>[p.id,p.full_name || 'Usuário']));
}

export async function hydrateCloudState(tenantId: string,{seed=true}:{seed?:boolean}={}): Promise<AppState | null> {
  if (!supabase) return null;
  if(seed)await ensureSeedProducts(tenantId);
  const [tenantRes, categoriesRes, productsRes, ordersRes, itemsRes, customersRes, adjustmentsRes, availabilityRes] = await Promise.all([
    supabase.from('tenants').select('name,address,phone,logo_url,happy_hour_enabled').eq('id', tenantId).single(),
    supabase.from('categories').select('id,name,active,happy_hour_menu').eq('tenant_id', tenantId),
    supabase.from('products').select('id,category_id,name,description,price,cost,image_url,active,stock_qty,item_kind,happy_hour,happy_hour_price,friend_price,traceable,measure_unit').eq('delivery_service',false).eq('tenant_id', tenantId).order('created_at'),
    supabase.from('orders').select('id,label,status,opened_at,closed_at,customer_id,assigned_to,opened_by,closed_by,close_requested_at,total,discount,service_fee,service_percent,service_waived_by,cover_waived_by,price_table,pricing_started_at').eq('tenant_id', tenantId).in('status',['open','closed']).order('opened_at', { ascending: false }),
    supabase.from('order_items').select('order_id,product_id,product_name,unit_price,quantity,created_at,item_kind,item_revision,note').eq('tenant_id', tenantId),
    supabase.from('customers').select('id,name,phone').eq('tenant_id', tenantId),
    supabase.rpc('me_extra',{a:'adjustments_map',s:tenantId}),
    supabase.rpc('me_artisan',{a:'availability',s:tenantId}),
  ]);
  if (tenantRes.error || productsRes.error || ordersRes.error || itemsRes.error || adjustmentsRes.error || availabilityRes.error) return null;
  const categoryMap = new Map((categoriesRes.data || []).map((c: any) => [c.id, c.name]));
  const categoryData=new Map((categoriesRes.data||[]).map((c:any)=>[c.id,c]));const happyCategory=(categoriesRes.data||[]).find((c:any)=>c.happy_hour_menu);
  const customerMap = new Map((customersRes.data || []).map((c: any) => [c.id, c]));
  const userIds=(ordersRes.data||[]).flatMap((o:any)=>[o.assigned_to,o.opened_by,o.closed_by]).filter(Boolean) as string[];
  const names=await profileMapFor(userIds);
  const products: Product[] = (productsRes.data || []).map((p: any) => ({
    id:p.id,name:p.name,friendPrice:p.friend_price==null?null:Number(p.friend_price),basePrice:Number(p.price),price:Number(p.happy_hour?p.happy_hour_price??p.price:p.price),itemKind:p.item_kind,happyHour:p.happy_hour,happyHourPrice:p.happy_hour_price==null?null:Number(p.happy_hour_price),category:p.happy_hour?'Happy Hour':categoryMap.get(p.category_id)||'Outros',catalogCategory:categoryMap.get(p.category_id)||'Outros',categoryAvailable:p.happy_hour?(happyCategory as any)?.active!==false:(categoryData.get(p.category_id) as any)?.active!==false&&!(categoryData.get(p.category_id) as any)?.happy_hour_menu,physicalStockQty:Number(p.stock_qty||0),traceable:p.traceable,measureUnit:p.measure_unit,active:Boolean(p.active)&&(!p.traceable||Number((availabilityRes.data as any)?.rows?.find((r:any)=>r.id===p.id)?.available||0)>0)&&(p.happy_hour?!!(tenantRes.data as any)?.happy_hour_enabled&&(happyCategory as any)?.active!==false:(categoryData.get(p.category_id) as any)?.active!==false&&!(categoryData.get(p.category_id) as any)?.happy_hour_menu),catalogActive:Boolean(p.active),
    stockQty:Number(p.traceable?(availabilityRes.data as any)?.rows?.find((r:any)=>r.id===p.id)?.available||0:p.stock_qty||0),cost:p.cost==null?undefined:Number(p.cost),description:p.description||undefined,imageUrl:p.image_url||undefined,
  }));
  const items = itemsRes.data || [];
  const orders: Order[] = (ordersRes.data || []).map((o: any) => {
    const customer = o.customer_id ? customerMap.get(o.customer_id) : null;
    return {
      id: o.id,label:o.label,customer:customer?.name||o.label,customerId:customer?.id,customerPhone:customer?.phone||undefined,
      source:customer?'customer':o.label.toLowerCase().startsWith('mesa ')?'table':'free',assignedTo:o.assigned_to||undefined,assignedName:o.assigned_to?names.get(o.assigned_to):undefined,
      openedBy:o.opened_by||undefined,openedByName:o.opened_by?names.get(o.opened_by):undefined,closedBy:o.closed_by||undefined,closedByName:o.closed_by?names.get(o.closed_by):undefined,
      paid:Number(((adjustmentsRes.data as any)?.openBalances||[]).find((b:any)=>b.id===o.id)?.paid||0),remaining:Number(((adjustmentsRes.data as any)?.openBalances||[]).find((b:any)=>b.id===o.id)?.remaining??o.total),serviceTotal:Number(((adjustmentsRes.data as any)?.openBalances||[]).find((b:any)=>b.id===o.id)?.total??o.total),priceTable:o.price_table,pricingLocked:!!o.pricing_started_at,coverWaived:!!o.cover_waived_by,total:Number(((adjustmentsRes.data as any)?.orders||[]).find((a:any)=>a.id===o.id)?.total??o.total),originalTotal:Number(o.total),discount:Number(o.discount),serviceFee:Number(o.service_fee),servicePercent:Number(o.service_percent),serviceWaived:!!o.service_waived_by,openedAt:o.opened_at,closeRequestedAt:o.close_requested_at||undefined,closedAt:o.closed_at||undefined,status:o.status==='closed'?'paid':'open',items:items.filter((i:any)=>i.order_id===o.id).map((i:any)=>({productId:i.product_id||`legacy-${o.id}-${i.product_name}`,revision:i.item_revision,note:i.note,name:i.product_name,kind:i.item_kind,qty:Number(i.quantity),unitPrice:Number(i.unit_price),createdAt:i.created_at||o.opened_at})),
    } as Order;
  });
  const tenant = tenantRes.data as any;
  return {onboarded:true,settings:{businessName:tenant.name||'Meu Espetinho',address:tenant.address||'',whatsapp:tenant.phone||'',logoUrl:tenant.logo_url||undefined},products,orders};
}

export async function loadOperationUsers(tenantId:string):Promise<{users:OperationUser[];summary:SeatSummary}> {
  if(!supabase) return {users:[],summary:{activeUsers:0,includedUsers:3,extraUsers:0,extraMonthlyAmount:0}};
  const [tenantRes,membersRes]=await Promise.all([supabase.from('tenants').select('owner_user_id').eq('id',tenantId).single(),supabase.from('tenant_users').select('user_id,role,active').eq('tenant_id',tenantId)]);
  const ownerId=(tenantRes.data as any)?.owner_user_id as string|undefined;
  const ids=[...(ownerId?[ownerId]:[]),...(membersRes.data||[]).map((m:any)=>m.user_id)];const names=await profileMapFor(ids);const users:OperationUser[]=[];
  if(ownerId)users.push({userId:ownerId,name:names.get(ownerId)||'Proprietário',role:'owner',active:true});
  for(const m of (membersRes.data||[]).filter((m:any)=>m.user_id!==ownerId))users.push({userId:(m as any).user_id,name:names.get((m as any).user_id)||'Usuário',role:(m as any).role==='owner'?'owner':(m as any).role==='manager'?'manager':(m as any).role==='cashier'?'cashier':'attendant',active:Boolean((m as any).active)});
  const activeUsers=users.filter(u=>u.active).length;return{users,summary:{activeUsers,includedUsers:3,extraUsers:Math.max(activeUsers-3,0),extraMonthlyAmount:Math.max(activeUsers-3,0)*39}};
}
export async function inviteOperationUser(tenantId:string,fullName:string,email:string,role:'manager'|'attendant'){if(!supabase)return{ok:false,error:'offline'};const{data,error}=await supabase.functions.invoke('invite-tenant-user',{body:{tenant_id:tenantId,full_name:fullName,email,role}});if(error)return{ok:false,error:error.message};if(data?.error)return{ok:false,error:data.error};return{ok:true,...data}}
export async function setOperationUserActive(tenantId:string,targetUserId:string,active:boolean){if(!supabase)return false;const{data,error}=await supabase.rpc('manage_tenant_user_status',{p_tenant_id:tenantId,p_user_id:targetUserId,p_active:active});return !error&&Boolean((data as any)?.ok)}
export async function assignOrder(tenantId:string,orderId:string,userId:string){if(!supabase)return false;const{error}=await supabase.from('orders').update({assigned_to:userId}).eq('tenant_id',tenantId).eq('id',orderId);return !error}
export async function listOrderActivity(tenantId:string,orderId:string){if(!supabase)return[];const{data}=await supabase.from('order_activity_logs').select('id,user_id,action,details,created_at').eq('tenant_id',tenantId).eq('order_id',orderId).order('created_at',{ascending:true});const names=await profileMapFor((data||[]).map((x:any)=>x.user_id).filter(Boolean));return(data||[]).map((x:any)=>({...x,userName:x.user_id?names.get(x.user_id)||'Usuário':'Sistema'}))}

export async function listCustomersWithCredit(tenantId: string): Promise<CustomerCredit[]> {
  if (!supabase) return [];
  const [customers, accounts, entries] = await Promise.all([supabase.from('customers').select('id,name,phone').eq('tenant_id', tenantId).order('name'),supabase.from('customer_credit_accounts').select('customer_id,enabled,credit_limit').eq('tenant_id', tenantId),supabase.from('customer_credit_entries').select('customer_id,entry_type,amount').eq('tenant_id', tenantId)]);
  const accountMap=new Map((accounts.data||[]).map((a:any)=>[a.customer_id,a]));const balanceMap=new Map<string,number>();for(const e of entries.data||[]){const current=balanceMap.get((e as any).customer_id)||0;const amount=Number((e as any).amount);balanceMap.set((e as any).customer_id,current+((e as any).entry_type==='charge'?amount:(e as any).entry_type==='payment'?-amount:amount))}
  return(customers.data||[]).map((c:any)=>{const account=accountMap.get(c.id) as any;return{id:c.id,name:c.name,phone:c.phone||'',creditEnabled:Boolean(account?.enabled),creditLimit:account?.credit_limit==null?null:Number(account.credit_limit),balance:Math.max(0,balanceMap.get(c.id)||0)}});
}
export async function ensureCustomer(tenantId:string,name:string,phone:string):Promise<CustomerCredit|null>{if(!supabase||!name.trim())return null;const normalizedPhone=phone.replace(/\D/g,'');let query=supabase.from('customers').select('id,name,phone').eq('tenant_id',tenantId).ilike('name',name.trim());if(normalizedPhone)query=query.eq('phone',normalizedPhone);const{data:existing}=await query.limit(1).maybeSingle();if(existing)return{id:existing.id,name:existing.name,phone:existing.phone||'',creditEnabled:false,creditLimit:null,balance:0};const{data,error}=await supabase.from('customers').insert({tenant_id:tenantId,name:name.trim(),phone:normalizedPhone||null}).select('id,name,phone').single();if(error||!data)return null;return{id:data.id,name:data.name,phone:data.phone||'',creditEnabled:false,creditLimit:null,balance:0}}
export async function cloudUpdateCustomer(tenantId:string,customerId:string,name:string,phone:string){if(!supabase||!name.trim())return false;const{error}=await supabase.from('customers').update({name:name.trim(),phone:phone.replace(/\D/g,'')||null}).eq('tenant_id',tenantId).eq('id',customerId);return !error}
export async function setCustomerCredit(tenantId:string,userId:string,customerId:string,enabled:boolean,creditLimit:number|null){if(!supabase)return false;const{error}=await supabase.from('customer_credit_accounts').upsert({tenant_id:tenantId,customer_id:customerId,enabled,credit_limit:creditLimit,updated_by:userId,updated_at:new Date().toISOString()},{onConflict:'customer_id'});return !error}
export async function receiveCustomerCredit(tenantId:string,userId:string,customerId:string,amount:number,paymentMethod:string){if(!supabase||amount<=0)return false;const{error}=await supabase.from('customer_credit_entries').insert({tenant_id:tenantId,customer_id:customerId,entry_type:'payment',amount,payment_method:paymentMethod,description:'Baixa de conta fiada',created_by:userId});return !error}

export async function cloudCreateOrder(tenantId:string,userId:string,order:Order){if(!supabase)throw new Error('offline');await supabase.from('orders').insert({id:order.id,tenant_id:tenantId,customer_id:order.customerId||null,label:order.label,status:'open',subtotal:0,total:0,opened_by:userId,assigned_to:order.assignedTo||userId,opened_at:order.openedAt}).throwOnError()}
export async function cloudSyncItem(tenantId:string,orderId:string,item:OrderItem|null,productId:string,orderTotal:number,userId:string){if(!supabase)throw new Error('offline');if(!item||item.qty<=0)await supabase.from('order_items').delete().eq('tenant_id',tenantId).eq('order_id',orderId).eq('product_id',productId).throwOnError();else await supabase.from('order_items').upsert({tenant_id:tenantId,order_id:orderId,product_id:item.productId,product_name:item.name,unit_price:item.unitPrice,quantity:item.qty,total:item.qty*item.unitPrice,created_by:userId},{onConflict:'order_id,product_id'}).throwOnError();await supabase.from('orders').update({subtotal:orderTotal,total:orderTotal}).eq('tenant_id',tenantId).eq('id',orderId).throwOnError()}
export async function cloudChangeItem(tenantId:string,orderId:string,productId:string,delta:number):Promise<OrderItem[]>{
 if(!supabase)throw new Error('offline');
 const {data,error}=await supabase.rpc('me_order_item',{s:tenantId,o:orderId,p:productId,d:delta});
 if(error||!data?.ok||!Array.isArray(data.items))throw error||new Error('item_not_saved');
 return data.items.map((i:any)=>({...i,qty:Number(i.qty),unitPrice:Number(i.unitPrice)}));
}
export async function cloudCloseOrder(tenantId:string,userId:string,order:Order,amount:number,method:string,waiveService=false){if(!supabase)return false;const{data,error}=await supabase.rpc('close_order_atomic',{p_tenant_id:tenantId,p_order_id:order.id,p_user_id:userId,p_amount:amount,p_method:method,p_customer_id:order.customerId||null,p_waive_service:waiveService});if(error){console.error('Falha no fechamento atômico da conta',error);return false}return Boolean((data as any)?.ok)}

export async function cloudAddProduct(tenantId:string,product:Omit<Product,'id'>):Promise<Product|null>{
 if(!supabase)return null;const categoryId=await ensureCategory(tenantId,product.category);const{data,error}=await supabase.from('products').insert({tenant_id:tenantId,category_id:categoryId,name:product.name,description:product.description||null,price:product.price,cost:product.cost??null,image_url:product.imageUrl||null,active:product.active,stock_qty:product.stockQty||0}).select('id,name,description,price,cost,image_url,active,stock_qty').single();if(error||!data)return null;return{id:data.id,name:data.name,price:Number(data.price),category:product.category,active:Boolean(data.active),stockQty:Number(data.stock_qty||0),cost:data.cost==null?undefined:Number(data.cost),description:data.description||undefined,imageUrl:data.image_url||undefined};
}
export async function cloudUpdateProduct(tenantId:string,product:Product):Promise<boolean>{
 if(!supabase)return false;const categoryId=await ensureCategory(tenantId,product.category);const{error}=await supabase.from('products').update({category_id:categoryId,name:product.name.trim(),description:product.description||null,price:product.price,cost:product.cost??null,image_url:product.imageUrl||null,active:product.active,...(product.traceable?{}:{stock_qty:product.stockQty||0})}).eq('tenant_id',tenantId).eq('id',product.id);return !error;
}
export async function cloudSaveBusiness(tenantId:string,settings:Settings){if(!supabase)return;await supabase.from('tenants').update({name:settings.businessName,address:settings.address||null,phone:settings.whatsapp||null,logo_url:settings.logoUrl||null}).eq('id',tenantId)}
export async function cloudUploadLogo(tenantId:string,blob:Blob):Promise<string|null>{
 if(!supabase)return null;const path=`${tenantId}/logo.png`;const{error}=await supabase.storage.from('tenant-branding').upload(path,blob,{contentType:'image/png',upsert:true,cacheControl:'3600'});if(error)return null;const{data}=supabase.storage.from('tenant-branding').getPublicUrl(path);return data.publicUrl?`${data.publicUrl}?v=${Date.now()}`:null;
}
