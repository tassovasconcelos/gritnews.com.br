export type OperationRole = 'owner' | 'manager' | 'cashier' | 'attendant';
export type OperationScreen = 'dashboard' | 'sale' | 'orders' | 'products' | 'shopping' | 'customers' | 'users' | 'reports' | 'settings' | 'fiscal';

export function operationAccess(role: OperationRole, mode: string | null) {
  const manager = role === 'owner' || role === 'manager';
  const waiter = role === 'attendant' || mode === 'waiter';
  const screens: OperationScreen[] = waiter ? ['orders', 'sale']
    : mode === 'sales' ? ['sale', 'orders']
    : manager ? ['dashboard', 'sale', 'orders', 'products', 'shopping', 'customers', 'users', 'reports', 'fiscal', 'settings']
    : ['sale', 'orders', 'customers', 'fiscal'];
  return { waiter, manager, canSettle: !waiter && (manager || role === 'cashier'), screens };
}
