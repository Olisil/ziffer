-- The Probe environment a tour's visits are kept in, chosen in Viztus Studio. NULL = the one the viewer's page names.
ALTER TABLE intus_tours ADD COLUMN stats_env TEXT;
