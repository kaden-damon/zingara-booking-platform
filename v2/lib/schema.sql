PRAGMA foreign_keys=ON;
CREATE TABLE environment (id TEXT PRIMARY KEY CHECK(id='zingara-2-local'), acquired TEXT NOT NULL, settings TEXT NOT NULL CHECK(json_valid(settings)));
CREATE TABLE shows (
  id INTEGER PRIMARY KEY, venue TEXT NOT NULL CHECK(venue IN ('cape-town','johannesburg')),
  date TEXT NOT NULL, time TEXT NOT NULL, status TEXT NOT NULL, buyout INTEGER NOT NULL,
  pricing TEXT NOT NULL, controls TEXT NOT NULL, allocation TEXT NOT NULL
);
CREATE INDEX calendar ON shows(venue,date,time,id);
CREATE TABLE customers(id INTEGER PRIMARY KEY, name TEXT NOT NULL, company INTEGER);
-- All money is integer cents. Snapshot rows are immutable except for independent layout state.
CREATE TABLE bookings (
  id INTEGER PRIMARY KEY, ref TEXT UNIQUE NOT NULL, show_id INTEGER NOT NULL REFERENCES shows,
  customer_id INTEGER NOT NULL REFERENCES customers, source TEXT NOT NULL, guests INTEGER NOT NULL,
  status TEXT NOT NULL, payment TEXT NOT NULL, zone TEXT, entitlements TEXT NOT NULL DEFAULT '[]',
  total INTEGER NOT NULL, paid INTEGER NOT NULL, balance INTEGER NOT NULL,
  subtotal INTEGER, gratuity INTEGER, discount INTEGER, addons INTEGER,
  archived INTEGER NOT NULL DEFAULT 0, imported INTEGER NOT NULL DEFAULT 0,
  details TEXT NOT NULL DEFAULT '{}', created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX by_show ON bookings(show_id,archived,status,zone);
CREATE INDEX by_customer ON bookings(customer_id);
CREATE INDEX by_status ON bookings(archived,payment,id);
CREATE TABLE receipts (id INTEGER PRIMARY KEY, booking_id INTEGER NOT NULL REFERENCES bookings, amount INTEGER NOT NULL, fee INTEGER, status TEXT NOT NULL);
CREATE INDEX receipt_booking ON receipts(booking_id);
CREATE TABLE tickets (id INTEGER PRIMARY KEY, booking_id INTEGER NOT NULL REFERENCES bookings, status TEXT NOT NULL);
CREATE INDEX ticket_booking ON tickets(booking_id);
CREATE TABLE tables (
  id INTEGER PRIMARY KEY, show_id INTEGER NOT NULL REFERENCES shows, code TEXT NOT NULL, zone TEXT NOT NULL, capacity INTEGER,
  status TEXT NOT NULL, booking_id INTEGER REFERENCES bookings, parent_id INTEGER REFERENCES tables DEFERRABLE INITIALLY DEFERRED,
  physical INTEGER NOT NULL, configured INTEGER NOT NULL, override INTEGER NOT NULL, scope TEXT, custom_price INTEGER
);
CREATE INDEX tables_show ON tables(show_id,booking_id);
CREATE TABLE events (id INTEGER PRIMARY KEY, actor TEXT NOT NULL, action TEXT NOT NULL, target TEXT NOT NULL,
  data TEXT NOT NULL, created TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TRIGGER immutable_event_update BEFORE UPDATE ON events BEGIN SELECT RAISE(ABORT,'Events cannot be changed'); END;
CREATE TRIGGER immutable_event_delete BEFORE DELETE ON events BEGIN SELECT RAISE(ABORT,'Events cannot be deleted'); END;
CREATE TABLE feedback (id TEXT PRIMARY KEY, actor TEXT NOT NULL, area TEXT NOT NULL, message TEXT NOT NULL, created TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE preferences (actor TEXT PRIMARY KEY, theme TEXT NOT NULL CHECK(theme IN ('light','dark')));
CREATE TABLE outbox (id INTEGER PRIMARY KEY, booking_id INTEGER REFERENCES bookings, topic TEXT NOT NULL, payload TEXT NOT NULL, created TEXT DEFAULT CURRENT_TIMESTAMP);
