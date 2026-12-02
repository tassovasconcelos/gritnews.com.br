export * from '../../src/cloudStore';
const state:any={onboarded:true,settings:{businessName:'Orlandinho bar • teste local',address:'',whatsapp:''},products:[{id:'carne',name:'Espeto de carne - Simples',price:11,category:'Espetos',active:true},{id:'frango',name:'Frango com bacon',price:12,category:'Espetos',active:true},{id:'agua',name:'Água sem gás',price:5,category:'Bebidas',active:true}],orders:[{id:'mesa4',label:'Mesa 4',status:'open',openedAt:new Date().toISOString(),assignedTo:'waiter',assignedName:'Garçom de teste',items:[]}]};
export async function hydrateCloudState(){return structuredClone(state)}
export async function listCustomersWithCredit(){return []}
export async function loadOperationUsers(){return {users:[{userId:'waiter',name:'Garçom de teste',active:true,role:'attendant'}],summary:{activeUsers:1,includedUsers:3,extraUsers:0,extraMonthlyAmount:0}}}
export async function listOrderActivity(){return []}
export async function cloudCreateOrder(_t:any,_u:any,order:any){state.orders.unshift(structuredClone(order))}
export async function cloudChangeItem(_t:any,o:string,p:string,d:number){const order=state.orders.find((x:any)=>x.id===o),product=state.products.find((x:any)=>x.id===p),item=order.items.find((x:any)=>x.productId===p);if(item)item.qty+=d;else order.items.push({productId:p,name:product.name,unitPrice:product.price,qty:1});order.items=order.items.filter((x:any)=>x.qty>0);return structuredClone(order.items)}
