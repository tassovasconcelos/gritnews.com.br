# Client profiles and modules

Each client may use Bar, Artisan Production, Convenience or Hybrid as its suggested business profile. Selecting a profile proposes modules and per-role limits, all editable before saving by the proprietor or authorized support. Existing clients without configuration retain their previous behavior.

Modules: bar/orders, production/imported costing, shop/POS, cash, CRM and reports. The owner keeps configuration access; manager/cashier/attendant settings only restrict existing roles. A cashier cannot be granted production/cost access and an attendant cannot be granted cash or management. Backend module guards protect production, imported costing, planning/quality, shop, cash and mobile module APIs; configured order/item writes also check the relevant bar or shop module. Previous role/RLS restrictions remain in force. Feature selection is not a replacement for the underlying database data-permission model.

Settings → Perfil da operação e módulos; mobile manager → Mais. Rows are private and changes audited with optimistic revision checks. No employee identities, invitations, billing plans, stock or sales are generated when changing a profile.

A client awaiting owner identification may be prepared in private onboarding custody. Misrouted, unpromoted import drafts can be archived there as an intact source bundle while the destination owner is resolved. Custody is not an active tenant and provides no customer access link. Restoring the import to the final tenant must atomically update batch/row tenant scopes and preserve all source variants; no other client's owner is reused.
