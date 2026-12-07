-- Historical public results have no recoverable ownership proof. Keep separate.
CREATE TABLE legacy_scores (
  entry_id TEXT NOT NULL,
  scope TEXT NOT NULL,
  slice TEXT NOT NULL,
  nick TEXT NOT NULL,
  score INTEGER NOT NULL CHECK(typeof(score)='integer' AND score>0 AND score<=20250),
  date INTEGER NOT NULL,
  PRIMARY KEY(entry_id,scope)
);
CREATE INDEX legacy_top ON legacy_scores(scope,score DESC,date,entry_id);
CREATE TRIGGER legacy_category_insert AFTER INSERT ON legacy_scores
WHEN NEW.scope BETWEEN 'all:' AND 'all;'
BEGIN
  INSERT INTO category_counts VALUES(NEW.slice,1) ON CONFLICT(slice) DO UPDATE SET count=count+1;
END;
CREATE TRIGGER legacy_category_delete AFTER DELETE ON legacy_scores
WHEN OLD.scope BETWEEN 'all:' AND 'all;'
BEGIN
  UPDATE category_counts SET count=count-1 WHERE slice=OLD.slice;
  DELETE FROM category_counts WHERE slice=OLD.slice AND count=0;
END;
CREATE VIEW leaderboard_scores AS
 SELECT owner,scope,slice,nick,score,date,0 AS legacy FROM scores WHERE score>0
 UNION ALL
 SELECT 'legacy:'||entry_id,scope,slice,nick,score,date,1 AS legacy FROM legacy_scores;
