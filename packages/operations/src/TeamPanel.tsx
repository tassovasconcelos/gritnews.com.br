import {prepareTeamInvite,teamInviteUrl,teamRoleLabel} from './teamAccess';
import {operationAreas,supportOperationUrl} from './supportNavigation';
import { useCallback, useEffect, useState } from "react";
import type { OperationApp } from "./SettingsPanel";
type Member = {
  user_id: string;
  name: string;
  email: string;
  role: string;
  active: boolean;
};
type Invite = {
  id: string;
  email: string;
  role: string;
  expires_at: string;
  accepted: boolean;
  revoked: boolean;
};
const labels: Record<string, string> = {
  owner: "Proprietário",
  manager: "Gerente",
  cashier: "Caixa",
  attendant: "Atendente",
  stockist: "Estoque",
  viewer: "Consulta",
};
export function TeamPanel({
  client,
  app,
  scopeId,
  onChanged,
}: {
  client: any;
  app: OperationApp;
  scopeId: string;
  onChanged?: () => void;
}) {
  const [members, setMembers] = useState<Member[]>([]),
    [invites, setInvites] = useState<Invite[]>([]),
    [form, setForm] = useState({
      name: "",
      email: "",
      role: app === "sr-padeiro" ? "cashier" : "attendant",
    }),
    [message, setMessage] = useState(""),
    [link, setLink] = useState(""),
    [busy, setBusy] = useState(false),
    [ready,setReady]=useState(false),
    [recipient,setRecipient]=useState("");
  const roleLabel=(role:string)=>teamRoleLabel(app,role);
  const load = useCallback(async () => {
    const r = await client.rpc("ops_team", { a: app, s: scopeId });
    if (r.error) throw r.error;
    setMembers(r.data.members);
    setInvites(r.data.invites);
    setReady(true);
  }, [client, app, scopeId]);
  useEffect(() => {
    load().catch((error: { code?: string }) =>
      setMessage(
        error?.code === 'PGRST202' || error?.code === '42883'
          ? 'A central de usuários aguarda a atualização do banco. Solicite a publicação das funções de equipe ao administrador.'
          : "Não foi possível carregar a equipe. Verifique sua permissão.",
      ),
    );
  }, [load]);
  async function invite() {
    if (busy || !ready) return;
    let prepared;
    try{prepared=prepareTeamInvite(app,form,members,invites)}catch(error){setMessage((error as Error).message);return;}
    setBusy(true);
    setLink("");
    try {
      const r = await client.rpc("ops_invite", {
        a: app,
        s: scopeId,
        email: prepared.email,
        full_name: prepared.name,
        member_role: prepared.role,
      });
      if (r.error) throw r.error;
      setLink(teamInviteUrl(location.origin,app,r.data));
      setRecipient(prepared.name);
      setMessage(`Acesso preparado para ${prepared.name}. Copie o link e envie para essa pessoa. O link vale por 7 dias.`);
      setForm({ ...form, name: "", email: "" });
      await load().catch(()=>setMessage("Link criado. Não foi possível atualizar a lista; guarde o link antes de sair."));
    } catch {
      setMessage(
        "Não foi possível preparar o acesso. Atualize a equipe antes de tentar novamente.",
      );
    } finally {
      setBusy(false);
    }
  }
  async function toggle(m: Member) {
    if (busy) return;
    setBusy(true);
    try {
      const r = await client.rpc("ops_set_member", {
        a: app,
        s: scopeId,
        u: m.user_id,
        enabled: !m.active,
      });
      if (r.error) throw r.error;
      await load();
      onChanged?.();
      setMessage("Acesso atualizado.");
    } catch {
      setMessage(
        "Não foi possível alterar o acesso. O proprietário e o próprio usuário são protegidos.",
      );
    } finally {
      setBusy(false);
    }
  }
  async function changeRole(m: Member, role: string) {
    if (busy) return;
    setBusy(true);
    try {
      const r = await client.rpc('ops_set_role', { a: app, s: scopeId, u: m.user_id, member_role: role });
      if (r.error) throw r.error;
      await load(); onChanged?.();
      setMessage('Função atualizada e registrada no histórico.');
    } catch { setMessage('Não foi possível alterar a função. O proprietário e a própria conta são protegidos.'); }
    finally { setBusy(false); }
  }
  async function revoke(i: Invite) {
    if (busy) return;
    setBusy(true);
    try {
      const r = await client.rpc("ops_revoke_invite", {
        a: app,
        s: scopeId,
        i: i.id,
      });
      if (r.error) throw r.error;
      await load();
      setMessage(
        "Convite cancelado. O link anterior não permite aceitar o acesso.",
      );
    } catch {
      setMessage("Não foi possível cancelar este convite.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="ops-panel">
      <h2>Adicionar pessoa à equipe</h2>
      <p>Preencha nome, e-mail e o que a pessoa vai fazer. Depois, envie o link de acesso.</p>
      <form onSubmit={e=>{e.preventDefault();void invite()}}>
      <fieldset disabled={busy||!ready} className="ops-team-fields">
      {app==='meu-espetinho'&&<div className="ops-team-presets" role="group" aria-label="Perfil de acesso">{[
        ['attendant','Garçom','Lança pedidos e acompanha comandas.'],
        ['cashier','Caixa','Lança vendas e finaliza pagamentos.'],
        ['manager','Gerente','Organiza produtos, equipe e gestão.'],
      ].map(([role,title,description])=><button key={role} type="button" aria-pressed={form.role===role} onClick={()=>setForm({...form,role})}><strong>{title}</strong><small>{description}</small></button>)}</div>}
      <div className="ops-grid">
        <label>
          Nome
          <input
            required autoComplete="name" placeholder="Nome da pessoa"
            maxLength={120}
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
          />
        </label>
        <label>
          E-mail
          <input
            type="email" required autoComplete="email" autoCapitalize="none" placeholder="email@exemplo.com"
            maxLength={254}
            value={form.email}
            onChange={(e) => setForm({ ...form, email: e.target.value })}
          />
        </label>
        <label>
          Função
          <select
            value={form.role}
            onChange={(e) => setForm({ ...form, role: e.target.value })}
          >
            {(app === "sr-padeiro"
              ? ["manager", "cashier", "stockist", "viewer"]
              : ["manager", "cashier", "attendant"]
            ).map((r) => (
              <option value={r} key={r}>
                {roleLabel(r)}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="ops-actions">
        <button
          className="ops-primary"
          type="submit"
          disabled={busy || !ready || !form.name.trim() || !form.email.trim()}
        >
          {busy?"Preparando acesso…":"Adicionar pessoa e gerar link"}
        </button>
      </div>
      </fieldset></form>
      <p className="ops-team-pricing">Até 3 usuários incluídos no plano. A partir do 4º usuário ativo, adicional de R$ 39/mês por pessoa.</p>
      <p role="status">{message}</p>
      {link && (
        <label>
          Link de acesso de {recipient}
          <input readOnly value={link} onFocus={(e) => e.target.select()} />
          <button
            onClick={() =>
              navigator.clipboard
                .writeText(link)
                .then(() => setMessage("Link copiado."))
                .catch(() => setMessage("Selecione e copie o link acima."))
            }
          >
            Copiar link
          </button>
        </label>
      )}
      <h3>Pessoas com acesso</h3>
      <div className="ops-scroll">
        <table className="ops-table">
          <thead>
            <tr>
              <th>Pessoa</th>
              <th>Função</th>
              <th>Acesso</th>
              <th>Ação</th>
            </tr>
          </thead>
          <tbody>
            {members.map((m) => (
              <tr key={m.user_id}>
                <td>
                  {m.name}
                  <br />
                  <small>{m.email}</small>
                </td>
                <td>{m.role === 'owner' ? labels.owner : <select aria-label={`Função de ${m.name || m.email}`} disabled={busy} value={m.role} onChange={e => changeRole(m, e.target.value)}>{(app === 'sr-padeiro' ? ['manager', 'cashier', 'stockist', 'viewer'] : ['manager', 'cashier', 'attendant']).map(role => <option key={role} value={role}>{roleLabel(role)}</option>)}</select>}</td>
                <td>{m.active ? "Ativo" : "Inativo"}</td>
                <td>
                  {m.role !== "owner" && (
                    <button disabled={busy} onClick={() => toggle(m)}>
                      {m.active ? "Desativar" : "Ativar"}
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <h3>Convites</h3>
      {invites
        .slice(-20)
        .reverse()
        .map((i) => (
          <p key={i.id}>
            {i.email} • {roleLabel(i.role)} •{" "}
            {i.revoked
              ? "Cancelado"
              : i.accepted
                ? "Aceito"
                : new Date(i.expires_at).getTime() < Date.now()
                  ? "Expirado"
                  : `Válido até ${new Date(i.expires_at).toLocaleDateString("pt-BR")}`}{" "}
            {!i.revoked && !i.accepted && (
              <button disabled={busy} onClick={() => revoke(i)}>
                Cancelar convite
              </button>
            )}
          </p>
        ))}
    </section>
  );
}
export function InviteAcceptance({
  client,
  token,
}: {
  client: any;
  token: string;
}) {
  const [email, setEmail] = useState(""),
    [password, setPassword] = useState(""),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false),
    [logged, setLogged] = useState(false);
  useEffect(() => {
    client.auth.getUser().then(({ data }: any) => setLogged(!!data.user));
    const { data } = client.auth.onAuthStateChange((_e: any, s: any) =>
      setLogged(!!s),
    );
    return () => data.subscription.unsubscribe();
  }, [client]);
  async function auth(create: boolean) {
    if (busy) return;
    setBusy(true);
    try {
      const r = create
        ? await client.auth.signUp({
            email,
            password,
            options: { emailRedirectTo: location.href },
          })
        : await client.auth.signInWithPassword({ email, password });
      if (r.error) throw r.error;
      setMessage(
        create
          ? "Confirme seu e-mail, volte a este link e entre para aceitar o convite."
          : "Acesso confirmado. Abrindo a operação…",
      );
      if(!create||r.data?.session)await completeInvite();
    } catch {
      setMessage(
        "Não foi possível entrar ou cadastrar. Confira e-mail e senha.",
      );
    } finally {
      setBusy(false);
    }
  }
  async function completeInvite(){
    const r=await client.rpc("ops_accept_invite",{token});
    if(r.error||!r.data?.scope_id)throw new Error('invite_not_accepted');
    location.assign(`/app?operation_scope=${encodeURIComponent(r.data.scope_id)}`);
  }
  async function accept() {
    if (busy) return;
    setBusy(true);
    try {
      await completeInvite();
    } catch {
      setMessage(
        "Convite inválido, expirado ou destinado a outro e-mail. Entre com o e-mail confirmado do convite.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="ops-panel ops-invite">
      <h1>Acesso à equipe</h1>
      <p>
        Entre com o e-mail que recebeu o convite. Este cadastro não cria outro
        estabelecimento.
      </p>
      {logged ? (
        <>
          <button disabled={busy} onClick={accept}>
            Aceitar convite e abrir operação
          </button>
          <button disabled={busy} onClick={() => client.auth.signOut()}>
            Entrar com outra conta
          </button>
        </>
      ) : (
        <>
          <label>
            E-mail
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </label>
          <label>
            Senha
            <input
              type="password"
              minLength={10}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </label>
          <div className="ops-actions">
            <button
              disabled={busy || !email || !password}
              onClick={() => auth(false)}
            >
              Entrar e acessar a operação
            </button>
            <button
              disabled={busy || !email || password.length < 10}
              onClick={() => auth(true)}
            >
              Criar minha conta
            </button>
          </div>
        </>
      )}
      <p role="status">{message}</p>
    </main>
  );
}
export function SupportBanner({client,app,scopeId,name}:{client:any;app:OperationApp;scopeId:string;name?:string}) {
 const[message,setMessage]=useState(''),[busy,setBusy]=useState(false);
 useEffect(()=>{let active=true;async function check(){try{const r=await client.rpc('ops_support_context',{a:app,s:scopeId});if(!active)return;if(r.error)setMessage('Não foi possível verificar a sessão de suporte.');else if(r.data!==true)location.assign('/admin/operacoes');}catch{if(active)setMessage('Sem conexão para verificar o suporte. As permissões continuam sendo verificadas pelo servidor.');}}
  void check();const timer=setInterval(()=>void check(),30000);return()=>{active=false;clearInterval(timer);};
 },[client,app,scopeId]);
 async function end(){if(busy)return;setBusy(true);setMessage('');try{const r=await client.rpc('ops_end_support',{a:app,s:scopeId});if(r.error)throw r.error;location.assign('/admin/operacoes');}catch{setMessage('Não foi possível encerrar. Tente novamente.');setBusy(false);}}
 async function renew(){if(busy)return;setBusy(true);setMessage('');try{const r=await client.rpc('ops_start_support',{a:app,s:scopeId,reason:'Continuidade da implantação e configuração da operação'});if(r.error||!r.data?.expires_at)throw new Error('unavailable');setMessage('Suporte renovado e registrado na auditoria.');}catch{setMessage('Não foi possível renovar o suporte. Verifique a conexão e sua sessão.');}finally{setBusy(false);}}
 return <aside className="ops-support" aria-label="Operação em suporte"><div><strong className="ops-support-name">Super Admin em operação • {name||'cliente selecionado'}</strong><small>Sessão temporária e auditada. Alterações serão aplicadas nesta empresa.</small></div><nav className="ops-support-nav" aria-label="Áreas da operação">{operationAreas.map(([id,label])=><a key={id} href={supportOperationUrl(app,scopeId,id,location.origin)}>{label}</a>)}</nav><a href="/admin/operacoes">Trocar cliente / plataforma</a><button disabled={busy} onClick={()=>void renew()}>Renovar suporte</button><button disabled={busy} onClick={()=>void end()}>Encerrar suporte</button>{message&&<span role="status">{message}</span>}</aside>;
}
