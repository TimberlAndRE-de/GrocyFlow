export type MasterType = {
  id: string;
  name: string;
  version: string;
  unit_id: string;
  unit: string;
  code: string;
  dimension: string;
  minimum: string;
  category_id: string | null;
  icon: string;
  aliases: string[];
  off_tags: string[];
  excludes: string[];
  catalog_key: string | null;
  product_count: string;
};
export type Category = {
  id: string;
  name: string;
  position: number;
  version: string;
};
export type Preferences = {
  version: string;
  value: Partial<import('./personal-settings.js').PersonalSettings> & {
    due: boolean;
    leadDays: number;
    off: boolean;
    minimum: boolean;
    backupSuccess: boolean;
    backupFailure: boolean;
    toasts: 'all' | 'relevant' | 'bell';
    shoppingView: 'tiles' | 'list';
  };
};
export type Notification = {
  id: string;
  kind: string;
  severity: string;
  title: string;
  target: Record<string, string>;
  created_at: string;
  seen_at: string | null;
  occurrences: number;
  active: boolean;
};
export type ExperienceData = {
  master: {
    categories: Category[];
    types: MasterType[];
    rules: Array<{
      id: string;
      type_id: string;
      conditions: { term: string; exclude: string[] };
      confirmed: boolean;
      enabled: boolean;
      version: string;
    }>;
    conflicts: Array<{ key: string; ids: string[] }>;
  };
  preferences: Preferences;
  notifications: Notification[];
  about: {
    name: string;
    version: string;
    commit: string;
    repository: string;
    releaseNotes: string;
    recovery: string;
    schemaVersion: number;
  };
};
