import {test} from 'node:test';import assert from 'node:assert/strict';
import {prepareTeamInvite,teamRoleLabel,teamInviteUrl} from '../src/teamAccess.ts';
const draft={name:'  Pessoa Teste  ',email:'  EQUIPE@EXAMPLE.INVALID ',role:'attendant'};
test('normalizes the new member and uses the waiter role without broadening access',()=>{
 assert.deepEqual(prepareTeamInvite('meu-espetinho',draft,[],[]),{name:'Pessoa Teste',email:'equipe@example.invalid',role:'attendant'});
 assert.equal(teamRoleLabel('meu-espetinho','attendant'),'Garçom');assert.equal(teamRoleLabel('sr-padeiro','attendant'),'Atendente');
 assert.throws(()=>prepareTeamInvite('meu-espetinho',{...draft,role:'owner'},[],[]));
 assert.throws(()=>prepareTeamInvite('sr-padeiro',draft,[],[]));
});
test('rejects invalid fields and people already in the team',()=>{
 for(const field of [{name:' '},{email:'invalid'},{email:'a'.repeat(255)+'@example.invalid'}])assert.throws(()=>prepareTeamInvite('meu-espetinho',{...draft,...field},[],[]));
 assert.throws(()=>prepareTeamInvite('meu-espetinho',draft,[{email:'equipe@example.invalid'}],[]),/já está/);
});
test('blocks a duplicate active invitation but permits expired or canceled ones',()=>{
 const now=Date.parse('2026-12-02T12:00:00Z');const invite={email:'equipe@example.invalid',accepted:false,revoked:false,expires_at:'2026-12-03T12:00:00Z'};
 assert.throws(()=>prepareTeamInvite('meu-espetinho',draft,[],[invite],now),/convite válido/);
 for(const change of [{revoked:true},{accepted:true},{expires_at:'2026-12-01T12:00:00Z'}])assert.doesNotThrow(()=>prepareTeamInvite('meu-espetinho',draft,[],[{...invite,...change}],now));
});
test('invitation link contains only the invite and app, never administrator context',()=>{
 const u=new URL(teamInviteUrl('https://meuespetinho.gritnews.com.br','meu-espetinho','token&test'));
 assert.deepEqual([...u.searchParams],[['convite','token&test'],['operation_app','meu-espetinho']]);assert.equal(u.pathname,'/app');
});
