import {createClient} from 'npm:@supabase/supabase-js@2.57.0';
import {requestMarketResearch} from '../b2g-market-search.mjs';
import {productCorrespondence} from '../b2g-discovery.mjs';

const products = ['bolsa para colostomia', 'cateter uretral hidrofílico'];
const offsetDay = (now: Date, days: number) => new Date(+now + days * 86400000);
const iso = (d: Date) => d.toISOString().slice(0, 10);

type RecordData = Record<string, any>;
const api = 'https://pncp.gov.br/api/pncp/v1/orgaos/';
const asNumber = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? value : null;
const officialList = async (url: string) => {
  const response = await fetch(url, {signal: AbortSignal.timeout(4500), redirect: 'error', headers: {Accept: 'application/json'}});
  if (response.status === 204) return [];
  if (!response.ok) throw Error('pncp_detail_unavailable');
  const data = await response.json();
  if (!Array.isArray(data)) throw Error('pncp_invalid_detail');
  return data;
};

async function inspectPurchase(row: RecordData, source: string, now: Date, stats: {items_checked: number; detail_failures: number; documents_checked: number}) {
  const id = String(row.numeroControlePNCP ?? '');
  const parts = /^(\d{14})-1-(\d+)\/(\d{4})$/.exec(id);
  const closesAt = String(row.dataEncerramentoProposta ?? '');
  if (!parts || !/^\d{4}-\d{2}-\d{2}T/.test(closesAt)) return [];
  const deadline = /Z$|[+-]\d\d:\d\d$/.test(closesAt) ? closesAt : closesAt + '-03:00';
  if (!(Date.parse(deadline) > +now)) return [];
  const description = String(row.objetoCompra ?? '');
  const objectMatches = products.filter(product => productCorrespondence({description}, product).matches);
  const purchase = api + parts[1] + '/compras/' + parts[3] + '/' + Number(parts[2]);
  const itemSource = purchase + '/itens';
  let items: RecordData[] = [];
  let itemStatus = 'checked';
  try {
    items = await officialList(itemSource);
    stats.items_checked++;
  } catch {
    itemStatus = 'unavailable';
    stats.detail_failures++;
  }
  const matches = products.map(product => {
    const matchedItems = items.map(item => ({
      item, evidence: productCorrespondence({description: String(item.descricao ?? '')}, product),
    })).filter(({evidence}) => evidence.matches || evidence.candidate === true);
    return {product, items: matchedItems, confirmed: matchedItems.some(({evidence}) => evidence.matches)};
  })
    .filter(match => match.items.length || objectMatches.includes(match.product));
  if (!matches.length) return [];
  const documentsSource = purchase + '/arquivos';
  let documents: RecordData[] = [];
  let documentStatus = 'listed';
  try {
    documents = (await officialList(documentsSource)).slice(0, 25).map(document => ({
      title: String(document.titulo ?? '').slice(0, 250),
      type: document.tipoDocumentoNome ?? null,
      published_at: document.dataPublicacaoPncp ?? null,
      url: Number.isSafeInteger(document.sequencialDocumento) ? documentsSource + '/' + document.sequencialDocumento : null,
    }));
    stats.documents_checked++;
  } catch {
    documentStatus = 'unavailable';
    stats.detail_failures++;
  }
  return matches.map(match => ({
    control_id: id, product: match.product, closes_at: deadline, payload: {
      description, source, url: `https://pncp.gov.br/app/editais/${parts[1]}/${parts[3]}/${Number(parts[2])}`,
      opening_at: row.dataAberturaProposta ?? null, buyer: row.orgaoEntidade?.razaoSocial ?? null,
      city: row.unidadeOrgao?.municipioNome ?? null, state: row.unidadeOrgao?.ufSigla ?? null,
      item_status: itemStatus, item_source: itemSource, documents_status: documentStatus, documents,
      evidence_level: match.confirmed ? 'official_item' : match.items.length ? 'technical_candidate' : 'published_object',
      purchase_number: row.numeroCompra ?? null, process: row.processo ?? null,
      purchase_status: row.situacaoCompraNome ?? null,
      matching_item_count: match.items.length,
      items: match.items.slice(0, 30).map(({item, evidence}) => ({
        number: item.numeroItem ?? null, description: String(item.descricao ?? '').slice(0, 1500),
        quantity: asNumber(item.quantidade), unit: item.unidadeMedida ?? null,
        estimated_unit_price: asNumber(item.valorUnitarioEstimado),
        estimated_total: asNumber(item.valorTotal) ?? (asNumber(item.quantidade) !== null && asNumber(item.valorUnitarioEstimado) !== null
          ? item.quantidade * item.valorUnitarioEstimado : null),
        evidence_status: evidence.matches ? 'matched' : 'technical_candidate',
        technical_pending: evidence.technical_pending || [],
        evidence_note: evidence.note ?? null,
      })),
      checked_at: now.toISOString(),
    },
  }));
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response(null, {status: 405});
  const token = req.headers.get('x-iris-token');
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return new Response(null, {status: 401});
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {auth: {persistSession: false}});
  const auth = await db.rpc('cip_iris_worker_authorized', {p_token: token});
  if (auth.error || auth.data !== true) return new Response(null, {status: 401});

  try {
    const now = new Date();
    const mode = new URL(req.url).searchParams.get('mode');
    if (mode === 'market') {
      const product = products[Number(new URL(req.url).searchParams.get('product'))];
      if (!product) return Response.json({error: 'invalid_product'}, {status: 400});
      const start = new Date(now);
      start.setUTCFullYear(start.getUTCFullYear() - 1);
      const deadline = AbortSignal.timeout(100000);
      const data = await requestMarketResearch(
        {action: 'discover_market', product, start: iso(start), end: iso(now)},
        {fetcher: (input: RequestInfo | URL, init?: RequestInit) => fetch(input, {...init, signal: init?.signal ? AbortSignal.any([deadline, init.signal]) : deadline})},
      );
      if (!data.coverage.some((entry: {pages: number}) => entry.pages > 0)) throw Error('market_source_unavailable');
      const saved = await db.from('cip_iris_market_daily').upsert({product, day: iso(now), payload: data});
      if (saved.error) throw Error('market_save_failed');
      return Response.json({mode, product, partial: data.partial, matched: data.matched});
    }
    if (mode !== 'pncp') return Response.json({error: 'invalid_mode'}, {status: 400});
    const state = await db.from('cip_iris_scan_state').select('next_page,horizon,coverage').eq('source', 'pncp').maybeSingle();
    if (state.error) throw Error('state_unavailable');
    const today = iso(now);
    const horizon = state.data?.horizon && state.data.horizon >= today ? state.data.horizon : iso(offsetDay(now, 30));
    const page = horizon === state.data?.horizon ? state.data.next_page : 1;
    const query = new URLSearchParams({dataFinal: horizon.replaceAll('-', ''), codigoModalidadeContratacao: '6', pagina: String(page), tamanhoPagina: '50'});
    const source = 'https://pncp.gov.br/api/consulta/v1/contratacoes/proposta?' + query;
    const response = await fetch(source, {signal: AbortSignal.timeout(12000), redirect: 'error', headers: {Accept: 'application/json'}});
    if (!response.ok) throw Error('pncp_unavailable');
    const data = response.status === 204 ? {data: [], totalPaginas: 0} : await response.json();
    if (!Array.isArray(data.data) || !Number.isSafeInteger(data.totalPaginas)) throw Error('pncp_invalid_response');

    const stats = {items_checked: 0, detail_failures: 0, documents_checked: 0};
    const alerts: Awaited<ReturnType<typeof inspectPurchase>> = [];
    let cursor = 0;
    await Promise.all(Array.from({length: Math.min(10, data.data.length)}, async () => {
      while (cursor < data.data.length) {
        const row = data.data[cursor++];
        alerts.push(...await inspectPurchase(row, source, now, stats));
      }
    }));

    if (alerts.length) {
      const rows = [...new Map(alerts.map(row => [JSON.stringify([row.control_id, row.product]), row])).values()];
      const saved = await db.from('cip_iris_opportunities').upsert(rows);
      if (saved.error) throw Error('alerts_save_failed');
    }
    const finished = page >= data.totalPaginas;
    const previous = page === 1 ? null : state.data?.coverage;
    const coverage = {
      source, modality: 'Pregão eletrônico', horizon, page, total_pages: data.totalPaginas,
      reported_total: asNumber(data.totalRegistros), checked_at: now.toISOString(),
      processes_read: (previous?.processes_read ?? 0) + data.data.length,
      items_checked: (previous?.items_checked ?? 0) + stats.items_checked,
      detail_failures: (previous?.detail_failures ?? 0) + stats.detail_failures,
      measurement_start_page: previous?.measurement_start_page ?? page,
    };
    const saved = await db.from('cip_iris_scan_state').upsert({
      coverage,
      source: 'pncp', next_page: finished ? 1 : page + 1,
      horizon: finished ? iso(offsetDay(now, 30)) : horizon, checked_at: now.toISOString(),
    });
    if (saved.error) throw Error('checkpoint_save_failed');
    return Response.json({mode, page, total_pages: data.totalPaginas, alerts: alerts.length, ...stats});
  } catch (error) {
    console.error('iris_worker', error instanceof Error ? error.message : 'unknown_error');
    return Response.json({error: 'collection_failed'}, {status: 502});
  }
});
