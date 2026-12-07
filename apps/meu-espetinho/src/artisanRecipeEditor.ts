import type {Row} from './artisanForms';

export function recipeDraft(recipe?:Row,intent:'create'|'clone'|'edit'='create',productId?:string):Row{
 const base={recipe_intent:intent,product_id:productId||'',yield:'1',labor_cost:'0',overhead_cost:'0',components:[] as Row[]};
 if(!recipe)return base;
 return {...base,
  product_id:intent==='edit'?recipe.product_id:'',
  yield:String(recipe.yield_quantity),
  labor_cost:String(recipe.labor_cost),
  overhead_cost:String(recipe.overhead_cost),
  target_margin:recipe.target_margin==null?'':String(recipe.target_margin),
  instructions:recipe.instructions??'',
  components:recipe.components.map((c:Row)=>({kind:c.material_id?'material':'product',id:c.material_id||c.product_id,quantity:String(c.quantity),unit:c.unit})),
  ...(intent==='edit'?{expected_recipe_revision:recipe.revision}:{source_recipe_id:recipe.id,source_recipe_revision:recipe.revision,source_product_id:recipe.product_id,source_name:recipe.productName})
 };
}

export function eligibleRecipeProducts(products:Row[],recipes:Row[],draft:Row){
 return products.filter(p=>draft.recipe_intent==='edit'?p.id===draft.product_id:p.id!==draft.source_product_id&&!recipes.some(r=>r.product_id===p.id));
}
