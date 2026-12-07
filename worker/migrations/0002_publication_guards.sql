-- Only apply to the selected SQL environment; no change to Google Sheets.
ALTER TABLE games ADD COLUMN accepted_at INTEGER;
ALTER TABLE games ADD COLUMN publication_claim TEXT;
ALTER TABLE games ADD COLUMN network_hash TEXT;
CREATE INDEX games_publications ON games(owner, accepted_at) WHERE submitted > 0;
-- Independent of profile deletion: a new cookie cannot reset a network window.
CREATE TABLE publication_events (game_id TEXT PRIMARY KEY, network_hash TEXT NOT NULL, accepted_at INTEGER NOT NULL);
CREATE INDEX publication_network ON publication_events(network_hash, accepted_at);
CREATE INDEX publication_expiry ON publication_events(accepted_at);
CREATE TRIGGER guard_publication BEFORE UPDATE OF submitted ON games
WHEN OLD.submitted IS NULL AND NEW.submitted > 0
BEGIN
  SELECT CASE WHEN NEW.accepted_at IS NULL OR NEW.accepted_at - OLD.started < 10000
    THEN RAISE(ABORT, 'publication-rate') END;
  SELECT CASE WHEN EXISTS(SELECT 1 FROM games WHERE owner = OLD.owner AND submitted > 0
    AND accepted_at > NEW.accepted_at - 10000) THEN RAISE(ABORT, 'publication-rate') END;
  SELECT CASE WHEN NEW.network_hash IS NULL OR
    (SELECT COUNT(*) FROM publication_events WHERE network_hash = NEW.network_hash
      AND accepted_at > NEW.accepted_at - 60000) >= 6 THEN RAISE(ABORT, 'network-rate') END;
  INSERT INTO publication_events VALUES(NEW.id, NEW.network_hash, NEW.accepted_at);
END;
CREATE TRIGGER positive_score_only BEFORE INSERT ON scores WHEN NEW.score <= 0
BEGIN SELECT RAISE(ABORT, 'zero-score'); END;
