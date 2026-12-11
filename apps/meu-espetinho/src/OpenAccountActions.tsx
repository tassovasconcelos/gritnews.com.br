import {useRef, useState, type FormEvent} from 'react';
import {withOperationDeadline} from '@gritnews/operations';

export type OpenAccountChange = {label: string} | {reason: string};

export async function changeOpenAccount(
  client: {rpc: (name: 'me_change_open_account', args: {
    scope_id: string;
    account_id: string;
    expected_label: string;
    new_label: string | null;
    cancellation_reason: string | null;
  }) => PromiseLike<{data: unknown; error: unknown}>} | null,
  scope: string,
  orderId: string,
  expectedLabel: string,
  change: OpenAccountChange,
): Promise<string> {
  if (!client) throw new Error('offline');
  const {data, error} = await withOperationDeadline(client.rpc('me_change_open_account', {
    scope_id: scope,
    account_id: orderId,
    expected_label: expectedLabel,
    new_label: 'label' in change ? change.label : null,
    cancellation_reason: 'reason' in change ? change.reason : null,
  }));
  if (error) throw error;
  if (typeof data !== 'string') throw new Error('account_not_saved');
  return data;
}

export default function OpenAccountActions({label, disabled, canRename, hasPayments, onSave}: {
  label: string;
  disabled: boolean;
  canRename: boolean;
  hasPayments: boolean;
  onSave: (expectedLabel: string, change: OpenAccountChange) => Promise<boolean>;
}) {
  const [form, setForm] = useState<{action: 'rename' | 'cancel'; expectedLabel: string; value: string} | null>(null);
  const [saving, setSaving] = useState(false);
  const lock = useRef(false);

  function open(action: 'rename' | 'cancel') {
    setForm({action, expectedLabel: label, value: action === 'rename' ? label : ''});
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!form || disabled || lock.current) return;
    const value = form.value.trim();
    const cancelling = form.action === 'cancel';
    if (cancelling ? hasPayments || value.length < 3 : !canRename || !value) return;
    lock.current = true;
    setSaving(true);
    try {
      if (await onSave(form.expectedLabel, cancelling ? {reason: value} : {label: value})) setForm(null);
    } finally {
      lock.current = false;
      setSaving(false);
    }
  }

  if (!form) return <div className="me-quick-actions">
    {canRename && <button type="button" className="me-secondary" disabled={disabled} onClick={() => open('rename')}>Editar nome da conta</button>}
    <button type="button" className="me-secondary" disabled={disabled || hasPayments} onClick={() => open('cancel')}>Cancelar conta</button>
    {hasPayments && <small>Esta conta tem recebimento registrado.</small>}
  </div>;

  const cancelling = form.action === 'cancel';
  const unavailable = disabled || saving || (cancelling ? hasPayments : !canRename);
  return <form className="me-mobile-form me-item-correction" onSubmit={submit}>
    {cancelling && <p>Cancelar {form.expectedLabel} libera a mesa ou comanda e registra o motivo no histórico.</p>}
    <label>{cancelling ? 'Motivo do cancelamento' : 'Nome da conta'}
      <input autoFocus required minLength={cancelling ? 3 : 1} maxLength={cancelling ? 500 : 120}
        disabled={unavailable} value={form.value}
        onChange={event => setForm({...form, value: event.target.value})}/>
    </label>
    <div className="me-quick-actions">
      <button type="submit" className="me-primary" disabled={unavailable || form.value.trim().length < (cancelling ? 3 : 1)}>
        {cancelling ? 'Confirmar cancelamento' : 'Salvar nome'}
      </button>
      <button type="button" className="me-secondary" disabled={saving} onClick={() => setForm(null)}>Voltar</button>
    </div>
  </form>;
}
