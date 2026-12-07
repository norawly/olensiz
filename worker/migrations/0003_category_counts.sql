CREATE TABLE category_counts (
  slice TEXT PRIMARY KEY NOT NULL,
  count INTEGER NOT NULL CHECK(count >= 0)
);
INSERT INTO category_counts SELECT slice, COUNT(*) FROM scores
  WHERE score > 0 AND scope BETWEEN 'all:' AND 'all;' GROUP BY slice;
CREATE INDEX category_counts_top ON category_counts(count DESC, slice);
CREATE TRIGGER category_insert AFTER INSERT ON scores
WHEN NEW.score > 0 AND NEW.scope BETWEEN 'all:' AND 'all;'
BEGIN
  INSERT INTO category_counts VALUES(NEW.slice,1) ON CONFLICT(slice) DO UPDATE SET count=count+1;
END;
CREATE TRIGGER category_delete AFTER DELETE ON scores
WHEN OLD.score > 0 AND OLD.scope BETWEEN 'all:' AND 'all;'
BEGIN
  UPDATE category_counts SET count=count-1 WHERE slice=OLD.slice;
  DELETE FROM category_counts WHERE slice=OLD.slice AND count=0;
END;
CREATE TRIGGER category_update AFTER UPDATE ON scores
WHEN OLD.slice <> NEW.slice OR OLD.scope <> NEW.scope OR (OLD.score > 0) <> (NEW.score > 0)
BEGIN
  UPDATE category_counts SET count=count-1 WHERE slice=OLD.slice AND OLD.score>0 AND OLD.scope BETWEEN 'all:' AND 'all;';
  DELETE FROM category_counts WHERE count=0 AND slice=OLD.slice;
  INSERT INTO category_counts SELECT NEW.slice,1 WHERE NEW.score>0 AND NEW.scope BETWEEN 'all:' AND 'all;'
    ON CONFLICT(slice) DO UPDATE SET count=count+1;
END;
