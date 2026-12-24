import { app } from "./app.ts";
import { deleteExpired } from "./auth/users.ts";

export { ChatRoom } from "./genie/chat-room.ts";
export { OrderSimulator } from "./live/order-simulator.ts";
export { UserHub } from "./live/user-hub.ts";

export default {
  fetch: app.fetch,
  async scheduled(_controller, env) {
    await deleteExpired(env.DB);
  },
} satisfies ExportedHandler<Env>;
