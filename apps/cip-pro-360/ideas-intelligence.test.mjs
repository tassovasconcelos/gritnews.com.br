import test from 'node:test';
import assert from 'node:assert/strict';
import {draftSections,noteForDraft} from './ideas-intelligence.mjs';
import {contentForSource,failureDraft,normalizeDraft,responseDraft} from '../../supabase/functions/cip-doquita-idea-analysis/analysis.mjs';
const sample={resumo:'Teste de fluxo',beneficio:'Reduz espera',justificativa:'Há dados simulados',proximo_passo:'Medir tempo num único balcão',viabilidade:'promissora',evidencias_suficientes:true,anexos_compreendidos:true,evidencias:['Relato fictício'],pendencias:[],riscos:['Sem histórico'],evolucoes:['Pilotar antes'],criterios:['Tempo de atendimento']};
test('sem transcrição não inventa evidência nem avalia viabilidade',()=>{
 const {state,result}=normalizeDraft(sample,[{tipo:'m4a',estado:'transcricao_limite'}],true);
 assert.equal(state,'precisa_revisao');
 assert.equal(result.viabilidade,'nao_avaliada');
 assert.ok(draftSections(result).some(x=>x.items.some(y=>y.includes('Sem transcrição'))));
 assert.match(noteForDraft(result),/Não avaliada/);
});
test('sem autorização para arquivos não pressupõe que foram lidos; com evidência continua sendo rascunho',()=>{
 assert.equal(normalizeDraft(sample,[{tipo:'pdf',estado:'nao_solicitado'}],false).state,'precisa_revisao');
 assert.equal(normalizeDraft(sample,[{tipo:'pdf',estado:'processado'}],true).state,'pronta');
 assert.equal(normalizeDraft({...sample,anexos_compreendidos:false},[{tipo:'jpg',estado:'processado'}],true).result.viabilidade,'nao_avaliada');
});
test('limita saída, omite valores de tipos inesperados e não converte HTML em marcação',()=>{
 const out=normalizeDraft({...sample,resumo:'<script>alert(1)</script>',evidencias:['x'.repeat(900),{},null]},[]).result;
 assert.equal(out.evidencias.length,1);assert.equal(out.evidencias[0].length,300);
 assert.ok(noteForDraft(out).includes('<script>'));
 assert.equal(failureDraft([], 'provider_limit').result.viabilidade,'nao_avaliada');
 assert.equal(contentForSource({title:'a'.repeat(500),description:'hello'}).type,'input_text');
});
test('resposta incompleta do provedor é recusada em vez de ser exibida',()=>{
 assert.throws(()=>responseDraft({status:'incomplete',output:[]}),/unreadable_provider_response/);
 assert.deepEqual(responseDraft({status:'completed',output:[{content:[{type:'output_text',text:JSON.stringify(sample)}]}]}),sample);
});
