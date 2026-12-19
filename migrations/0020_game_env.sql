-- Game environments (Unreal): sessions from inside a 3D game, sent by the Probe package for Unreal.
-- A game environment is stored with kind 'tour' (the kind column only allows 'web' and 'tour') and game = 1;
-- the app reads it as kind 'game'. Its sessions live in tour_visits, with the level's name in the tour column.
ALTER TABLE environments ADD COLUMN game INTEGER NOT NULL DEFAULT 0;
-- The picture behind the map and the part of the level it covers: {"key": "<file>", "b": [minX, minY, maxX, maxY]} in metres.
ALTER TABLE environments ADD COLUMN game_map TEXT;
