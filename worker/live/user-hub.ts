import { DurableObject, waitUntil } from "cloudflare:workers";
import type { LiveEvent } from "../../shared/types.ts";

/**
 * One per user. Holds the WebSockets of that user's open tabs and forwards events
 * to them. It stores nothing: the database is the truth, this only says "look again".
 */
export class UserHub extends DurableObject<Env> {
  override async fetch(): Promise<Response> {
    const { 0: client, 1: server } = new WebSocketPair();
    // Hibernation: idle sockets stay open without keeping this object in memory.
    this.ctx.acceptWebSocket(server);
    return new Response(null, { status: 101, webSocket: client });
  }

  publish(event: LiveEvent) {
    const message = JSON.stringify(event);
    for (const socket of this.ctx.getWebSockets()) socket.send(message);
  }
}

/** Sent after the response, and best effort: a failed push must never slow down or fail an order. */
export function publish(env: Env, userId: string, event: LiveEvent) {
  waitUntil(
    env.USER_HUB.getByName(userId)
      .publish(event)
      .catch((error: unknown) => console.error("live push failed", error)),
  );
}
