import type {Row} from './artisanForms';

const badges:Record<string,string>={
 verified:'Selo interno · Conforme',blocked:'Bloqueado · não liberar',expired:'Vencido · não liberar',
 nonconforming:'Não conforme',reinspect:'Reinspeção necessária',method_pending:'Sem selo · método não validado na inspeção',
 pending:'Inspeção pendente',lot_missing:'Lote sem saldo rastreável',voided:'Produção estornada',
};

export function ArtisanBatchQuality({seal}:{seal?:Row}){
 const status=seal?.status||'unavailable';
 const label=badges[status]||'Qualidade não verificada';
 return <div className="art-seal">
  <strong className={'art-seal-badge art-seal-'+status}>{label}</strong>
  {seal?.checked_at&&<small>{seal.method_name||'Método registrado'} · versão {seal.method_revision} · {new Date(seal.checked_at).toLocaleString('pt-BR')}{seal.recorded_name?' · '+seal.recorded_name:''}</small>}
  {status==='verified'&&<small>Conferência deste lote. Uso interno, sem certificação sanitária.</small>}
  {status==='method_pending'&&<small>Valide o método e faça nova inspeção para registrar conformidade interna.</small>}
 </div>;
}
