// Wrangler aliases AgentMail's optional `@x402/fetch` import to this stub.
// This project uses AgentMail API-key auth only and never enables x402 payments.
export function wrapFetchWithPayment(): never {
  throw new Error('AgentMail x402 payments are not enabled in this project.');
}

export class x402HTTPClient {
  constructor() {
    throw new Error('AgentMail x402 payments are not enabled in this project.');
  }
}
