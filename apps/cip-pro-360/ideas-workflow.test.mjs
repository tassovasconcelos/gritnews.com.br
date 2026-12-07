import test from 'node:test';
import assert from 'node:assert/strict';
import {workflowNext,IDEA_STAGES} from './ideas-workflow.mjs';

test('gestão inicia e implanta, mas a decisão de aprovar fica com diretoria ou superadmin',()=>{
 for (const role of ['gestor','diretoria','superadm']) {
  assert.equal(workflowNext('recebida',role).stage,'em_analise');
  assert.equal(workflowNext('validada',role).stage,'implantada');
 }
 assert.equal(workflowNext('em_analise','gestor'),null);
 for (const role of ['diretoria','superadm']) {
  assert.equal(workflowNext('em_analise',role).stage,'validada');
  assert.ok(workflowNext('em_analise',role).note);
 }
 assert.equal(IDEA_STAGES.validada,'Aprovada');
});

test('perfil de colaborador, etapas concluídas e valores inválidos não geram ações',()=>{
 for(const role of ['colaborador',null,'diretor_invalido']) assert.equal(workflowNext('recebida',role),null);
 assert.equal(workflowNext('implantada','superadm'),null);
 assert.equal(workflowNext('cancelada','superadm'),null);
});
