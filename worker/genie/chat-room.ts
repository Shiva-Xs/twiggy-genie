import { DurableObject } from "cloudflare:workers";
import { app } from "../app.ts";
import { genie } from "./routes.ts";

const routes = genie(app.fetch);

/**
 * One per user. Runs Genie's side of the conversation. An agent turn needs 100 to
 * 300 ms of CPU; the free plan gives a Worker request 10 ms and a Durable Object 30 s.
 * The request arrives unchanged, so the routes identify the user from the token again.
 */
export class ChatRoom extends DurableObject<Env> {
  override fetch(request: Request) {
    return routes.fetch(request, this.env, this.ctx as unknown as ExecutionContext);
  }
}
