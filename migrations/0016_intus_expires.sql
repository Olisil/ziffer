-- Intus tours can have a last day. After it the tour link only says the tour is no longer available
-- (the viewer reads the same date from tour.json).
ALTER TABLE intus_tours ADD COLUMN expires TEXT;   -- YYYY-MM-DD, the last day the tour is shown; NULL = no end
