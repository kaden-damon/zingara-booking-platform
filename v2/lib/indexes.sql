CREATE INDEX IF NOT EXISTS by_register ON bookings(archived,id);
CREATE INDEX IF NOT EXISTS event_target ON events(target,action,id);
CREATE INDEX IF NOT EXISTS merged_children ON tables(parent_id);
