import {AdminAccounts,TeamPanel} from '@gritnews/operations';

export default function OperationTeam({client,tenantId,supportMode,onChanged}:{client:any;tenantId:string;supportMode:boolean;onChanged:()=>void}){
 if(supportMode)return <><AdminAccounts client={client} app="meu-espetinho" scopeId={tenantId} onChanged={onChanged}/><details className="ops-panel"><summary>Gerenciar permissões e convites</summary><TeamPanel client={client} app="meu-espetinho" scopeId={tenantId} onChanged={onChanged}/></details></>;
 return <TeamPanel client={client} app="meu-espetinho" scopeId={tenantId} onChanged={onChanged}/>;
}
