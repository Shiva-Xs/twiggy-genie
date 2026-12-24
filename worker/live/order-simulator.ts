import { DurableObject } from "cloudflare:workers";
import type { OrderStatus } from "../../shared/types.ts";
import { LIFECYCLE, transition } from "../commerce/orders.ts";
import { publish } from "./user-hub.ts";

type Job = { orderId: string; userId: string; restaurant: string };

/**
 * One per order. Plays the restaurant and the rider: an alarm moves the order to
 * its next status, then sets the next alarm, until it is delivered or cancelled.
 */
export class OrderSimulator extends DurableObject<Env> {
  async start(job: Job) {
    await this.ctx.storage.put("job", job);
    await this.scheduleAfter("PLACED");
  }

  override async alarm() {
    const job = await this.ctx.storage.get<Job>("job");
    if (!job) return;
    const row = await this.env.DB.prepare("SELECT status FROM orders WHERE id = ?").bind(job.orderId).first<{ status: OrderStatus }>();
    const step = row && LIFECYCLE[row.status];
    // Gone, cancelled or already delivered: nothing left to do.
    if (!step || !(await transition(this.env.DB, job.orderId, row.status, step.next))) return this.ctx.storage.deleteAll();
    await publish(this.env, job.userId, { type: "order", order_id: job.orderId, status: step.next, restaurant: job.restaurant });
    await this.scheduleAfter(step.next);
  }

  private async scheduleAfter(status: OrderStatus) {
    const step = LIFECYCLE[status];
    if (step) await this.ctx.storage.setAlarm(Date.now() + step.afterSeconds * 1000);
    else await this.ctx.storage.deleteAll();
  }
}
