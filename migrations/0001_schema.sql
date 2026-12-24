-- Catalogue. Seeded from the Twiggy dataset, read-only at runtime. Ids are kept as given.
CREATE TABLE restaurants (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  city        TEXT NOT NULL,
  cuisine     TEXT NOT NULL,
  description TEXT NOT NULL,            -- untrusted text, never sent to an assistant
  lat         REAL NOT NULL,
  lng         REAL NOT NULL,
  rating      REAL NOT NULL,
  open_hours  TEXT NOT NULL,            -- shown to people, not enforced
  is_open     INTEGER NOT NULL CHECK (is_open IN (0, 1)),
  price_band  INTEGER NOT NULL
);
CREATE INDEX restaurants_city ON restaurants (city);

CREATE TABLE dishes (
  id            TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL REFERENCES restaurants (id),
  name          TEXT NOT NULL,
  veg_type      TEXT NOT NULL CHECK (veg_type IN ('veg', 'egg', 'nonveg')),
  jain_friendly INTEGER NOT NULL CHECK (jain_friendly IN (0, 1)),
  spice_level   INTEGER NOT NULL,
  allergens     TEXT NOT NULL CHECK (json_valid(allergens)),
  price         INTEGER NOT NULL,       -- whole rupees
  prep_minutes  INTEGER NOT NULL,
  rating        REAL NOT NULL
);
CREATE INDEX dishes_restaurant ON dishes (restaurant_id);

-- People. 'eval' users come from POST /api/eval/token and expire.
CREATE TABLE users (
  id            TEXT PRIMARY KEY,
  kind          TEXT NOT NULL CHECK (kind IN ('member', 'eval')),
  email         TEXT UNIQUE,
  password_hash TEXT,
  created_at    INTEGER NOT NULL,
  expires_at    INTEGER,
  CHECK (kind = 'eval' OR (email IS NOT NULL AND password_hash IS NOT NULL))
);

CREATE TABLE profiles (
  user_id      TEXT PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  diet         TEXT NOT NULL CHECK (diet IN ('veg', 'jain', 'eggetarian', 'nonveg')),
  allergens    TEXT NOT NULL CHECK (json_valid(allergens)),
  budget       INTEGER CHECK (budget > 0),
  city         TEXT NOT NULL,
  area         TEXT NOT NULL,
  address_line TEXT NOT NULL
);

-- Only the SHA-256 of a token is stored.
CREATE TABLE tokens (
  hash       TEXT PRIMARY KEY,
  id         TEXT NOT NULL UNIQUE,
  user_id    TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  kind       TEXT NOT NULL CHECK (kind IN ('session', 'mcp', 'eval')),
  label      TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX tokens_user ON tokens (user_id);

-- One cart per user, one restaurant per cart.
CREATE TABLE carts (
  user_id       TEXT PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  restaurant_id TEXT NOT NULL REFERENCES restaurants (id)
);
CREATE TABLE cart_items (
  user_id  TEXT NOT NULL REFERENCES carts (user_id) ON DELETE CASCADE,
  dish_id  TEXT NOT NULL REFERENCES dishes (id),
  quantity INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 20),
  PRIMARY KEY (user_id, dish_id)
);

-- Issued by preview_order, spent by place_order. `snapshot` is exactly what was previewed.
CREATE TABLE confirmations (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  step        INTEGER NOT NULL CHECK (step IN (1, 2)),
  fingerprint TEXT NOT NULL,
  snapshot    TEXT NOT NULL CHECK (json_valid(snapshot)),
  created_at  INTEGER NOT NULL,
  expires_at  INTEGER NOT NULL,
  used_at     INTEGER
);
CREATE INDEX confirmations_user ON confirmations (user_id);

-- UNIQUE confirmation_id: one confirmation can never make two orders, even in a race.
CREATE TABLE orders (
  id              TEXT PRIMARY KEY,
  user_id         TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  restaurant_id   TEXT NOT NULL REFERENCES restaurants (id),
  confirmation_id TEXT NOT NULL UNIQUE,
  status          TEXT NOT NULL CHECK (status IN ('PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED')),
  total           INTEGER NOT NULL,
  eta_minutes     INTEGER NOT NULL,
  address         TEXT NOT NULL,
  placed_at       INTEGER NOT NULL
);
CREATE INDEX orders_user ON orders (user_id, placed_at DESC);

CREATE TABLE order_items (
  order_id TEXT NOT NULL REFERENCES orders (id) ON DELETE CASCADE,
  dish_id  TEXT NOT NULL REFERENCES dishes (id),
  name     TEXT NOT NULL,
  price    INTEGER NOT NULL,            -- price at the time of the order
  quantity INTEGER NOT NULL,
  PRIMARY KEY (order_id, dish_id)
);
CREATE TABLE order_events (
  order_id TEXT NOT NULL REFERENCES orders (id) ON DELETE CASCADE,
  status   TEXT NOT NULL,
  at       INTEGER NOT NULL,
  PRIMARY KEY (order_id, status)
);

-- Genie's conversation, one thread per user.
CREATE TABLE chat_messages (
  seq        INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  message    TEXT NOT NULL CHECK (json_valid(message)),
  created_at INTEGER NOT NULL
);
CREATE INDEX chat_messages_user ON chat_messages (user_id, seq);

-- Genie turns per user per day, to cap LLM spend.
CREATE TABLE chat_usage (
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  day     TEXT NOT NULL,
  turns   INTEGER NOT NULL,
  PRIMARY KEY (user_id, day)
);
