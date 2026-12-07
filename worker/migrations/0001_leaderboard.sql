CREATE TABLE players (
  id TEXT PRIMARY KEY,
  last_seen INTEGER NOT NULL
);

CREATE TABLE games (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  slice TEXT NOT NULL,
  answers TEXT NOT NULL,
  started INTEGER NOT NULL,
  submitted INTEGER,
  result_nick TEXT
);
CREATE INDEX games_owner_time ON games(owner, started DESC);
CREATE INDEX games_expiry ON games(started);

CREATE TABLE scores (
  owner TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  scope TEXT NOT NULL,
  slice TEXT NOT NULL,
  expires INTEGER NOT NULL,
  nick TEXT NOT NULL,
  score INTEGER NOT NULL CHECK (score >= 0),
  date INTEGER NOT NULL,
  PRIMARY KEY (owner, scope)
);
CREATE INDEX scores_top ON scores(scope, score DESC, date, owner);
CREATE INDEX scores_expiry ON scores(expires) WHERE expires > 0;
CREATE INDEX players_expiry ON players(last_seen);
