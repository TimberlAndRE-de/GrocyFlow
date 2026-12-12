declare global {
  namespace App {
    interface Locals {
      authenticated: boolean;
      sessionId: string;
    }
  }
}
export {};
