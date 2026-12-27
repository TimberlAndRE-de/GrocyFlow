import { defineEnvVars } from '@sveltejs/kit/env';
// Dynamic and private: a generic image is built without deployment secrets.
// Missing values are rejected by config() before any request is served.
const optional = { schema: (value: string | undefined) => value };
export const variables = defineEnvVars({
  GF_DATABASE_URL: optional,
  GF_IMAGE_DIR: optional,
  GF_POOL_MAX: optional,
  GF_MAIL_KEY_FILE: optional,
  GF_MAIL_CA_FILE: optional,
  GF_BACKUP_ROOT: optional,
  GF_BACKUP_CONFIG_FILE: optional,
  GF_BACKUP_ENABLED: optional,
  GF_BACKUP_TIME: optional,
  GROCY_URL: optional,
  GROCY_API_KEY: optional,
  GROCYFLOW_PASSWORD: optional,
  GROCYFLOW_SESSION_SECRET: optional,
  LOG_LEVEL: optional,
  GROCYFLOW_PRODUCT_DIAGNOSTICS: optional,
  GROCYFLOW_SHOPPING_LIST_ID: optional,
  GROCYFLOW_METADATA_SECRET: optional,
  GROCYFLOW_EXCLUSIVE_WRITER: optional,
  GROCYFLOW_TIMEZONE: optional,
});
