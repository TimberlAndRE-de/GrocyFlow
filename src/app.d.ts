declare global {
  namespace App {
    interface Locals {
      authenticated: boolean;
      sessionId: string;
      actor: import('./lib/server/auth-context').Actor | null;
      csrf: string;
    }
  }
}
export {};
