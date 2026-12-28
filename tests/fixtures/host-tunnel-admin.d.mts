export function settings(): Record<string, string> & {
  GATEWAY_ADMIN_HOST: string;
};
export function signer(config: Record<string, string>): {
  jwk: Record<string, unknown>;
  assertion(): string;
};
export function keyService(keys: Record<string, unknown>[]): Promise<{
  port: number;
  close(): Promise<void>;
}>;
export function transportEnvironment(service: { port: number }): Record<string, string>;
export function edgeRequest(options: {
  port: number;
  ca: Buffer;
  method: string;
  target: string;
  headers: string[][];
  body: string;
}): Promise<{ status: number; body: string }>;
