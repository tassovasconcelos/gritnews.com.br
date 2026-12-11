import {useState, type FormEvent} from 'react';
import {withOperationDeadline} from '@gritnews/operations';

export async function moveOrderTable(
  client: {rpc: (name: 'me_move_open_table', args: {
    scope_id: string;
    order_id: string;
    expected_label: string;
    destination: string;
  }) => PromiseLike<{data: unknown; error: unknown}>} | null,
  scope: string,
  order: {id: string; label: string},
  destination: string,
): Promise<string> {
  if (!client) throw new Error('offline');
  const {data, error} = await withOperationDeadline(client.rpc('me_move_open_table', {
    scope_id: scope,
    order_id: order.id,
    expected_label: order.label,
    destination,
  }));
  if (error) throw error;
  if (typeof data !== 'string') throw new Error('table_not_saved');
  return data;
}

export default function TableTransfer({label, disabled, onSave}: {
  label: string;
  disabled: boolean;
  onSave: (destination: string, expectedLabel: string) => Promise<boolean>;
}) {
  const [expectedLabel, setExpectedLabel] = useState('');
  const [destination, setDestination] = useState('');

  function cancel() {
    setExpectedLabel('');
    setDestination('');
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const table = destination.trim().replace(/^mesa\s+/i, '').trim();
    if (!disabled && table && await onSave(table, expectedLabel)) cancel();
  }

  if (!expectedLabel) {
    return <button type="button" className="me-secondary" disabled={disabled}
      onClick={() => setExpectedLabel(label)}>Trocar mesa</button>;
  }

  return <form className="me-mobile-form me-item-correction" onSubmit={submit}>
    <label>Mesa de destino
      <input autoFocus required maxLength={65} placeholder="Ex.: 04"
        value={destination} disabled={disabled} onChange={event => setDestination(event.target.value)}/>
    </label>
    <div className="me-quick-actions">
      <button type="submit" className="me-primary" disabled={disabled || !destination.trim()}>
        Confirmar troca
      </button>
      <button type="button" className="me-secondary" onClick={cancel}>Cancelar</button>
    </div>
  </form>;
}
