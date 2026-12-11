import { defineEnvVars } from '@sveltejs/kit/env';
// Dynamic and private: a generic image is built without deployment secrets.
// Missing values are rejected by config() before any request is served.
const optional = { schema: (value: string | undefined) => value };
export const variables = defineEnvVars({
  GROCY_URL: optional,
  GROCY_API_KEY: optional,
  GROCYFLOW_PASSWORD: optional,
  GROCYFLOW_SESSION_SECRET: optional,
  LOG_LEVEL: optional,
  GROCYFLOW_TIMEZONE: optional,
});
