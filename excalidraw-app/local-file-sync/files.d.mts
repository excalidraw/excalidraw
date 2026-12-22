import type { IncomingMessage, ServerResponse } from "node:http";
export function canvasApi(
  req: IncomingMessage,
  res: ServerResponse,
  app: { port: number },
  url: URL,
  storage: string,
): Promise<void>;
