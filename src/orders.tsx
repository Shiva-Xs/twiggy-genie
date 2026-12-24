import { Link } from "react-router";
import { OrderBill } from "./bill.tsx";
import { useKitchen } from "./kitchen.ts";

const ignore = () => {};

export function OrdersScreen() {
  const { cart, orders, failed, refresh } = useKitchen(ignore);
  return (
    <main className="leaf orders">
      <div className="page">
        <h1>Your orders</h1>
        {failed && <p>Can’t load your orders. Retrying.</p>}
        {cart && !failed && orders.length === 0 && (
          <p>
            Nothing yet. <Link to="/">Ask Genie for something</Link>.
          </p>
        )}
        <div className="bills">
          {orders.map((order) => (
            <OrderBill key={order.order_id} order={order} onChange={() => void refresh()} />
          ))}
        </div>
      </div>
    </main>
  );
}
