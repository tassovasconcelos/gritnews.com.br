import { useEffect, useMemo, useState } from 'react';
import {
  BarChart3,
  ExternalLink,
  Mail,
  Menu,
  X,
  RefreshCw,
  ShieldCheck,
  Store,
  Target,
  TimerReset,
  TrendingUp,
  UserRound,
} from 'lucide-react';
import { supabase } from './lib/supabase';
import { Brand } from './Brand';
import AdminUnifiedLeads from './AdminUnifiedLeads';
import {
  COMMERCIAL_EMAIL,
  COMMERCIAL_WHATSAPP,
  FIRST_CONTACT_SLA_MINUTES,
  GRIT_PRODUCTS,
} from './gritCommercial';
import './admin.css';
import './admin-workspace.css';
import './grit-dashboard.css';
import {
  inferProduct as identify,
  type ProductKey as AppKey,
} from './gritCommercial';

type Lead = {
  id: string;
  name?: string;
  business_name?: string;
  whatsapp?: string;
  email?: string;
  status?: string;
  source?: string;
  campaign?: string;
  product?: string;
  created_at?: string;
  owner_email?: string;
  priority?: string;
  next_action?: string;
  next_action_at?: string;
  potential_value?: number | null;
  notes?: string;
  score?: number;
  first_contact_at?: string;
  last_contact_at?: string;
  lost_reason?: string;
};
type ProductKey = 'all' | AppKey;
const queues = {
  all: 'Todas as oportunidades',
  sla: 'Primeiro contato atrasado',
  owner: 'Sem responsável',
  late: 'Retornos vencidos',
  closing: 'Propostas e testes',
};
type Queue = keyof typeof queues;
const money = (n: number) =>
  new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(
    n,
  );
const digits = (v?: string) => String(v || '').replace(/\D/g, '');
function inferProduct(l: Lead) {
  return identify(l.product);
}
function productName(l: Lead) {
  return GRIT_PRODUCTS.find((p) => p.key === inferProduct(l))?.name || 'GRIT';
}
function whatsappUrl(l?: Lead) {
  const phone = digits(l?.whatsapp) || COMMERCIAL_WHATSAPP;
  const first = (l?.name || '').trim().split(' ')[0] || 'Olá';
  const app = l ? productName(l) : 'soluções GRIT';
  const text = l
    ? `${first}, tudo bem? Aqui é da GRIT Soluções. Recebemos seu interesse no ${app} e quero entender rapidamente sua operação para te mostrar como podemos simplificar o controle e ajudar no crescimento. Podemos falar por aqui?`
    : 'Olá! Quero falar com a equipe comercial da GRIT sobre as soluções e aplicativos.';
  return `https://wa.me/${phone}?text=${encodeURIComponent(text)}`;
}
function emailUrl(l?: Lead) {
  const to = l?.email || COMMERCIAL_EMAIL;
  const app = l ? productName(l) : 'GRIT Soluções';
  const subject = l
    ? `GRIT | ${app} — vamos entender sua operação`
    : 'Contato comercial | GRIT Soluções';
  const body = l
    ? `${l.name || 'Olá'},\n\nRecebemos seu interesse no ${app}. Queremos entender sua rotina e mostrar como a solução pode ajudar sua operação.\n\nEquipe Comercial GRIT\n${COMMERCIAL_EMAIL}`
    : 'Olá, equipe GRIT.\n\nQuero conhecer melhor as soluções comerciais.';
  return `mailto:${to}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}
export default function GritAppsAdmin() {
  const [session, setSession] = useState<any>(null);
  const [allowed, setAllowed] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState<'overview' | 'commercial'>('overview');
  const [leads, setLeads] = useState<Lead[]>([]);
  const [espClients, setEspClients] = useState<any[]>([]);
  const [espSubs, setEspSubs] = useState<any[]>([]);
  const [srpOrgs, setSrpOrgs] = useState<any[]>([]);
  const [srpAccess, setSrpAccess] = useState<any[]>([]);
  const [product, setProduct] = useState<ProductKey>('meu-espetinho');
  const [query, setQuery] = useState('');
  const [menu, setMenu] = useState(false);
  const [queue, setQueue] = useState<Queue>('all');
  const [days, setDays] = useState(0);
  const [updated, setUpdated] = useState<number>();
  const [warning, setWarning] = useState('');
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30000);
    const close = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenu(false);
    };
    window.addEventListener('keydown', close);
    return () => {
      clearInterval(timer);
      window.removeEventListener('keydown', close);
    };
  }, []);
  function navigate(next: 'overview' | 'commercial', filter: Queue = 'all') {
    setQueue(filter);
    setMenu(false);
    setView(next);
    window.scrollTo(0, 0);
  }
  async function refresh() {
    const client = supabase;
    if (!client) return;
    setBusy(true);
    try {
      const [l, t, s, so, sa] = await Promise.all([
        client
          .from('leads')
          .select('*')
          .order('created_at', { ascending: false })
          .limit(1000),
        client.from('tenants').select('id').limit(1000),
        client.from('subscriptions').select('tenant_id,status').limit(1000),
        client.from('srp_organizations').select('id').limit(1000),
        client.from('srp_access_control').select('access_mode').limit(1000),
      ]);
      if (l.error || !l.data) throw new Error();
      setLeads(l.data as Lead[]);
      const partial = [t, s, so, sa].some((r) => r.error || !r.data);
      setEspClients(t.data || []);
      setEspSubs(s.data || []);
      setSrpOrgs(so.data || []);
      setSrpAccess(sa.data || []);
      setBaseReady(!partial);
      setWarning(
        [
          partial ? 'Base de clientes indisponível.' : '',
          [l, t, s, so, sa].some((r) => r.data?.length === 1000)
            ? 'Limite de 1.000 registros por fonte atingido. Os totais podem ser parciais.'
            : '',
        ]
          .filter(Boolean)
          .join(' '),
      );
      const stamp = Date.now();
      setUpdated(stamp);
      setNow(stamp);
    } catch {
      setWarning(
        'Falha na atualização. Verifique a conexão e tente novamente.',
      );
    } finally {
      setBusy(false);
    }
  }
  const [baseReady, setBaseReady] = useState(false);
  useEffect(() => {
    const client = supabase;
    if (!client) {
      setAllowed(false);
      return;
    }
    client.auth.getSession().then(async ({ data }) => {
      setSession(data.session);
      if (!data.session) {
        setAllowed(false);
        return;
      }
      const { data: a } = await client
        .from('admin_users')
        .select('role,active')
        .eq('user_id', data.session.user.id)
        .maybeSingle();
      const ok = Boolean(
        a?.active &&
        ['superadmin', 'owner', 'admin'].includes(
          String(a.role || '').toLowerCase(),
        ),
      );
      setAllowed(ok);
      if (ok) await refresh();
    });
  }, []);
  const matching = useMemo(
    () =>
      leads
        .filter(
          (l) =>
            !days || Date.parse(l.created_at || '') >= now - days * 86400000,
        )
        .filter((l) =>
          [
            l.name,
            l.business_name,
            l.whatsapp,
            l.email,
            l.owner_email,
            l.campaign,
            l.source,
          ]
            .join(' ')
            .toLowerCase()
            .includes(query.trim().toLowerCase()),
        ),
    [leads, days, now, query],
  );
  const scoped = matching.filter(
    (l) => product === 'all' || inferProduct(l) === product,
  );
  const counts = Object.fromEntries(
    GRIT_PRODUCTS.map((p) => [
      p.key,
      matching.filter((l) => inferProduct(l) === p.key).length,
    ]),
  );
  const open = scoped.filter((l) => !['won', 'lost'].includes(l.status || ''));
  const won = scoped.filter((l) => l.status === 'won');
  const proposals = scoped.filter((l) => l.status === 'proposal');
  const trials = scoped.filter((l) => l.status === 'trial');
  const pipeline = open.reduce((s, l) => s + Number(l.potential_value || 0), 0);
  const forecast =
    proposals.reduce((s, l) => s + Number(l.potential_value || 0) * 0.7, 0) +
    trials.reduce((s, l) => s + Number(l.potential_value || 0) * 0.4, 0);
  const groups = {
    all: scoped,
    sla: open.filter(
      (l) =>
        !l.first_contact_at &&
        now - Date.parse(l.created_at || '') >
          FIRST_CONTACT_SLA_MINUTES * 60000,
    ),
    owner: open.filter((l) => !l.owner_email),
    late: open.filter((l) => Date.parse(l.next_action_at || '') < now),
    closing: [...proposals, ...trials],
  };
  const conversion = scoped.length ? (won.length / scoped.length) * 100 : 0;
  const owners = useMemo(
    () =>
      Object.entries(
        scoped.reduce((acc: any, l) => {
          const k = l.owner_email || 'Sem responsável';
          acc[k] ??= { total: 0, won: 0, pipeline: 0 };
          acc[k].total++;
          if (l.status === 'won') acc[k].won++;
          if (!['won', 'lost'].includes(l.status || ''))
            acc[k].pipeline += Number(l.potential_value || 0);
          return acc;
        }, {}),
      )
        .sort(
          (a: any, b: any) =>
            b[1].won - a[1].won || b[1].pipeline - a[1].pipeline,
        )
        .slice(0, 8) as any[],
    [scoped],
  );
  const srpActive = srpAccess.filter((a) => a.access_mode === 'active').length;
  const espActive = new Set(
    espSubs
      .filter((s) => s.status === 'active' && s.tenant_id)
      .map((s) => s.tenant_id),
  ).size;
  const esp = product === 'all' || product === 'meu-espetinho',
    srp = product === 'all' || product === 'sr-padeiro';
  const totalClients =
    (esp ? espClients.length : 0) + (srp ? srpOrgs.length : 0);
  const baseMrr = (esp ? espActive * 89 : 0) + (srp ? srpActive * 99 : 0);
  const hasBase = baseReady && (esp || srp);
  if (!session)
    return (
      <div className="admin-login">
        <div className="admin-login-card">
          <ShieldCheck size={36} />
          <h1>GRIT Control Center</h1>
          <p>Entre pelo gerenciador para acessar a central.</p>
          <a href="/admin">Abrir gerenciador</a>
        </div>
      </div>
    );
  if (allowed === false)
    return (
      <div className="admin-login">
        <div className="admin-login-card">
          <ShieldCheck size={36} />
          <h1>Acesso protegido</h1>
          <p>Esta central exige perfil administrativo ativo.</p>
          <small>{session?.user?.email}</small>
        </div>
      </div>
    );
  if (allowed === null)
    return <div className="admin-loading">Validando acesso...</div>;
  return (
    <div className="admin-shell admin-workspace grit-dashboard">
      {menu && (
        <button
          className="admin-nav-overlay"
          aria-label="Fechar navegação"
          onClick={() => setMenu(false)}
        />
      )}
      <aside className={'admin-sidebar' + (menu ? ' open' : '')}>
        <div className="admin-sidebar-top">
          <div className="admin-logo brand-admin">
            <Brand light />
          </div>
          <button
            className="admin-nav-close"
            aria-label="Fechar menu"
            onClick={() => setMenu(false)}
          >
            <X />
          </button>
        </div>
        <span className="admin-context">GRIT CONTROL CENTER</span>
        <nav>
          <button
            className={`admin-nav-item ${view === 'overview' ? 'active' : ''}`}
            onClick={() => navigate('overview')}
          >
            <BarChart3 />
            <span>Visão executiva</span>
          </button>
          <button
            className={`admin-nav-item ${view === 'commercial' ? 'active' : ''}`}
            onClick={() => navigate('commercial')}
          >
            <Target />
            <span>Gestão Comercial</span>
          </button>
          <a className="admin-nav-item" href="/admin/operacoes">
            <Store />
            <span>Operações dos clientes</span>
          </a>
          <a className="admin-nav-item" href="/admin/operacoes#novo-cliente"><UserRound /><span>Novo cliente</span></a>
          <a className="admin-nav-item" href="/admin/apps/security">
            <ShieldCheck />
            <span>Segurança e operação</span>
          </a>
          <a className="admin-nav-item" href="/admin/apps/leads">
            <Target />
            <span>Leads e oportunidades</span>
          </a>
          <a className="admin-nav-item" href="/admin">
            <Store />
            <span>Meu Espetinho Admin</span>
          </a>
          <a className="admin-nav-item" href={`mailto:${COMMERCIAL_EMAIL}`}>
            <Mail />
            <span>E-mail comercial</span>
          </a>
        </nav>
        <div className="admin-sidebar-health">
          <span>Operação protegida</span>
          <strong>SLA {FIRST_CONTACT_SLA_MINUTES} min</strong>
          <small>{session.user.email}</small>
        </div>
      </aside>
      <main>
        <header className="admin-main-header">
          <button
            className="admin-menu-button"
            aria-label="Abrir menu"
            aria-expanded={menu}
            onClick={() => setMenu(true)}
          >
            <Menu />
          </button>
          <div>
            <small>GRIT SOLUÇÕES</small>
            <h1>
              {view === 'overview' ? 'Visão executiva' : 'Gestão Comercial'}
            </h1>
            <p>
              {view === 'overview'
                ? 'Receita, clientes, pipeline e risco operacional em uma única visão.'
                : 'Fila priorizada, SLA, responsáveis, follow-ups e conversão.'}
            </p>
          </div>
          <button disabled={busy} onClick={refresh}>
            <RefreshCw className={busy ? 'spin' : ''} /> Atualizar
          </button>
        </header>
        <div className="admin-screen-stack">
          <section className="grit-filters">
            <label>
              Produto
              <select
                value={product}
                onChange={(e) => setProduct(e.target.value as ProductKey)}
              >
                <option value="all">Todos os produtos</option>
                {GRIT_PRODUCTS.map((p) => (
                  <option key={p.key} value={p.key}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Entrada dos leads
              <select
                value={days}
                onChange={(e) => setDays(Number(e.target.value))}
              >
                <option value={0}>Todo o histórico</option>
                {[7, 30, 90].map((n) => (
                  <option key={n} value={n}>
                    Últimos {n} dias
                  </option>
                ))}
              </select>
            </label>
            <label>
              Buscar na carteira
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Empresa, contato, origem ou responsável"
              />
            </label>
            <button
              onClick={() => {
                setDays(0);
                setQuery('');
                setQueue('all');
                setProduct('meu-espetinho');
              }}
            >
              Redefinir
            </button>
          </section>
          <div role="status">
            {busy
              ? 'Atualizando…'
              : updated
                ? 'Última carga bem-sucedida em ' +
                  new Date(updated).toLocaleString('pt-BR')
                : ''}
          </div>
          {warning && (
            <div className="grit-warning" role="alert">
              {warning}
            </div>
          )}
          {updated &&
            (view === 'overview' ? (
              <>
                <section className="admin-metrics">
                  <article>
                    <span>Leads selecionados</span>
                    <strong>{scoped.length}</strong>
                    <small>{open.length} em aberto</small>
                  </article>
                  <article>
                    <span>Pipeline aberto</span>
                    <strong>{money(pipeline)}</strong>
                    <small>{open.length} oportunidades</small>
                  </article>
                  <article>
                    <span>Previsão ponderada</span>
                    <strong>{money(forecast)}</strong>
                    <small>trial 40% • proposta 70%</small>
                  </article>
                  <article>
                    <span>Conversão</span>
                    <strong>{conversion.toFixed(1)}%</strong>
                    <small>
                      {won.length} ganhos em {scoped.length} leads
                    </small>
                  </article>
                </section>
                <section className="grit-actions" aria-label="Filas comerciais">
                  {(['sla', 'late', 'owner', 'closing'] as const).map(
                    (key, i) => {
                      const Icon = [
                        TimerReset,
                        RefreshCw,
                        UserRound,
                        TrendingUp,
                      ][i];
                      return (
                        <button
                          key={key}
                          onClick={() => navigate('commercial', key)}
                        >
                          <Icon size={18} />
                          <span>{queues[key]}</span>
                          <strong>{groups[key].length}</strong>
                          <small>
                            {key === 'sla'
                              ? FIRST_CONTACT_SLA_MINUTES + ' min · '
                              : ''}
                            Ver fila →
                          </small>
                        </button>
                      );
                    },
                  )}
                </section>
                <section className="admin-panel">
                  <div className="panel-title">
                    <div>
                      <small>FUNIL COMERCIAL</small>
                      <h2>Leads por etapa</h2>
                    </div>
                  </div>
                  {scoped.length ? (
                    Object.entries({
                      new: 'Novos',
                      contacted: 'Contatados',
                      qualified: 'Qualificados',
                      demo: 'Demonstração',
                      trial: 'Em teste',
                      proposal: 'Propostas',
                      won: 'Ganhos',
                      lost: 'Perdidos',
                      other: 'Outras etapas',
                    }).map(([stage, label]) => {
                      const n = scoped.filter((l) =>
                        stage === 'other'
                          ? ![
                              'new',
                              'contacted',
                              'qualified',
                              'demo',
                              'trial',
                              'proposal',
                              'won',
                              'lost',
                            ].includes(l.status || 'new')
                          : (l.status || 'new') === stage,
                      ).length;
                      return n > 0 ? (
                        <div className="grit-stage" key={stage}>
                          <span>{label}</span>
                          <progress value={n} max={scoped.length} />
                          <b>{n}</b>
                        </div>
                      ) : null;
                    })
                  ) : (
                    <p>Nenhum lead corresponde aos filtros.</p>
                  )}
                </section>
                <section className="admin-panel">
                  <div className="panel-title">
                    <div>
                      <small>PERFORMANCE COMERCIAL</small>
                      <h2>Ranking por responsável</h2>
                      <p>
                        Visão objetiva de carteira, ganhos e pipeline aberto.
                      </p>
                    </div>
                  </div>
                  <div style={{ overflowX: 'auto' }}>
                    <table className="admin-table">
                      <thead>
                        <tr>
                          <th>Responsável</th>
                          <th>Oportunidades</th>
                          <th>Ganhos</th>
                          <th>Pipeline aberto</th>
                        </tr>
                      </thead>
                      <tbody>
                        {owners.map(([owner, m]: any) => (
                          <tr key={owner}>
                            <td>{owner}</td>
                            <td>{m.total}</td>
                            <td>{m.won}</td>
                            <td>{money(m.pipeline)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
                <section className="admin-panel">
                  <div className="panel-title">
                    <div>
                      <small>ECOSSISTEMA</small>
                      <h2>Produtos GRIT</h2>
                    </div>
                  </div>
                  <div className="admin-grid">
                    {GRIT_PRODUCTS.map((p) => (
                      <article className="admin-panel" key={p.key}>
                        <small>
                          {p.status === 'operational'
                            ? 'OPERACIONAL'
                            : p.status === 'staging'
                              ? 'HOMOLOGAÇÃO'
                              : 'PLANEJADO'}
                        </small>
                        <h2>{p.name}</h2>
                        <p>{counts[p.key] || 0} lead(s)</p>
                        <div
                          style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}
                        >
                          <button
                            onClick={() => {
                              setProduct(p.key as ProductKey);
                              navigate('commercial');
                            }}
                          >
                            Gerenciar funil
                          </button>
                          {p.domain && (
                            <a href={p.domain} target="_blank" rel="noreferrer">
                              <ExternalLink size={15} /> Abrir app
                            </a>
                          )}
                        </div>
                      </article>
                    ))}
                  </div>
                </section>{' '}
                {hasBase && (
                  <section className="admin-panel">
                    <small>BASE ATUAL · SOMENTE FILTRO DE PRODUTO</small>
                    <h2>
                      {totalClients} cadastros · {money(baseMrr)} por mês
                      estimados
                    </h2>
                    <p>
                      {esp && (
                        <>
                          Meu Espetinho — {espActive} empresas com assinatura
                          ativa × R$ 89.{' '}
                        </>
                      )}
                      {srp && (
                        <>Sr. Padeiro — {srpActive} acessos ativos × R$ 99. </>
                      )}
                      Valores de referência, sem conciliação de pagamentos.
                    </p>
                  </section>
                )}
              </>
            ) : (
              <>
                <section className="grit-filters">
                  <label>
                    Fila comercial
                    <select
                      value={queue}
                      onChange={(e) => setQueue(e.target.value as Queue)}
                    >
                      {Object.entries(queues).map(([k, label]) => (
                        <option key={k} value={k}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button onClick={() => navigate('overview')}>
                    Voltar à visão executiva
                  </button>
                </section>
                <AdminUnifiedLeads
                  leads={groups[queue]}
                  onRefresh={refresh}
                  productName={productName}
                  whatsappUrl={whatsappUrl}
                  emailUrl={emailUrl}
                />
              </>
            ))}
        </div>
      </main>
    </div>
  );
}
