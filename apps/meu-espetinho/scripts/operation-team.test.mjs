import {test} from 'node:test';import assert from 'node:assert/strict';
import {createRequire} from 'node:module';import Module from 'node:module';import {fileURLToPath} from 'node:url';
import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';
const require=createRequire(import.meta.url);
const viteRequire=createRequire(require.resolve('vite'));
const {buildSync}=viteRequire('esbuild');
const file=fileURLToPath(new URL('../src/OperationTeam.tsx',import.meta.url));
const compiled=buildSync({entryPoints:[file],bundle:true,platform:'node',format:'cjs',write:false,jsx:'automatic',packages:'external',alias:{'@gritnews/operations':fileURLToPath(new URL('../../../packages/operations/src/index.ts',import.meta.url))},loader:{'.css':'empty'}}).outputFiles[0].text;
const mod=new Module(file,undefined);mod.filename=file;mod.paths=Module._nodeModulePaths(fileURLToPath(new URL('../src',import.meta.url)));mod._compile(compiled,file);
const OperationTeam=mod.exports.default;
const client={rpc:async()=>({data:{members:[],invites:[]},error:null})};
test('Super Admin sees direct password creation from the operation Users screen',()=>{
 const html=renderToStaticMarkup(React.createElement(OperationTeam,{client,tenantId:'test',supportMode:true,onChanged(){}}));
 assert.match(html,/Salvar usuário e senha/);assert.match(html,/minLength="8"/i);assert.match(html,/Gerar senha/);
});
test('ordinary team management keeps the permitted invitation flow',()=>{
 const html=renderToStaticMarkup(React.createElement(OperationTeam,{client,tenantId:'test',supportMode:false,onChanged(){}}));
 assert.doesNotMatch(html,/Salvar usuário e senha/);assert.match(html,/Adicionar pessoa e gerar link/);
});
