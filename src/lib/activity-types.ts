export const activityActions: Record<string, string> = {
  'security.smtp.key.rotate': 'SMTP-Schlüssel gewechselt (Operator)',
  'admin.smtp.save': 'SMTP-Konfiguration gespeichert',
  'admin.smtp.verify': 'SMTP-Verbindung überprüft',
  'admin.smtp.test': 'Eigene SMTP-Testmail angefordert',
  'admin.smtp.enable': 'Regulären Mailversand freigegeben',
  'admin.smtp.pause': 'Regulären Mailversand pausiert',
  'admin.smtp.reactivate': 'Mailversand nach Restore reaktiviert',
  'system.planning': 'Automatischen Einkaufsbedarf abgeglichen',
  'security.password.change': 'Eigenes Passwort geändert',
  'security.session.revoke': 'Eigene Sitzung widerrufen',
  'security.admin.bootstrap': 'Administrator bereitgestellt (Operator)',
  'security.admin.recover': 'Administrator wiederhergestellt (Operator)',
  'inventory.purchase': 'Eingelagert',
  'inventory.consume': 'Verbraucht',
  'inventory.initial_balance': 'Anfangsbestand erfasst',
  'type.create': 'Produktart angelegt',
  'type.minimum': 'Mindestbestand geändert',
  'type.assign': 'Produktart zugeordnet',
  'shopping.demand': 'Einkaufsbedarf geändert',
  'shopping.text': 'Einkaufsartikel hinzugefügt',
  'shopping.check': 'Einkaufsstatus geändert',
  'shopping.finish': 'Einkauf abgeschlossen',
  'catalog.profile': 'Produkt bearbeitet',
  'catalog.rule': 'Zuordnungsregel angelegt',
  'catalog.image': 'Produktbild geändert',
  'batch.date': 'Haltbarkeitsdatum geändert',
  'master.type': 'Produktart bearbeitet',
  'master.category': 'Kategorie bearbeitet',
  'master.rule': 'Zuordnungsregel geändert',
  'preferences.set': 'Haushaltseinstellungen geändert',
  'admin.user.create': 'Benutzer angelegt',
  'admin.user.update': 'Benutzerkonto geändert',
  'admin.user.reset': 'Temporäres Passwort vergeben',
  'admin.user.revoke': 'Sitzungen widerrufen',
};
export type ActivityChange = {
  id: string;
  objectType: string;
  objectName: string;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
};
export type ActivityEntry = {
  id: string;
  source: 'event' | 'legacy';
  action: string;
  actorName: string;
  actorId?: string | null;
  actorKind: string;
  occurredAt: string;
  changes: ActivityChange[];
  changeCount: number;
};
export type ActivityPage = {
  items: ActivityEntry[];
  cursor: string | null;
  actors: Array<{ id: string; name: string }>;
};
